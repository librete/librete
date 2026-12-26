"""Inviting, accepting, leaving, and what the change log says about it."""

from unittest import mock

import pytest
from allauth.account.models import EmailAddress
from django.core import mail

from librete.contrib.sharing.models import CategoryShare
from librete.contrib.sharing.services import accept, decline, remove
from librete.contrib.sync.models import Change
from librete.contrib.users.models import User
from librete.tests.factories import (
    CategoryFactory,
    EventFactory,
    NoteFactory,
    ShareFactory,
    TaskFactory,
    UserFactory,
)

pytestmark = pytest.mark.django_db


def verified(**kwargs):
    user = UserFactory(**kwargs)
    EmailAddress.objects.create(user=user, email=user.email, verified=True, primary=True)
    return user


@pytest.fixture
def url(category):
    return f"/api/categories/{category.id}/shares/"


def changes_since(client, cursor):
    changes = client.get("/api/sync/", {"since": cursor}).json()["changes"]
    return [(change["type"], change["id"], change["op"]) for change in changes]


def cursor(client):
    return client.get("/api/sync/").json()["cursor"]


def test_invite_by_email_and_accept(
    owner, owner_client, category, url, client_for, django_capture_on_commit_callbacks
):
    note = NoteFactory(author=owner, category=category)
    guest = verified(email="guest@example.com", first_name="Gina", last_name="Guest")
    client = client_for(guest)
    before = cursor(client)

    with django_capture_on_commit_callbacks(execute=True):
        response = owner_client.post(url, {"recipient": "Guest@Example.com", "role": "editor"})
    assert response.status_code == 201, response.json()
    share = response.json()
    assert (share["name"], share["email"], share["accepted"]) == ("", "guest@example.com", False)
    [message] = mail.outbox
    assert message.to == ["guest@example.com"]
    assert owner.email in message.body
    assert category.name not in message.body

    [invitation] = client.get("/api/invitations/").json()
    assert invitation["category_name"] == "Family"
    assert invitation["invited_by"] == {"name": "Olga Owner", "email": owner.email}
    assert changes_since(client, before) == []

    assert client.post(f"/api/invitations/{share['id']}/accept/").status_code == 204
    assert client.get("/api/invitations/").json() == []
    assert changes_since(client, before) == [
        ("notes", note.id, "upsert"),
        ("categories", category.id, "upsert"),
    ]
    [member] = owner_client.get(url).json()
    assert (member["name"], member["accepted"], member["role"]) == ("Gina Guest", True, "editor")


def test_inviting_an_address_does_not_tell_whether_it_has_an_account(owner_client, url):
    verified(email="known@example.com", username="known")
    answers = []
    for address in ("known@example.com", "unknown@example.com"):
        response = owner_client.post(url, {"recipient": address})
        data = response.json()
        answers.append((response.status_code, data["name"], data["accepted"], data["role"]))
    assert answers[0] == answers[1] == (201, "", False, "viewer")


def test_an_unverified_address_gets_no_invitations(owner_client, url, client_for):
    impostor = UserFactory(email="victim@example.com")
    EmailAddress.objects.create(user=impostor, email=impostor.email, verified=False)
    share = owner_client.post(url, {"recipient": "victim@example.com"}).json()
    client = client_for(impostor)
    assert client.get("/api/invitations/").json() == []
    assert client.post(f"/api/invitations/{share['id']}/accept/").status_code == 404


@pytest.mark.parametrize("recipient", ["gina", "@Gina"])
def test_invite_by_username_keeps_the_address_private(
    owner_client, url, client_for, recipient, django_capture_on_commit_callbacks
):
    guest = UserFactory(username="gina", language="bg")
    with django_capture_on_commit_callbacks(execute=True):
        response = owner_client.post(url, {"recipient": recipient})
    assert response.status_code == 201
    assert response.json()["name"] == "@gina"
    assert guest.email not in response.content.decode()
    assert mail.outbox[0].to == [guest.email]
    client = client_for(guest)
    assert client.post(f"/api/invitations/{response.json()['id']}/accept/").status_code == 204
    assert guest.email not in owner_client.get(url).content.decode()


def test_refused_recipients(owner, owner_client, category, url):
    owner.username = "olga"
    owner.save()
    ShareFactory(category=category, user__username="eddie")
    owner_client.post(url, {"recipient": "guest@example.com"})
    for recipient in (
        "nobody",
        "olga",
        owner.email.upper(),
        "eddie",
        "guest@example.com",
        "not an@address",
        "",
    ):
        response = owner_client.post(url, {"recipient": recipient})
        assert response.status_code == 400, recipient
        assert "recipient" in response.json()


def test_number_of_people_is_limited(owner_client, category, url):
    ShareFactory.create_batch(20, category=category)
    assert owner_client.post(url, {"recipient": "a@example.com"}).status_code == 400


