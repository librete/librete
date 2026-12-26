"""What members of a shared category can see and change."""

import uuid
from datetime import UTC, datetime

import pytest

from librete.contrib.events.models import Event
from librete.contrib.tasks.models import Task
from librete.tests.factories import (
    CategoryFactory,
    EventFactory,
    NoteFactory,
    ShareFactory,
    TaskFactory,
)

ITEMS = [("events", EventFactory), ("notes", NoteFactory), ("tasks", TaskFactory)]
PAYLOAD = {
    "name": "New",
    "text": "text",
    "start_date": "2030-01-01T10:00:00Z",
    "end_date": "2030-01-01T11:00:00Z",
}
pytestmark = pytest.mark.django_db


@pytest.mark.parametrize(("resource", "factory"), ITEMS)
def test_members_see_only_the_shared_category(
    client_for, owner, category, viewer, resource, factory
):
    shared = factory(author=owner, category=category)
    private = factory(author=owner)
    client = client_for(viewer)

    ids = [item["id"] for item in client.get(f"/api/{resource}/").json()["results"]]
    assert ids == [shared.id]
    assert client.get(f"/api/{resource}/{shared.id}/").status_code == 200
    assert client.get(f"/api/{resource}/{private.id}/").status_code == 404
    found = client.get("/api/search/", {"q": shared.name[:5], "types": resource}).json()
    assert [result["id"] for result in found["results"]] == [shared.id]
    assert client.get("/api/stats/").json()["totals"][resource] == 1


@pytest.mark.parametrize(("resource", "factory"), ITEMS)
def test_viewers_cannot_write(client_for, owner, category, viewer, resource, factory):
    item = factory(author=owner, category=category)
    client = client_for(viewer)
    url = f"/api/{resource}/{item.id}/"

    assert client.patch(url, {"name": "Changed"}).status_code == 403
    assert client.patch(url, {"name": "Changed"}, HTTP_IF_MATCH="1").status_code == 403
    assert client.delete(url).status_code == 403
    response = client.post(f"/api/{resource}/", {**PAYLOAD, "category": category.id})
    assert response.status_code == 400
    assert "category" in response.json()
    # Nor take the item into their own category.
    own = CategoryFactory(author=viewer)
    assert client.patch(url, {"category": own.id}).status_code == 403
    item.refresh_from_db()
    assert (item.name != "Changed", item.version) == (True, 1)


@pytest.mark.parametrize(("resource", "factory"), ITEMS)
def test_editors_write_items_of_the_owner(client_for, owner, category, editor, resource, factory):
    client = client_for(editor)
    client_id = str(uuid.uuid4())
    payload = {**PAYLOAD, "category": category.id, "client_id": client_id}

    created = client.post(f"/api/{resource}/", payload)
    assert created.status_code == 201, created.json()
    item = factory._meta.model.objects.get(pk=created.json()["id"])
    assert item.author == owner
    assert client.post(f"/api/{resource}/", payload).status_code == 200

    url = f"/api/{resource}/{item.id}/"
    assert client.patch(url, {"name": "Changed"}, HTTP_IF_MATCH="1").json()["version"] == 2
    assert client_for(owner).get(url).json()["name"] == "Changed"
    assert client_for(owner).patch(url, {"name": "X"}, HTTP_IF_MATCH="1").status_code == 409
    assert client.delete(url).status_code == 204


@pytest.mark.parametrize("role", ["viewer", "editor"])
def test_only_the_owner_changes_the_category(client_for, category, role):
    member = ShareFactory(category=category, role=role).user
    client = client_for(member)
    url = f"/api/categories/{category.id}/"
    assert client.get(url).status_code == 200
    assert client.patch(url, {"name": "Mine now"}).status_code == 403
    assert client.delete(url).status_code == 403


def test_category_payload_depends_on_who_asks(client_for, owner, category):
    def fields(user):
        data = client_for(user).get(f"/api/categories/{category.id}/").json()
        return [data[name] for name in ("role", "owner", "shared", "muted")]

    ShareFactory(category=category, accepted_at=None)
    assert fields(owner) == ["owner", None, False, False]
    member = ShareFactory(category=category, role="viewer", muted=True).user
    assert fields(owner) == ["owner", None, True, False]
    owner_data = {"name": "Olga Owner", "time_zone": "Europe/Sofia"}
    assert fields(member) == ["viewer", owner_data, True, True]


