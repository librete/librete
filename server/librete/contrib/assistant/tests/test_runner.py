import logging
from datetime import timedelta

import pytest
from django.core.management import call_command
from django.utils import timezone
from pydantic_ai import exceptions as ai

from librete.contrib.assistant import runner
from librete.contrib.assistant.backends import all_backends
from librete.contrib.assistant.models import Fact, Message, Proposal, Run
from librete.contrib.assistant.runner import claim, requeue, run_next
from librete.contrib.assistant.services import fail_stale_runs, start_run
from librete.contrib.tasks.models import Task
from librete.tests.factories import CategoryFactory, NoteFactory, TaskFactory

pytestmark = pytest.mark.django_db


@pytest.fixture
def category(user):
    return CategoryFactory(author=user, name="Car")


@pytest.fixture
def chat(user, enabled, model):
    """Send a message and carry the run out with the given steps of the model."""

    def send(*steps, text="I'll change the oil tomorrow", kind=Run.Kind.CHAT):
        model.steps = list(steps)
        run = start_run(user, kind, text)
        run_next(all_backends()["fake"])
        run.refresh_from_db()
        return run

    return send


def test_chat_saves_the_reply_and_usage(chat, user):
    run = chat({"reply": "Check the belt too."})
    assert (run.status, run.error) == ("done", "")
    assert run.input_tokens and run.output_tokens
    assert run.finished_at
    assert list(Message.objects.filter(user=user).values_list("role", "text")) == [
        ("user", "I'll change the oil tomorrow"),
        ("assistant", "Check the belt too."),
    ]


def test_suggestions_become_api_payloads(chat, auth_client, user, category):
    user.time_zone = "Europe/Sofia"
    user.save()
    task = TaskFactory(author=user, category=category, name="Oil")
    run = chat(
        {
            "reply": "Ok",
            "suggestions": [
                {
                    "action": "create_task",
                    "reason": "Same access",
                    "name": "Change the belt",
                    "category_id": category.id,
                    "due": "2030-07-01",
                    "repeat": "RRULE:FREQ=YEARLY",
                    "repeat_from": "completion",
                },
                {
                    "action": "update_task",
                    "reason": "",
                    "task_id": task.id,
                    "due": "2030-07-01T18:00",
                },
                {"action": "complete_task", "reason": "", "task_id": task.id},
                {
                    "action": "create_event",
                    "reason": "",
                    "name": "Garage",
                    "category_id": category.id,
                    "start": "2030-07-01",
                },
                {
                    "action": "create_note",
                    "reason": "",
                    "name": "Parts",
                    "category_id": category.id,
                    "text": "Filter",
                },
            ],
        }
    )
    create, update, complete, event, note = run.proposals.all()
    assert create.payload == {
        "name": "Change the belt",
        "category": category.id,
        "end_date": "2030-07-01T20:59:00Z",
        "priority": "medium",
        "repeat": "FREQ=YEARLY",
        "repeat_from": "completion",
    }
    assert update.payload == {"end_date": "2030-07-01T15:00:00Z"}
    assert (update.target_id, update.target_version) == (task.id, task.version)
    assert complete.payload == {"status": "finished"}
    assert event.payload["start_date"] == "2030-06-30T21:00:00Z"
    assert event.payload["end_date"] == "2030-07-01T20:59:00Z"

    # The API takes them as they are.
    for proposal, resource in ((create, "tasks"), (event, "events"), (note, "notes")):
        body = proposal.payload | {"client_id": str(proposal.client_id)}
        assert auth_client.post(f"/api/{resource}/", body, format="json").status_code == 201
    assert (
        auth_client.patch(
            f"/api/tasks/{task.id}/",
            update.payload,
            format="json",
            headers={"If-Match": str(update.target_version)},
        ).status_code
        == 200
    )


def test_invalid_suggestions_are_corrected_once(chat, model, category):
    wrong = {"action": "create_task", "reason": "", "name": "Belt", "category_id": 999_999}
    right = wrong | {"category_id": category.id}
    run = chat(
        {"reply": "First", "suggestions": [wrong]}, {"reply": "Second", "suggestions": [right]}
    )
    assert [proposal.payload["category"] for proposal in run.proposals.all()] == [category.id]
    assert run.messages.last().text == "Second"
    assert "There is no category 999999." in model.requests[1][-1].parts[-1].content


