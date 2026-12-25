import json
from datetime import UTC, datetime, timedelta
from unittest import mock

import pytest

from librete.contrib.reminders import sender
from librete.contrib.reminders.models import ScheduledReminder
from librete.contrib.tasks.models import Task
from librete.tests.factories import PushSubscriptionFactory, TaskFactory

NOW = datetime(2030, 5, 1, 17, 45, tzinfo=UTC)
pytestmark = pytest.mark.django_db


@pytest.fixture
def push(settings):
    """Sends what is due; returns {user: notification}."""
    settings.VAPID_PUBLIC_KEY = settings.VAPID_PRIVATE_KEY = "key"

    def send(users, now=NOW):
        endpoints = {
            (user.push_subscriptions.first() or PushSubscriptionFactory(user=user)).endpoint: user
            for user in users
        }
        with mock.patch("pywebpush.webpush") as webpush:
            sender.send_due_reminders(now)
        return {
            endpoints[call.kwargs["subscription_info"]["endpoint"]]: json.loads(
                call.kwargs["data"]
            )["notification"]
            for call in webpush.call_args_list
        }

    return send


@pytest.fixture
def task(owner, category):
    return TaskFactory(
        author=owner, category=category, end_date=NOW + timedelta(minutes=15), reminders=[15]
    )


def buttons(notification):
    return [button["action"] for button in notification["actions"]]


def test_everyone_is_reminded_in_their_own_way(push, task, owner, editor, viewer):
    viewer.language = "bg"
    viewer.save()
    sent = push([owner, editor, viewer])
    assert "21:00" in sent[owner]["body"]  # Europe/Sofia
    assert "18:00" in sent[editor]["body"]  # UTC
    assert sent[viewer]["body"] != sent[editor]["body"]
    assert buttons(sent[owner]) == buttons(sent[editor]) == ["done", "snooze"]
    assert buttons(sent[viewer]) == ["snooze"]
    assert "done" not in sent[viewer]["data"]["onActionClick"]


def test_muted(push, category, task, owner, editor):
    category.shares.update(muted=True)
    assert set(push([owner, editor])) == {owner}


def test_a_snooze_is_personal(push, api_client, category, task, owner, editor, viewer):
    sent = push([owner, editor, viewer])
    url = sent[viewer]["data"]["onActionClick"]["snooze"]["url"]
    assert api_client.get(url).status_code == 204
    snooze = ScheduledReminder.objects.get(one_off=True)
    assert snooze.user == viewer
    assert set(push([owner, editor, viewer], snooze.remind_at)) == {viewer}

    # Not after leaving.
    snooze.sent_at = None
    snooze.save()
    category.shares.filter(user=viewer).delete()
    assert push([owner, editor, viewer], snooze.remind_at) == {}


def test_done_by_a_member(push, api_client, category, task, owner, editor):
    url = push([owner, editor])[editor]["data"]["onActionClick"]["done"]["url"]
    category.shares.update(role="viewer")
    assert api_client.get(url).status_code == 410
    category.shares.update(role="editor")
    assert api_client.get(url).status_code == 204
    task.refresh_from_db()
    assert task.status == Task.Status.FINISHED
