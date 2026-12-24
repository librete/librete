import uuid

from django.conf import settings
from django.core.validators import MaxValueValidator
from django.db import models
from django.utils.translation import gettext_lazy as _

from librete.contrib.categories.models import Category


class AssistantSettings(models.Model):
    """One user's choices. Without a row the assistant is off."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        verbose_name=_("User"),
        related_name="assistant_settings",
        on_delete=models.CASCADE,
    )
    enabled = models.BooleanField(_("Enabled"), default=False)
    backend = models.CharField(_("AI service"), max_length=64, blank=True)
    # Whom the user agreed to send data to. Compared with the backend's current operator, so
    # neither the user nor the admin can redirect data to someone else without a new consent.
    consent_operator = models.CharField(_("Agreed to share with"), max_length=64, blank=True)
    consent_at = models.DateTimeField(_("Agreed at"), null=True, blank=True)
    excluded_categories = models.ManyToManyField(
        Category, verbose_name=_("Excluded categories"), related_name="+", blank=True
    )
    daily_review = models.BooleanField(_("Daily review"), default=True)
    # When the server makes the review by itself and may send a hint; null = never.
    review_hour = models.PositiveSmallIntegerField(
        _("Review hour"), null=True, blank=True, validators=[MaxValueValidator(23)]
    )
    # {"name", "latitude", "longitude"} (rounded) for the weather forecast.
    home = models.JSONField(_("Home"), null=True, blank=True)
    # The server's own reviews stop when the user stays away.
    last_seen_at = models.DateTimeField(_("Last seen at"), null=True, blank=True)

    class Meta:
        verbose_name = _("Assistant settings")
        verbose_name_plural = _("Assistant settings")

    def __str__(self):
        return str(self.user)


class AssistantAccess(models.Model):
    """Lets a user choose a backend configured with `ACCESS=selected`."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        verbose_name=_("User"),
        related_name="assistant_access",
        on_delete=models.CASCADE,
    )
    backend = models.CharField(_("AI service"), max_length=64)

    class Meta:
        verbose_name = _("Assistant access")
        verbose_name_plural = _("Assistant access")
        constraints = [
            models.UniqueConstraint(fields=["user", "backend"], name="unique_assistant_access")
        ]

    def __str__(self):
        return f"{self.user} – {self.backend}"


class Run(models.Model):
    """One request to the assistant, executed by the `run_assistant` worker."""

    class Kind(models.TextChoices):
        CHAT = "chat", _("Chat")
        REVIEW = "review", _("Review")

    class Status(models.TextChoices):
        QUEUED = "queued", _("Queued")
        RUNNING = "running", _("Running")
        DONE = "done", _("Done")
        FAILED = "failed", _("Failed")

    class Error(models.TextChoices):
        CONFIGURATION = "configuration", _("Wrong configuration")
        QUOTA = "quota", _("Quota exhausted")
        TIMEOUT = "timeout", _("Timed out")
        UNAVAILABLE = "unavailable", _("Service unavailable")
        ANSWER = "answer", _("Unusable answer")

    ACTIVE = (Status.QUEUED, Status.RUNNING)

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        verbose_name=_("User"),
        related_name="assistant_runs",
        on_delete=models.CASCADE,
    )
    kind = models.CharField(_("Kind"), max_length=16, choices=Kind)
    status = models.CharField(_("Status"), max_length=16, choices=Status, default=Status.QUEUED)
    error = models.CharField(_("Error"), max_length=32, choices=Error, blank=True)
    # Started by the server at the user's `review_hour`.
    scheduled = models.BooleanField(_("Scheduled"), default=False)
    # A review's summary, items and nudge (see `agent.ReviewAnswer`); null otherwise.
    result = models.JSONField(_("Result"), null=True, blank=True)
    backend = models.CharField(_("AI service"), max_length=64)
    model = models.CharField(_("Model"), max_length=128)
    input_tokens = models.PositiveIntegerField(_("Input tokens"), default=0)
    output_tokens = models.PositiveIntegerField(_("Output tokens"), default=0)
    created_at = models.DateTimeField(_("Created at"), auto_now_add=True)
    started_at = models.DateTimeField(_("Started at"), null=True, blank=True)
    finished_at = models.DateTimeField(_("Finished at"), null=True, blank=True)

    class Meta:
        ordering = ["-created_at", "-pk"]
        verbose_name = _("Assistant run")
        verbose_name_plural = _("Assistant runs")
        constraints = [
            models.UniqueConstraint(
                fields=["user"],
                condition=models.Q(status__in=["queued", "running"]),
                name="one_active_assistant_run",
            )
        ]
        indexes = [
            models.Index(
                fields=["backend", "created_at"],
                condition=models.Q(status="queued"),
                name="queued_assistant_run_idx",
            )
        ]

    def __str__(self):
        return f"{self.get_kind_display()} {self.pk} – {self.get_status_display()}"