def test_invitations_are_throttled(owner_client, url, monkeypatch):
    from librete.contrib.sharing.views import InvitationThrottle

    monkeypatch.setattr(InvitationThrottle, "rate", "2/day", raising=False)
    codes = [
        owner_client.post(url, {"recipient": f"{n}@example.com"}).status_code for n in range(3)
    ]
    assert codes == [201, 201, 429]
    assert owner_client.get(url).status_code == 200


def test_someone_elses_invitation(category, client_for):
    share = ShareFactory(category=category, accepted_at=None)
    client = client_for(UserFactory())
    for action in ("accept", "decline"):
        assert client.post(f"/api/invitations/{share.id}/{action}/").status_code == 404


def test_decline(category, client_for):
    share = ShareFactory(category=category, accepted_at=None)
    assert client_for(share.user).post(f"/api/invitations/{share.id}/decline/").status_code == 204
    assert not CategoryShare.objects.exists()


def test_withdrawing_an_invitation(owner_client, category, url, client_for):
    share = ShareFactory(category=category, accepted_at=None)
    client = client_for(share.user)
    before, owner_before = cursor(client), cursor(owner_client)
    assert owner_client.delete(f"{url}{share.id}/").status_code == 204
    assert owner_client.get(url).json() == client.get("/api/invitations/").json() == []
    for action in ("accept", "decline"):
        assert client.post(f"/api/invitations/{share.id}/{action}/").status_code == 404
    # Nobody's data changed.
    assert changes_since(client, before) == changes_since(owner_client, owner_before) == []


def test_changing_the_role_of_an_invitation(owner_client, category, url, client_for):
    share = ShareFactory(category=category, accepted_at=None, role="viewer")
    client = client_for(share.user)
    before = cursor(client)
    assert owner_client.patch(f"{url}{share.id}/", {"role": "editor"}).status_code == 200
    assert changes_since(client, before) == []
    assert client.get("/api/invitations/").json()[0]["role"] == "editor"


def test_answers_that_come_too_late(category):
    """The invitation changed between reading it and taking the lock."""
    withdrawn = ShareFactory(category=category, accepted_at=None)
    CategoryShare.objects.filter(pk=withdrawn.pk).delete()
    assert not accept(withdrawn, withdrawn.user)
    assert not decline(withdrawn, withdrawn.user)
    remove(withdrawn)

    # Accepted on another device: access is not taken away without the devices hearing of it.
    invitation = ShareFactory(category=category, accepted_at=None)
    stale = CategoryShare.objects.get(pk=invitation.pk)
    assert accept(invitation, invitation.user)
    assert not decline(stale, stale.user)
    assert CategoryShare.objects.get(pk=stale.pk).accepted_at


def test_an_email_that_cannot_be_sent(
    owner_client, url, client_for, django_capture_on_commit_callbacks
):
    guest = verified(email="guest@example.com")
    with (
        mock.patch("librete.contrib.sharing.emails.send_mail", side_effect=OSError),
        django_capture_on_commit_callbacks(execute=True),
    ):
        response = owner_client.post(url, {"recipient": guest.email})
    assert response.status_code == 201
    assert len(client_for(guest).get("/api/invitations/").json()) == 1


def test_accepting_two_invitations_to_one_category(owner_client, url, client_for):
    guest = verified(email="guest@example.com", username="gina")
    client = client_for(guest)
    ids = [
        owner_client.post(url, {"recipient": recipient, "role": role}).json()["id"]
        for recipient, role in (("gina", "viewer"), ("guest@example.com", "editor"))
    ]
    for id in ids:
        assert client.post(f"/api/invitations/{id}/accept/").status_code == 204
    share = CategoryShare.objects.get()
    assert (share.user, share.role) == (guest, "editor")


def test_only_the_owner_manages_people(category, url, client_for, editor, viewer):
    share = CategoryShare.objects.get(user=viewer)
    ShareFactory(category=category, accepted_at=None)
    client = client_for(editor)
    people = client.get(url).json()
    assert [person["is_me"] for person in people] == [True, False]
    assert {person["email"] for person in people} == {""}
    assert client.post(url, {"recipient": "a@example.com"}).status_code == 403
    assert client.patch(f"{url}{share.id}/", {"role": "editor"}).status_code == 403
    assert client.patch(f"{url}{share.id}/", {"muted": True}).status_code == 403
    assert client.delete(f"{url}{share.id}/").status_code == 403
    own = CategoryShare.objects.get(user=viewer)
    assert client_for(viewer).patch(f"{url}{own.id}/", {"role": "editor"}).status_code == 403


