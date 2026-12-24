"""Unprompted hints: at most one a day, from the review the server makes at the chosen hour.

Browsers get them by Web Push. A closed Android app can't be reached without Firebase, so it
asks for them about every hour, with a token that can do nothing else.
"""

import hashlib
import secrets
from datetime import timedelta

from django.utils import timezone, translation
from django.utils.translation import gettext as _

from librete.contrib.reminders import sender
from librete.contrib.reminders.models import PushSubscription

from .models import AssistantSettings, NudgeToken, Run

MAX_AGE = timedelta(hours=24)
# The device may be off in the morning; a hint is still useful in the evening.
PUSH_TTL = 12 * 60 * 60


def _digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def create_token(user):
    token = secrets.token_urlsafe(32)
    NudgeToken.objects.create(user=user, digest=_digest(token))
    return token


def find_token(token):
    return (
        NudgeToken.objects.filter(digest=_digest(token), user__is_active=True)
        .select_related("user")
        .first()
    )


def current_nudge(user):
    """The hint of the last 24 hours, unless the user has opened the app since."""
    assistant_settings = AssistantSettings.objects.filter(
        user=user, enabled=True, review_hour__isnull=False
    ).first()
    if assistant_settings is None:
        return None
    run = Run.objects.filter(
        user=user,
        scheduled=True,
        status=Run.Status.DONE,
        finished_at__gte=timezone.now() - MAX_AGE,
    ).first()
    if run is None or not run.result.get("nudge"):
        return None
    seen = assistant_settings.last_seen_at
    if seen and seen > run.finished_at:
        return None
    return {"id": run.pk, **_text(user, run)}


def _text(user, run):
    with translation.override(user.language):
        return {"title": _("Your assistant"), "body": run.result["nudge"]}


def push_nudge(run):
    if not sender.vapid_configured():
        return
    payload = {
        "notification": {
            "icon": sender.ICON,
            "badge": sender.BADGE,
            "tag": "assistant",
            "data": {
                "onActionClick": {
                    "default": {"operation": "navigateLastFocusedOrOpen", "url": "/home"}
                }
            },
            **_text(run.user, run),
        }
    }
    for subscription in PushSubscription.objects.filter(user=run.user_id):
        outcome = sender.push(subscription, payload, ttl=PUSH_TTL)
        if outcome == "gone":
            subscription.delete()
        elif outcome == "ok":
            subscription.last_used_at = timezone.now()
            subscription.save(update_fields=["last_used_at"])