class Message(models.Model):
    """A message of the user's (only) conversation, as plain text."""

    class Role(models.TextChoices):
        USER = "user", _("User")
        ASSISTANT = "assistant", _("Assistant")

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        verbose_name=_("User"),
        related_name="assistant_messages",
        on_delete=models.CASCADE,
    )
    run = models.ForeignKey(
        Run, verbose_name=_("Run"), related_name="messages", on_delete=models.CASCADE
    )
    role = models.CharField(_("Role"), max_length=16, choices=Role)
    text = models.TextField(_("Text"))
    created_at = models.DateTimeField(_("Created at"), auto_now_add=True)

    class Meta:
        ordering = ["created_at", "pk"]
        verbose_name = _("Assistant message")
        verbose_name_plural = _("Assistant messages")

    def __str__(self):
        return f"{self.get_role_display()} {self.pk}"


class Proposal(models.Model):
    """A change the assistant suggests. The app applies it when the user accepts it."""

    class Action(models.TextChoices):
        CREATE_TASK = "create_task", _("Create a task")
        UPDATE_TASK = "update_task", _("Change a task")
        COMPLETE_TASK = "complete_task", _("Complete a task")
        CREATE_EVENT = "create_event", _("Create an event")
        CREATE_NOTE = "create_note", _("Create a note")

    class Status(models.TextChoices):
        PENDING = "pending", _("Pending")
        ACCEPTED = "accepted", _("Accepted")
        DISMISSED = "dismissed", _("Dismissed")

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        verbose_name=_("User"),
        related_name="assistant_proposals",
        on_delete=models.CASCADE,
    )
    run = models.ForeignKey(
        Run, verbose_name=_("Run"), related_name="proposals", on_delete=models.CASCADE
    )
    action = models.CharField(_("Action"), max_length=16, choices=Action)
    # The body of the API request that carries the proposal out (POST or PATCH).
    payload = models.JSONField(_("Payload"))
    reason = models.TextField(_("Reason"), blank=True)
    # The task to change, and its version when the assistant saw it (for `If-Match`).
    target_id = models.PositiveBigIntegerField(_("Task"), null=True, blank=True)
    target_version = models.PositiveIntegerField(_("Task version"), null=True, blank=True)
    # The created item's `client_id`, so that accepting twice creates it once.
    client_id = models.UUIDField(_("Client ID"), default=uuid.uuid4, editable=False)
    status = models.CharField(_("Status"), max_length=16, choices=Status, default=Status.PENDING)

    class Meta:
        ordering = ["pk"]
        verbose_name = _("Assistant proposal")
        verbose_name_plural = _("Assistant proposals")

    def __str__(self):
        return f"{self.get_action_display()} {self.pk}"


class Fact(models.Model):
    """Something the assistant remembers for the user, e.g. "Car: 118,400 km"."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        verbose_name=_("User"),
        related_name="assistant_facts",
        on_delete=models.CASCADE,
    )
    run = models.ForeignKey(
        Run,
        verbose_name=_("Run"),
        related_name="facts",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
    )
    text = models.CharField(_("Text"), max_length=500)
    as_of = models.DateField(_("As of"))
    # A newer fact hides this one; deleting the newer one ("Undo") brings it back.
    replaced_by = models.ForeignKey(
        "self",
        verbose_name=_("Replaced by"),
        related_name="replaces",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
    )
    created_at = models.DateTimeField(_("Created at"), auto_now_add=True)

    class Meta:
        ordering = ["-as_of", "-pk"]
        verbose_name = _("Remembered fact")
        verbose_name_plural = _("Remembered facts")

    def __str__(self):
        return f"Fact {self.pk}"


class NudgeToken(models.Model):
    """Lets one Android device read the user's current nudge, and nothing else."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        verbose_name=_("User"),
        related_name="nudge_tokens",
        on_delete=models.CASCADE,
    )
    digest = models.CharField(_("Digest"), max_length=64, unique=True)
    created_at = models.DateTimeField(_("Created at"), auto_now_add=True)

    class Meta:
        verbose_name = _("Nudge token")
        verbose_name_plural = _("Nudge tokens")

    def __str__(self):
        return f"Nudge token {self.pk}"