def test_an_invitation_gives_no_access(client_for, owner, category):
    invited = ShareFactory(category=category, accepted_at=None).user
    note = NoteFactory(author=owner, category=category)
    client = client_for(invited)
    assert client.get("/api/notes/").json()["count"] == 0
    assert client.get(f"/api/notes/{note.id}/").status_code == 404
    assert client.get(f"/api/categories/{category.id}/").status_code == 404
    assert client.get(f"/api/categories/{category.id}/shares/").status_code == 404
    assert client.get("/api/sync/", {"since": 0}).json()["changes"] == []


def test_new_items_get_the_reminders_of_who_creates_them(client_for, owner, category, editor):
    editor.default_reminders = [120]
    editor.save()
    response = client_for(editor).post("/api/events/", {**PAYLOAD, "category": category.id})
    assert response.json()["reminders"] == [120]


def test_series_expand_in_the_owners_time_zone(client_for, owner, category, viewer):
    # 09:00 in Sofia, before and after the change to summer time on 2030-03-31.
    EventFactory(
        author=owner,
        category=category,
        start_date="2030-03-30T07:00:00Z",
        end_date="2030-03-30T08:00:00Z",
        recurrence="FREQ=DAILY",
    )
    response = client_for(viewer).get(
        "/api/events/",
        {
            "expand": 1,
            "end_date__gte": "2030-03-30T00:00:00Z",
            "start_date__lte": "2030-03-31T23:00:00Z",
        },
    )
    starts = [event["start_date"] for event in response.json()["results"]]
    assert starts == ["2030-03-30T07:00:00Z", "2030-03-31T06:00:00Z"]


def test_an_editor_finishes_a_repeating_task(client_for, owner, category, editor, viewer):
    # 09:00 in Sofia on the last day of winter time.
    task = TaskFactory(
        author=owner,
        category=category,
        end_date=datetime(2030, 3, 30, 7, tzinfo=UTC),
        repeat="FREQ=DAILY",
        reminders=[15],
    )
    client = client_for(editor)
    since = client_for(viewer).get("/api/sync/").json()["cursor"]
    response = client.patch(f"/api/tasks/{task.id}/", {"status": "finished"})
    assert response.status_code == 200
    following = Task.objects.exclude(pk=task.pk).get()
    assert (following.author, following.category) == (owner, category)
    # The day after, still at 09:00 for the owner.
    assert following.end_date == datetime(2030, 3, 31, 6, tzinfo=UTC)
    assert following.reminders == [15]
    changes = client_for(viewer).get("/api/sync/", {"since": since}).json()["changes"]
    assert {change["id"] for change in changes if change["type"] == "tasks"} == {
        task.pk,
        following.pk,
    }


# Moving between owners


def test_moving_an_item_to_another_owner_takes_its_subtasks_along(
    client_for, owner, category, editor
):
    mine = CategoryFactory(author=editor)
    parent = TaskFactory(author=editor, category=mine)
    task = TaskFactory(author=editor, category=mine, parent=parent)
    child = TaskFactory(author=editor, category=mine, parent=task)
    elsewhere = TaskFactory(author=editor, parent=task)

    response = client_for(editor).patch(f"/api/tasks/{task.id}/", {"category": category.id})

    assert response.status_code == 200, response.json()
    assert response.json()["parent"] is None
    rows = {t.pk: (t.author, t.category, t.parent_id) for t in Task.objects.all()}
    assert rows[task.pk] == (owner, category, None)
    assert rows[child.pk] == (owner, category, task.pk)
    assert rows[elsewhere.pk] == (editor, elsewhere.category, None)
    assert rows[parent.pk] == (editor, mine, None)


def test_moving_a_note_to_another_owner_and_back(client_for, owner, category, editor):
    note = NoteFactory(author=editor)
    client, url = client_for(editor), f"/api/notes/{note.id}/"
    mine = note.category_id
    assert client.patch(url, {"category": category.id}).status_code == 200
    note.refresh_from_db()
    assert (note.author, note.category) == (owner, category)
    assert client_for(owner).get(url).status_code == 200
    assert client.patch(url, {"category": mine}).status_code == 200
    note.refresh_from_db()
    assert (note.author, note.category_id) == (editor, mine)
    assert client_for(owner).get(url).status_code == 404


