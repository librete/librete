import json
from datetime import UTC, datetime, timedelta

import pytest
import pywebpush
import time_machine

from librete.contrib.assistant.backends import all_backends
from librete.contrib.assistant.models import AssistantSettings, NudgeToken, Run
from librete.contrib.assistant.runner import run_next
from librete.contrib.assistant.services import schedule_reviews
from librete.contrib.reminders.models import PushSubscription

pytestmark = pytest.mark.django_db

SETTINGS = "/api/assistant/settings/"
NUDGE = "/api/assistant/nudge/"
TOKENS = "/api/assistant/nudge-tokens/"
# 08:05 in Sofia.
MORNING = datetime(2030, 1, 10, 6, 5, tzinfo=UTC)


@pytest.fixture(autouse=True)
def _clock():
    with time_machine.travel(MORNING, tick=False) as clock:
        yield clock


@pytest.fixture
def clock(_clock):
    return _clock


@pytest.fixture
def scheduled(user, enabled):
    user.time_zone = "Europe/Sofia"
    user.save()
    enabled.review_hour = 8
    enabled.last_seen_at = MORNING - timedelta(days=1)
    enabled.save()
    return enabled


@pytest.fixture
def pushed(monkeypatch, settings, user):
    settings.VAPID_PUBLIC_KEY = settings.VAPID_PRIVATE_KEY = "key"
    PushSubscription.objects.create(
        user=user, endpoint="https://push.example/1", p256dh="p", auth="a"
    )
    sent = []
    monkeypatch.setattr(pywebpush, "webpush", lambda **kwargs: sent.append(kwargs))
    return sent


def review(model, nudge):
    model.steps = [{"summary": "S", "items": [], "nudge": nudge}]
    schedule_reviews()
    return run_next(all_backends()["fake"])


def test_a_review_is_queued_once_a_day_at_the_chosen_hour(clock, user, scheduled):
    clock.move_to(MORNING - timedelta(minutes=10))
    schedule_reviews()
    assert not Run.objects.exists()
    clock.move_to(MORNING)
    schedule_reviews()
    schedule_reviews()
    run = Run.objects.get()
    assert (run.user, run.kind, run.scheduled) == (user, "review", True)

    Run.objects.update(status="failed")
    clock.move_to(MORNING + timedelta(hours=1))
    schedule_reviews()  # a failed one isn't repeated
    assert Run.objects.count() == 1
    clock.move_to(MORNING + timedelta(days=1))
    schedule_reviews()
    assert Run.objects.count() == 2


@pytest.mark.parametrize(
    "change",
    [
        {"enabled": False},
        {"review_hour": None},
        {"review_hour": 9},
        {"review_hour": 4},  # too late after downtime
        {"last_seen_at": MORNING - timedelta(days=15)},
        {"last_seen_at": None},
        {"consent_operator": "Google"},
    ],
)
def test_no_review_is_queued(scheduled, change):
    AssistantSettings.objects.update(**change)
    schedule_reviews()
    assert not Run.objects.exists()


def test_no_review_after_one_the_user_has_already_seen(user, scheduled):
    Run.objects.create(user=user, kind="review", backend="fake", model="m", status="done")
    schedule_reviews()
    assert Run.objects.count() == 1


def test_a_nudge_is_pushed_and_offered_until_the_app_is_opened(
    clock, auth_client, api_client, user, scheduled, model, pushed
):
    run = review(model, "Frost is coming, the washer fluid is still open.")
    [message] = pushed
    notification = json.loads(message["data"])["notification"]
    assert notification["body"] == "Frost is coming, the washer fluid is still open."
    assert notification["data"]["onActionClick"]["default"]["url"] == "/home"

    token = auth_client.post(TOKENS).json()["token"]
    headers = {"X-Nudge-Token": token}
    nudge = api_client.get(NUDGE, headers=headers).json()["nudge"]
    assert nudge == {
        "id": run.pk,
        "title": "Your assistant",
        "body": "Frost is coming, the washer fluid is still open.",
    }
    clock.shift(timedelta(minutes=5))
    auth_client.get(SETTINGS)  # the app was opened
    assert api_client.get(NUDGE, headers=headers).json() == {"nudge": None}


def test_an_old_nudge_is_not_offered(clock, auth_client, api_client, scheduled, model):
    review(model, "Frost!")
    headers = {"X-Nudge-Token": auth_client.post(TOKENS).json()["token"]}
    clock.shift(timedelta(hours=25))
    assert api_client.get(NUDGE, headers=headers).json() == {"nudge": None}


@pytest.mark.parametrize("nudge", [None, "", "  "])
def test_nothing_is_sent_when_nothing_needs_attention(scheduled, model, pushed, nudge):
    assert review(model, nudge).pk
    assert pushed == []


def test_a_review_the_user_asked_for_sends_nothing(user, scheduled, model, pushed):
    model.steps = [{"summary": "S", "nudge": "Frost!"}]
    Run.objects.create(user=user, kind="review", backend="fake", model="m")
    run_next(all_backends()["fake"])
    assert Run.objects.get().status == "done"
    assert pushed == []


def test_an_expired_subscription_is_deleted(monkeypatch, scheduled, model, pushed):
    class Gone:
        status_code = 410
        text = ""

    def webpush(**kwargs):
        raise pywebpush.WebPushException("gone", response=Gone())

    monkeypatch.setattr(pywebpush, "webpush", webpush)
    review(model, "Frost!")
    assert not PushSubscription.objects.exists()


def test_the_token_only_reads_nudges_and_can_be_revoked(auth_client, api_client, user):
    token = auth_client.post(TOKENS).json()["token"]
    assert token not in NudgeToken.objects.get().digest
    headers = {"X-Nudge-Token": token}
    assert api_client.get(NUDGE).status_code == 403
    assert api_client.get(NUDGE, headers={"X-Nudge-Token": "wrong"}).status_code == 403
    assert api_client.get(SETTINGS, headers=headers).status_code in (401, 403)
    assert api_client.get("/api/tasks/", headers=headers).status_code in (401, 403)
    assert api_client.delete(NUDGE, headers=headers).status_code == 204
    assert api_client.get(NUDGE, headers=headers).status_code == 403


def test_tokens_of_inactive_users_stop_working(auth_client, api_client, user):
    token = auth_client.post(TOKENS).json()["token"]
    user.is_active = False
    user.save()
    assert api_client.get(NUDGE, headers={"X-Nudge-Token": token}).status_code == 403


@pytest.mark.parametrize("hour", [-1, 24])
def test_invalid_hours(auth_client, enabled, hour):
    assert auth_client.patch(SETTINGS, {"review_hour": hour}).status_code == 400
