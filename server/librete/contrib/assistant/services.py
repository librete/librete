"""Starting runs: who may ask, how often, and cleaning up what got stuck."""

from contextlib import suppress
from datetime import datetime, time, timedelta

from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone
from django.utils.translation import gettext_lazy as _

from librete.utils.recurrence import zone

from .backends import all_backends, available_backends
from .models import AssistantSettings, Message, Run

DAY = timedelta(days=1)
# A run is given up this long after its backend's timeout (its worker died), and after an
# hour in the queue (no worker, or its backend was removed).
STALE_MARGIN = timedelta(minutes=1)
MAX_QUEUED = timedelta(hours=1)
# The server makes no reviews by itself for users who haven't opened the app this long.
AWAY = timedelta(days=14)
SEEN_PRECISION = timedelta(minutes=10)
# After downtime a review is still made this many hours after the chosen one.
CATCH_UP_HOURS = 4


class RunRefused(Exception):
    def __init__(self, code, message, status):
        super().__init__(code)
        self.code = code
        self.message = message
        self.status = status


def usable_backend(assistant_settings):
    """The backend the user chose, if it is on, still allowed and covered by their consent."""
    if not assistant_settings.enabled:
        return None
    backend = available_backends(assistant_settings.user).get(assistant_settings.backend)
    if backend is None or backend.operator != assistant_settings.consent_operator:
        return None
    return backend


def fail_stale_runs(now=None):
    now = now or timezone.now()
    timeouts = {name: backend.timeout for name, backend in all_backends().items()}
    for run in Run.objects.filter(status=Run.Status.RUNNING):
        limit = timedelta(seconds=timeouts.get(run.backend, 0)) + STALE_MARGIN
        if run.started_at < now - limit:
            Run.objects.filter(pk=run.pk, started_at=run.started_at, status=run.status).update(
                status=Run.Status.FAILED, error=Run.Error.TIMEOUT, finished_at=now
            )
    Run.objects.filter(status=Run.Status.QUEUED, created_at__lt=now - MAX_QUEUED).update(
        status=Run.Status.FAILED, error=Run.Error.UNAVAILABLE, finished_at=now
    )


def mark_seen(user, now=None):
    now = now or timezone.now()
    AssistantSettings.objects.filter(user=user).exclude(
        last_seen_at__gt=now - SEEN_PRECISION
    ).update(last_seen_at=now)


def schedule_reviews(now=None):
    """Queue the review of every user whose hour has come and who has none today."""
    now = now or timezone.now()
    due = AssistantSettings.objects.filter(
        enabled=True, review_hour__isnull=False, last_seen_at__gte=now - AWAY
    ).select_related("user")
    for assistant_settings in due:
        user = assistant_settings.user
        hour = now.astimezone(zone(user.time_zone)).hour
        late = hour - assistant_settings.review_hour
        if not (user.is_active and 0 <= late < CATCH_UP_HOURS) or todays_review(user, now):
            continue
        with suppress(RunRefused):  # a chat is being answered, or a limit is reached
            start_run(user, Run.Kind.REVIEW, scheduled=True)


def todays_review(user, now=None):
    """The latest review since midnight in the user's time zone; a failed one only if there
    is no other."""
    tz = zone(user.time_zone)
    midnight = datetime.combine(timezone.localdate(now, timezone=tz), time.min, tzinfo=tz)
    reviews = Run.objects.filter(user=user, kind=Run.Kind.REVIEW, created_at__gte=midnight)
    return reviews.exclude(status=Run.Status.FAILED).first() or reviews.first()


def start_run(user, kind, text="", scheduled=False):
    """Queue a run (or carry it out at once with `ASSISTANT_INLINE`)."""
    assistant_settings = AssistantSettings.objects.filter(user=user).first()
    backend = assistant_settings and usable_backend(assistant_settings)
    if not backend:
        raise RunRefused("disabled", _("Turn on the assistant in the settings first."), 403)
    fail_stale_runs()
    today = Run.objects.filter(created_at__gt=timezone.now() - DAY)
    if today.filter(user=user).count() >= settings.ASSISTANT_USER_DAILY_RUNS:
        raise RunRefused("user_limit", _("You have reached today's limit."), 429)
    if backend.daily_runs and today.filter(backend=backend.name).count() >= backend.daily_runs:
        raise RunRefused(
            "backend_limit", _("This AI service has reached its limit for today."), 429
        )
    try:
        with transaction.atomic():
            run = Run.objects.create(
                user=user,
                kind=kind,
                backend=backend.name,
                model=backend.model,
                scheduled=scheduled,
            )
            if kind == Run.Kind.CHAT:
                # Trying again replaces the question that got no answer.
                Message.objects.filter(
                    user=user, text=text, run__status=Run.Status.FAILED
                ).delete()
                Message.objects.create(user=user, run=run, role=Message.Role.USER, text=text)
    except IntegrityError as exc:
        raise RunRefused("active", _("The assistant is still answering."), 409) from exc
    if settings.ASSISTANT_INLINE:
        # Imported here: loading the AI libraries takes seconds the web workers can save.
        from .runner import run_next

        run_next(backend, pk=run.pk)
        run.refresh_from_db()
    return run
