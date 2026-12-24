from datetime import timedelta

import pytest
import time_machine
from django.utils import timezone

from librete.contrib.assistant.models import (
    AssistantAccess,
    AssistantSettings,
    Fact,
    Message,
    Proposal,
    Run,
)
from librete.tests.factories import CategoryFactory

pytestmark = pytest.mark.django_db

SETTINGS = "/api/assistant/settings/"
RUNS = "/api/assistant/runs/"
REVIEW = "/api/assistant/review/"
MESSAGES = "/api/assistant/messages/"
FACTS = "/api/assistant/facts/"


def make_run(user, **kwargs):
    defaults = {"kind": "chat", "backend": "fake", "status": "done"}
    return Run.objects.create(user=user, **defaults | kwargs)


def make_proposal(user):
    return Proposal.objects.create(
        user=user, run=make_run(user), action="create_note", payload={"name": "N"}
    )


def test_off_by_default_without_backends(auth_client):
    data = auth_client.get(SETTINGS).json()
    assert data == {
        "enabled": False,
        "backend": "",
        "consent_operator": "",
        "consent_at": None,
        "excluded_categories": [],
        "daily_review": True,
        "review_hour": None,
        "home": None,
        "weather": False,
        "active": False,
        "backends": [],
    }


def test_turning_it_on_needs_consent_for_the_operator(auth_client, backends):
    data = auth_client.get(SETTINGS).json()
    assert data["backends"] == [{"name": "fake", "label": "Fake", "operator": "self"}]

    on = {"enabled": True, "backend": "fake"}
    assert "consent_operator" in auth_client.patch(SETTINGS, on).json()
    wrong = auth_client.patch(SETTINGS, on | {"consent_operator": "Google"})
    assert wrong.status_code == 400
    response = auth_client.patch(SETTINGS, on | {"consent_operator": "self"})
    assert response.status_code == 200
    assert response.json()["active"] is True
    assert response.json()["consent_at"]


def test_another_operator_needs_a_new_consent(auth_client, user, enabled, backends):
    AssistantAccess.objects.create(user=user, backend="cloud")
    response = auth_client.patch(SETTINGS, {"backend": "cloud"})
    assert response.json()["active"] is False
    response = auth_client.patch(SETTINGS, {"consent_operator": "Google"})
    assert response.json()["active"] is True

    # The same backend moves to somebody else's server.
    backends["cloud"] = backends["cloud"] | {"hosted_by": "Example Ltd"}
    assert auth_client.get(SETTINGS).json()["active"] is False
    assert auth_client.post(RUNS, {"kind": "review"}).status_code == 403


def test_selected_backends_are_refused_without_access(auth_client, enabled):
    response = auth_client.patch(SETTINGS, {"backend": "cloud", "consent_operator": "Google"})
    assert response.status_code == 400
    assert "backend" in response.json()


def test_excluded_categories_must_be_own(auth_client, user, other_user):
    mine, theirs = CategoryFactory(author=user), CategoryFactory(author=other_user)
    url = SETTINGS
    ok = auth_client.patch(url, {"excluded_categories": [mine.id]}, format="json")
    assert ok.json()["excluded_categories"] == [mine.id]
    refused = auth_client.patch(url, {"excluded_categories": [theirs.id]}, format="json")
    assert refused.status_code == 400


def test_chat_is_queued(auth_client, user, enabled):
    response = auth_client.post(RUNS, {"kind": "chat", "text": "Hi"})
    assert response.status_code == 202
    run = response.json()
    assert (run["status"], run["proposals"]) == ("queued", [])
    assert auth_client.get(f"{RUNS}{run['id']}/").json() == run
    [message] = auth_client.get(MESSAGES).json()
    assert (message["role"], message["text"], message["run"]["id"]) == ("user", "Hi", run["id"])

    again = auth_client.post(RUNS, {"kind": "chat", "text": "Hello?"})
    assert (again.status_code, again.json()["code"]) == (409, "active")
    assert Message.objects.count() == 1


def test_asking_again_replaces_the_question_without_an_answer(auth_client, user, enabled):
    failed = make_run(user, status="failed")
    answered = make_run(user)
    for run in (failed, answered):
        Message.objects.create(user=user, run=run, role="user", text="Hi")
    assert auth_client.post(RUNS, {"kind": "chat", "text": "Hi"}).status_code == 202
    runs = [message["run"]["id"] for message in auth_client.get(MESSAGES).json()]
    assert failed.pk not in runs
    assert answered.pk in runs and len(runs) == 2


def test_inline_runs_answer_at_once(auth_client, enabled, model, settings):
    settings.ASSISTANT_INLINE = True
    model.steps = [{"reply": "Hello", "facts": [{"text": "Has a car"}]}]
    response = auth_client.post(RUNS, {"kind": "chat", "text": "Hi"})
    assert response.json()["status"] == "done"
    answer = auth_client.get(MESSAGES).json()[1]
    assert answer["text"] == "Hello"
    assert [fact["text"] for fact in answer["facts"]] == ["Has a car"]


@pytest.mark.parametrize("body", [{"kind": "chat"}, {"kind": "chat", "text": " "}, {"kind": "x"}])
def test_invalid_requests(auth_client, enabled, body):
    assert auth_client.post(RUNS, body).status_code == 400