def test_still_invalid_suggestions_are_dropped(chat, other_user, category):
    foreign = TaskFactory(author=other_user)
    wrong = {"action": "complete_task", "reason": "", "task_id": foreign.id}
    good = {"action": "create_note", "reason": "", "name": "N", "text": "T"}
    good["category_id"] = category.id
    answer = {"reply": "Ok", "suggestions": [wrong, good]}
    run = chat(answer, answer)
    assert run.status == "done"
    assert [proposal.action for proposal in run.proposals.all()] == ["create_note"]


def test_a_failed_correction_keeps_the_first_answer(chat):
    wrong = {"action": "complete_task", "reason": "", "task_id": 1}
    run = chat({"reply": "First", "suggestions": [wrong]}, ai.ModelAPIError("fake", "down"))
    assert run.status == "done"
    assert run.messages.last().text == "First"
    assert not run.proposals.exists()


def test_excluded_categories_cannot_be_used(chat, enabled, category):
    enabled.excluded_categories.add(category)
    task = TaskFactory(author=enabled.user, category=category)
    answer = {
        "reply": "Ok",
        "suggestions": [
            {"action": "complete_task", "reason": "", "task_id": task.id},
            {"action": "create_note", "reason": "", "name": "N", "text": "T"}
            | {"category_id": category.id},
        ],
    }
    assert not chat(answer, answer).proposals.exists()


def test_tools_read_the_snapshot(chat, model, user, category):
    note = NoteFactory(author=user, category=category, name="Manual", text="Oil 5W-30")
    run = chat(
        ("search_items", {"query": "manual"}),
        ("read_item", {"type": "note", "id": note.id}),
        ("read_item", {"type": "note", "id": note.id + 1}),
        {"reply": "5W-30"},
    )
    assert run.status == "done"
    results = [request[-1].parts[0].content for request in model.requests[1:]]
    assert results == [
        f"[note {note.id}] Manual · Car",
        f"[note {note.id}] Manual · Car\nOil 5W-30",
        "There is no such item.",
    ]


def test_search_is_withdrawn_after_three_without_a_result(chat, model, user, category):
    NoteFactory(author=user, category=category, name="Manual")
    words = ["manual", "insurance", "policy", "contract"]
    run = chat(*[("search_items", {"query": word}) for word in words], {"reply": "Not found"})
    assert run.status == "done"
    assert ["search_items" in tools for tools in model.tools] == [True] * 4 + [False]
    assert all("read_item" in tools for tools in model.tools)


def test_facts_are_remembered_and_replaced(chat, user):
    chat({"reply": "Noted", "facts": [{"text": "Car: 110,000 km", "as_of": "2026-01-01"}]})
    old = Fact.objects.get()
    chat({"reply": "Noted", "facts": [{"text": "Car: 118,400 km", "replaces": old.id}]})
    old.refresh_from_db()
    assert old.replaced_by.text == "Car: 118,400 km"
    assert old.replaced_by.as_of == timezone.now().date()


def test_history_is_sent_with_the_users_decisions(chat, model, category):
    suggestion = {"action": "create_task", "reason": "", "name": "Belt"}
    suggestion["category_id"] = category.id
    chat({"reply": "Change the belt?", "suggestions": [suggestion]}, text="Oil change soon")
    Proposal.objects.update(status="dismissed")
    model.requests.clear()
    chat({"reply": "Ok"}, text="What else?")
    history = model.prompt.partition("## Conversation so far")[2].partition("</data>")[0]
    assert "Oil change soon" in history
    assert "create_task: Belt; the user's decision: dismissed" in history
    assert "What else?" not in history


def test_review_keeps_only_links_to_known_items(chat, user):
    task = TaskFactory(author=user)
    run = chat(
        {
            "summary": "Calm week",
            "items": [
                {"text": "Do it", "when": "today", "type": "task", "id": task.id},
                {"text": "What?", "type": "task", "id": task.id + 1},
            ],
        },
        kind=Run.Kind.REVIEW,
    )
    assert run.result == {
        "summary": "Calm week",
        "items": [
            {"text": "Do it", "when": "today", "type": "task", "id": task.id},
            {"text": "What?", "when": "later", "type": None, "id": None},
        ],
        "nudge": "",
    }
    assert not Message.objects.exists()