def test_role_and_mute_reach_the_members_devices(owner_client, category, url, client_for, viewer):
    share = CategoryShare.objects.get(user=viewer)
    client = client_for(viewer)
    before = cursor(client)
    assert owner_client.patch(f"{url}{share.id}/", {"role": "editor"}).status_code == 200
    assert client.patch(f"{url}{share.id}/", {"muted": True}).status_code == 200
    [change] = client.get("/api/sync/", {"since": before}).json()["changes"]
    assert (change["data"]["role"], change["data"]["muted"]) == ("editor", True)
    assert owner_client.patch(f"{url}{share.id}/", {"muted": False}).status_code == 403


@pytest.mark.parametrize("who", ["owner", "member"])
def test_leaving_and_being_removed(owner, owner_client, category, url, client_for, editor, who):
    task = TaskFactory(author=owner, category=category)
    share = CategoryShare.objects.get(user=editor)
    client = client_for(editor)
    before, owner_before = cursor(client), cursor(owner_client)

    remover = owner_client if who == "owner" else client
    assert remover.delete(f"{url}{share.id}/").status_code == 204

    assert client.get(f"/api/tasks/{task.id}/").status_code == 404
    assert changes_since(client, before) == [
        ("tasks", task.id, "delete"),
        ("categories", category.id, "delete"),
    ]
    assert changes_since(owner_client, owner_before) == [("categories", category.id, "upsert")]


def test_everyone_hears_about_changes(owner, owner_client, category, client_for, editor, viewer):
    clients = [owner_client, client_for(editor), client_for(viewer)]
    before = [cursor(client) for client in clients]
    created = client_for(editor).post(
        "/api/notes/", {"name": "Milk", "text": "x", "category": category.id}
    )
    id = created.json()["id"]
    for client, since in zip(clients, before, strict=True):
        assert changes_since(client, since) == [("notes", id, "upsert")]

    # Moved to a private category: gone for the others.
    private = CategoryFactory(author=owner)
    before = [cursor(client) for client in clients]
    owner_client.patch(f"/api/notes/{id}/", {"category": private.id})
    ops = [
        changes_since(client, since)[-1][2] for client, since in zip(clients, before, strict=True)
    ]
    assert ops == ["upsert", "delete", "delete"]


def test_deleting_a_shared_category(owner, owner_client, category, client_for, viewer):
    event = EventFactory(author=owner, category=category)
    client = client_for(viewer)
    before = cursor(client)
    assert owner_client.delete(f"/api/categories/{category.id}/").status_code == 204
    assert set(changes_since(client, before)) == {
        ("events", event.id, "delete"),
        ("categories", category.id, "delete"),
    }


def test_deleting_the_owners_account(owner, category, client_for, viewer):
    note = NoteFactory(author=owner, category=category)
    category_id, note_id = category.id, note.id
    client = client_for(viewer)
    before = cursor(client)
    owner.delete()
    assert changes_since(client, before) == [
        ("notes", note_id, "delete"),
        ("categories", category_id, "delete"),
    ]


def test_deleting_a_members_account(owner_client, category, client_for, editor, viewer):
    client = client_for(viewer)
    created = client_for(editor).post(
        "/api/notes/", {"name": "Kept", "text": "x", "category": category.id}
    )
    before, owner_before = cursor(client), cursor(owner_client)
    editor.delete()
    assert changes_since(client, before) == [("categories", category.id, "upsert")]
    assert changes_since(owner_client, owner_before) == [("categories", category.id, "upsert")]
    assert owner_client.get(f"/api/notes/{created.json()['id']}/").status_code == 200


@pytest.mark.django_db(transaction=True, serialized_rollback=True)
def test_deleting_several_accounts_at_once(category, owner, editor, viewer):
    NoteFactory(author=owner, category=category)
    User.objects.filter(pk__in=[owner.pk, editor.pk]).delete()
    assert not Change.objects.exclude(user=viewer).exists()


def test_members_get_the_owners_new_name_and_time_zone(owner_client, client_for, viewer):
    client = client_for(viewer)
    before = cursor(client)
    owner_client.patch("/api/users/me/", {"time_zone": "Asia/Tokyo", "first_name": "Olya"})
    [change] = client.get("/api/sync/", {"since": before}).json()["changes"]
    assert change["data"]["owner"] == {"name": "Olya Owner", "time_zone": "Asia/Tokyo"}
    before = cursor(client)
    owner_client.patch("/api/users/me/", {"language": "bg"})
    assert changes_since(client, before) == []


def test_username(auth_client, user):
    UserFactory(username="taken")
    for username in ("ab", "a@b", "with space", "TAKEN", "a" * 31, "_abc", "abc\n.x"):
        response = auth_client.patch("/api/users/me/", {"username": username})
        assert response.status_code == 400, username
        assert "username" in response.json()
    assert auth_client.patch("/api/users/me/", {"username": "Jane.D"}).json()["username"] == (
        "jane.d"
    )
    assert auth_client.patch("/api/users/me/", {"username": "jane.d"}).status_code == 200
    for empty in ("", None):
        response = auth_client.patch("/api/users/me/", {"username": empty})
        assert response.json()["username"] is None