def test_disabled(auth_client, backends):
    response = auth_client.post(RUNS, {"kind": "review"})
    assert (response.status_code, response.json()["code"]) == (403, "disabled")


def test_user_limit_covers_24_hours(auth_client, user, enabled, settings):
    settings.ASSISTANT_USER_DAILY_RUNS = 1
    run = make_run(user, status="failed")
    response = auth_client.post(RUNS, {"kind": "review"})
    assert (response.status_code, response.json()["code"]) == (429, "user_limit")
    Run.objects.filter(pk=run.pk).update(created_at=timezone.now() - timedelta(hours=25))
    assert auth_client.post(RUNS, {"kind": "review"}).status_code == 202


def test_backend_limit_is_shared(auth_client, other_user, enabled, backends):
    backends["fake"] = backends["fake"] | {"daily_runs": 1}
    make_run(other_user)
    response = auth_client.post(RUNS, {"kind": "review"})
    assert (response.status_code, response.json()["code"]) == (429, "backend_limit")


def test_clearing_the_conversation_keeps_the_count(auth_client, user, other_user):
    for author in (user, other_user):
        proposal = make_proposal(author)
        Message.objects.create(user=author, run=proposal.run, role="user", text="Hi")
    assert auth_client.delete(MESSAGES).status_code == 204
    assert auth_client.get(MESSAGES).json() == []
    assert not Proposal.objects.filter(user=user).exists()
    assert Run.objects.filter(user=user).exists()
    assert Message.objects.filter(user=other_user).exists()
    assert Proposal.objects.filter(user=other_user).exists()


def test_todays_review_starts_at_local_midnight(auth_client, user, other_user):
    user.time_zone = "Europe/Sofia"
    user.save()
    with time_machine.travel("2030-01-10T21:30Z", tick=False):  # 23:30 in Sofia
        make_run(user, kind="review")

    with time_machine.travel("2030-01-10T22:30Z", tick=False):
        make_run(user)
        make_run(other_user, kind="review")
        assert auth_client.get(REVIEW).json() == {"review": None}
        review = make_run(user, kind="review", result={"summary": "S", "items": []})
        failed = make_run(user, kind="review", status="failed")
        data = auth_client.get(REVIEW).json()["review"]
        assert data["id"] == review.pk
        assert data["result"]["summary"] == "S"
        assert data["proposals"] == []
        review.delete()
        assert auth_client.get(REVIEW).json()["review"]["id"] == failed.pk


def test_only_the_status_of_a_proposal_can_change(auth_client, user):
    proposal = make_proposal(user)
    url = f"/api/assistant/proposals/{proposal.id}/"
    response = auth_client.patch(url, {"status": "accepted", "reason": "x"})
    assert response.status_code == 200
    proposal.refresh_from_db()
    assert (proposal.status, proposal.reason) == ("accepted", "")
    assert auth_client.put(url, {"status": "pending"}).status_code == 405


def test_facts(auth_client, user):
    created = auth_client.post(FACTS, {"text": "Gas boiler"})
    assert created.status_code == 201
    assert created.json()["as_of"]
    fact = Fact.objects.get()
    assert auth_client.patch(f"{FACTS}{fact.id}/", {"text": "Heat pump"}).status_code == 200
    assert auth_client.get(FACTS).json()["results"][0]["text"] == "Heat pump"


@pytest.mark.parametrize(("query", "left"), [("?restore=1", ["old"]), ("", [])])
def test_deleting_a_fact_that_replaced_another(auth_client, user, query, left):
    new = Fact.objects.create(user=user, text="new", as_of="2026-12-24")
    old = Fact.objects.create(user=user, text="old", as_of="2026-01-01", replaced_by=new)
    assert auth_client.get(f"{FACTS}{old.id}/").status_code == 404
    assert auth_client.delete(f"{FACTS}{new.id}/{query}").status_code == 204
    assert [fact["text"] for fact in auth_client.get(FACTS).json()["results"]] == left
    assert Fact.objects.count() == len(left)


def test_other_users_rows_are_hidden(auth_client, other_user):
    proposal = make_proposal(other_user)
    fact = Fact.objects.create(user=other_user, text="Secret", as_of="2026-12-24")
    Message.objects.create(user=other_user, run=proposal.run, role="user", text="Secret")
    assert auth_client.get(MESSAGES).json() == []
    assert auth_client.get(FACTS).json()["results"] == []
    assert auth_client.get(f"{RUNS}{proposal.run_id}/").status_code == 404
    for url in (f"/api/assistant/proposals/{proposal.id}/", f"{FACTS}{fact.id}/"):
        assert auth_client.patch(url, {"status": "accepted", "text": "x"}).status_code == 404
    assert auth_client.delete(f"{FACTS}{fact.id}/").status_code == 404


@pytest.mark.parametrize("url", [SETTINGS, RUNS + "1/", MESSAGES, FACTS])
def test_login_is_required(api_client, url):
    assert api_client.get(url).status_code == 401


def test_the_admin_does_not_show_private_texts(admin_client, user):
    run = make_run(user, kind="review", result={"summary": "Secret", "items": []})
    AssistantSettings.objects.create(user=user)
    page = admin_client.get(f"/admin/assistant/run/{run.id}/change/")
    assert page.status_code == 200
    assert "Secret" not in page.content.decode()
    assert admin_client.get("/admin/assistant/message/").status_code == 404