@pytest.mark.parametrize(
    ("error", "code"),
    [
        (ai.ModelRateLimitError(429, "fake"), "quota"),
        (ai.ModelAuthenticationError(401, "fake"), "configuration"),
        (TimeoutError(), "timeout"),
        (ai.UnexpectedModelBehavior("secret prompt"), "answer"),
        (ValueError("secret prompt"), "unavailable"),
    ],
)
def test_errors_get_a_code_and_never_log_content(chat, caplog, error, code):
    with caplog.at_level(logging.DEBUG, logger="librete"):
        run = chat(error)
    assert (run.status, run.error) == ("failed", code)
    assert "failed" in caplog.text
    assert "secret prompt" not in caplog.text
    assert "oil" not in caplog.text


def test_an_unstructured_answer_gets_one_more_try(chat, model):
    assert chat({"wrong": 1}, {"reply": "Ok"}).status == "done"
    assert chat({"wrong": 1}, {"wrong": 1}).error == "answer"


def test_nothing_is_sent_after_the_user_turned_it_off(user, enabled, model):
    run = start_run(user, Run.Kind.CHAT, "Hi")
    enabled.enabled = False
    enabled.save()
    run_next(all_backends()["fake"])
    run.refresh_from_db()
    assert run.status == "failed"
    assert not model.requests


def test_nothing_is_kept_when_cleared_meanwhile(chat, monkeypatch):
    finish = runner._finish

    def clear_and_finish(*args):
        Message.objects.all().delete()
        finish(*args)

    monkeypatch.setattr(runner, "_finish", clear_and_finish)
    run = chat({"reply": "Late", "facts": [{"text": "Late"}]})
    assert run.status == "done"
    assert not Message.objects.exists()
    assert not Fact.objects.exists()


def test_chats_go_before_reviews(user, other_user, enabled):
    review = Run.objects.create(user=user, kind="review", backend="fake", model="m")
    chat = Run.objects.create(user=other_user, kind="chat", backend="fake", model="m")
    backend = all_backends()["fake"]
    assert claim(all_backends()["cloud"]) is None
    assert claim(backend) == chat
    assert claim(backend) == review
    assert claim(backend) is None


def test_stale_runs_fail(user, other_user, backends):
    now = timezone.now()
    running = Run.objects.create(
        user=user, kind="chat", backend="fake", status="running", started_at=now
    )
    queued = Run.objects.create(user=other_user, kind="chat", backend="gone")
    fail_stale_runs(now + timedelta(seconds=300))
    running.refresh_from_db()
    assert running.status == "running"
    fail_stale_runs(now + timedelta(hours=2))
    running.refresh_from_db()
    queued.refresh_from_db()
    assert (running.status, running.error) == ("failed", "timeout")
    assert (queued.status, queued.error) == ("failed", "unavailable")


def test_requeued_runs_are_done_by_the_next_worker(user, enabled, model):
    run = start_run(user, Run.Kind.CHAT, "Hi")
    requeue(claim(all_backends()["fake"]))
    run.refresh_from_db()
    assert (run.status, run.started_at) == ("queued", None)
    model.steps = [{"reply": "Hello"}]
    call_command("run_assistant")
    run.refresh_from_db()
    assert run.status == "done"


def test_deleting_the_account_deletes_everything(chat, user):
    chat({"reply": "Noted", "facts": [{"text": "Fact"}]})
    user.delete()
    assert not any(m.objects.exists() for m in (Run, Message, Fact, Proposal))


def test_suggestions_change_nothing_by_themselves(chat, user, category):
    """A note may hold hostile instructions; at worst the user sees an odd suggestion."""
    task = TaskFactory(author=user, category=category)
    suggestion = {"action": "complete_task", "reason": "", "task_id": task.id}
    run = chat({"reply": "Ok", "suggestions": [suggestion]})
    task.refresh_from_db()
    assert task.status == Task.Status.ACTIVE
    assert run.proposals.get().status == "pending"
