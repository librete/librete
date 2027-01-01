import time

from django.db import models, router, transaction
from django.utils import timezone
from django.utils.translation import gettext_lazy as _

from librete.contrib.categories.models import Category
from librete.contrib.reminders.validators import validate_reminders
from librete.utils import recurrence
from librete.utils.models import OwnedModel, lock_owners


def default_position():
    """New tasks come last: positions start as the time of creation (see `Task.position`)."""
    return time.time()


class Task(OwnedModel):
    class Priority(models.TextChoices):
        HIGH = "high", _("High")
        MEDIUM = "medium", _("Medium")
        LOW = "low", _("Low")

    class Status(models.TextChoices):
        ACTIVE = "active", _("Active")
        FINISHED = "finished", _("Finished")

    class RepeatFrom(models.TextChoices):
        DUE = "due", _("Due date")
        COMPLETION = "completion", _("Completion")

    name = models.CharField(_("Name"), max_length=254)
    category = models.ForeignKey(
        Category, verbose_name=_("Category"), related_name="tasks", on_delete=models.CASCADE
    )
    parent = models.ForeignKey(
        "self",
        verbose_name=_("Parent task"),
        related_name="subtasks",
        blank=True,
        null=True,
        on_delete=models.CASCADE,
    )
    start_date = models.DateTimeField(_("Start date"), blank=True, null=True)
    end_date = models.DateTimeField(_("End date"), blank=True, null=True)
    description = models.TextField(_("Description"), blank=True)
    priority = models.CharField(_("Priority"), max_length=16, choices=Priority, blank=True)
    status = models.CharField(_("Status"), max_length=16, choices=Status, default=Status.ACTIVE)
    finished_at = models.DateTimeField(
        _("Finished at"),
        blank=True,
        null=True,
        help_text=_("Set when the task is finished; empty when that isn't known."),
    )
    reminders = models.JSONField(
        _("Reminders"),
        default=list,
        blank=True,
        validators=[validate_reminders],
        help_text=_("Minutes before the due date (or the start date without one)."),
    )
    # null (not "") means "doesn't repeat": the API contract returns `null`.
    repeat = models.CharField(  # noqa: DJ001
        _("Repeat"),
        max_length=recurrence.MAX_LENGTH,
        null=True,
        blank=True,
        validators=[recurrence.validate_syntax],
        help_text=_(
            "RFC 5545 RRULE without the RRULE: prefix. Completing the task creates the next one."
        ),
    )
    repeat_from = models.CharField(
        _("Repeat from"),
        max_length=16,
        choices=RepeatFrom,
        default=RepeatFrom.DUE,
        help_text=_("Whether the next date is counted from the due date or the completion."),
    )

    position = models.FloatField(
        _("Position"),
        default=default_position,
        help_text=_("Order among the tasks with the same parent (seconds since 1970 at first)."),
    )

    dependents = "subtasks"
    # The member of a shared category who changes the owner's task: finishing it leaves subtasks
    # alone that this user can't change.
    changed_by = None

    class Meta(OwnedModel.Meta):
        verbose_name = _("Task")
        verbose_name_plural = _("Tasks")
        constraints = [
            *OwnedModel.Meta.constraints,
            models.CheckConstraint(
                condition=models.Q(start_date__isnull=True)
                | models.Q(end_date__isnull=True)
                | models.Q(end_date__gte=models.F("start_date")),
                name="task_end_after_start",
            ),
        ]

    def __str__(self):
        return self.name

    def detach(self):
        self.parent = None

    def save(self, *args, **kwargs):
        """Keep `finished_at` in step with the status, finish and reopen the subtasks with the
        task, and create a repeating task's next instance when it is completed (all in the same
        transaction). `cascade=False` saves a subtask that is finished with its parent: it
        doesn't repeat."""
        cascade = kwargs.pop("cascade", True)
        using = kwargs.get("using") or router.db_for_write(type(self), instance=self)
        update_fields = kwargs.get("update_fields")
        saves_status = update_fields is None or "status" in update_fields
        finished = self.status == self.Status.FINISHED
        with transaction.atomic(using=using):
            completing = reopening = False
            finished_before = None
            if not self._state.adding and saves_status:
                stored = type(self)._base_manager.using(using).filter(pk=self.pk)
                lock_owners({self.author_id, *stored.values_list("author_id", flat=True)}, using)
                previous = stored.values_list("status", "finished_at").first()
                if previous is not None:
                    was_finished = previous[0] == self.Status.FINISHED
                    completing = finished and not was_finished
                    reopening = was_finished and not finished
                    finished_before = previous[1]
            if saves_status:
                if not finished:
                    self.finished_at = None
                elif self.finished_at is None and (completing or self._state.adding):
                    self.finished_at = timezone.now()
                if update_fields is not None:
                    kwargs["update_fields"] = {*update_fields, "finished_at"}
            super().save(*args, **kwargs)
            if not cascade:
                return
            from . import services

            if completing:
                services.finish_subtasks(self, using=using)
                if self.repeat:
                    services.create_next_instance(self, using=using)
            elif reopening:
                services.reopen_subtasks(self, finished_before, using=using)