def test_a_moved_series_takes_its_overrides_along(client_for, owner, category, editor):
    mine = CategoryFactory(author=editor)
    series = EventFactory(author=editor, category=mine, recurrence="FREQ=DAILY")
    override = EventFactory(
        author=editor, category=mine, recurrence_parent=series, original_start=series.start_date
    )
    client = client_for(editor)
    # Not on its own.
    response = client.patch(f"/api/events/{override.id}/", {"category": category.id})
    assert response.status_code == 400
    assert "category" in response.json()

    assert client.patch(f"/api/events/{series.id}/", {"category": category.id}).status_code == 200
    override.refresh_from_db()
    assert (override.author, override.category) == (owner, category)
    assert override.recurrence_parent_id == series.id


def test_a_moved_item_gives_up_ids_the_new_owner_already_uses(client_for, owner, category, editor):
    ids = {"client_id": uuid.uuid4(), "ics_uid": "meeting@example.com"}
    EventFactory(author=owner, **ids)
    event = EventFactory(author=editor, **ids)
    response = client_for(editor).patch(f"/api/events/{event.id}/", {"category": category.id})
    assert response.status_code == 200, response.json()
    event.refresh_from_db()
    assert (event.author, event.client_id, event.ics_uid) == (owner, None, None)


def test_a_parent_must_have_the_same_owner(client_for, category, editor):
    parent = TaskFactory(author=editor)
    response = client_for(editor).post(
        "/api/tasks/", {"name": "x", "category": category.id, "parent": parent.id}
    )
    assert response.status_code == 400
    assert "parent" in response.json()


def test_members_cannot_delete_the_owners_private_subtasks(client_for, owner, category, editor):
    task = TaskFactory(author=owner, category=category)
    child = TaskFactory(author=owner, category=category, parent=task)
    private = TaskFactory(author=owner, parent=child)
    series = EventFactory(author=owner, category=category, recurrence="FREQ=DAILY")
    override = EventFactory(
        author=owner, recurrence_parent=series, original_start=series.start_date
    )
    client = client_for(editor)

    assert client.delete(f"/api/tasks/{task.id}/").status_code == 204
    assert client.delete(f"/api/events/{series.id}/").status_code == 204

    assert list(Task.objects.values_list("pk", "parent")) == [(private.pk, None)]
    assert list(Event.objects.values_list("pk", "recurrence_parent")) == [(override.pk, None)]


def test_a_client_id_of_an_item_moved_out_of_sight(client_for, owner, category, editor):
    note = NoteFactory(author=owner, category=category, client_id=uuid.uuid4())
    note.category = CategoryFactory(author=owner)
    note.save()
    response = client_for(editor).post(
        "/api/notes/", {**PAYLOAD, "category": category.id, "client_id": str(note.client_id)}
    )
    assert response.status_code == 400
    assert "client_id" in response.json()


def test_the_assistant_does_not_see_categories_of_others(owner, category, editor):
    from librete.contrib.assistant.context import load_snapshot
    from librete.contrib.assistant.models import AssistantSettings

    NoteFactory(author=owner, category=category)
    mine = NoteFactory(author=editor)
    snapshot = load_snapshot(editor, AssistantSettings.objects.create(user=editor))
    assert list(snapshot.items) == [("note", mine.pk)]
    assert list(snapshot.categories) == [mine.category_id]


def test_calendar_feed(owner, category, editor):
    from librete.contrib.ics.feed import build_feed

    EventFactory(author=owner, category=category, name="Dinner", reminders=[15])
    EventFactory(author=owner, name="Private")
    feed = build_feed(editor).decode()
    assert "SUMMARY:Dinner" in feed
    assert "Private" not in feed
    assert "TZID=Europe/Sofia" in feed
    assert "BEGIN:VTIMEZONE" in feed
    assert "BEGIN:VALARM" in feed
    category.shares.update(muted=True)
    assert "BEGIN:VALARM" not in build_feed(editor).decode()
