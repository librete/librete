import math

from django.core.exceptions import ValidationError as DjangoValidationError
from django.utils.translation import gettext_lazy as _
from rest_framework import serializers

from librete.contrib.categories.models import Category
from librete.contrib.reminders.fields import RemindersField
from librete.utils import recurrence
from librete.utils.serializers import (
    DateRangeValidationMixin,
    EditablePrimaryKeyRelatedField,
    OwnedModelSerializer,
)

from .models import Task


class TaskSerializer(DateRangeValidationMixin, OwnedModelSerializer):
    category = EditablePrimaryKeyRelatedField(queryset=Category.objects.all())
    parent = EditablePrimaryKeyRelatedField(
        queryset=Task.objects.all(), allow_null=True, required=False
    )
    reminders = RemindersField(
        required=False,
        help_text="Minutes before the due date (`end_date`, else `start_date`; none without "
        "a date or once finished), 0..40320, at most 5. Defaults to the user's "
        "`default_task_reminders` on create; `[]` means no reminders.",
    )
    repeat = serializers.CharField(
        required=False,
        allow_null=True,
        allow_blank=True,
        max_length=recurrence.MAX_LENGTH,
        help_text="RRULE body like an event's `recurrence`, expanded from the due date "
        "(`end_date`, else `start_date`; one is required). Completing the task creates the "
        "next instance (its `repeat` has COUNT lowered by one). `null` = doesn't repeat.",
    )

    finished_at = serializers.DateTimeField(
        required=False,
        allow_null=True,
        help_text="When the task was finished. Set by the server when the status becomes "
        "`finished` without it; always null for active tasks. Null on a finished task: not "
        "known.",
    )
    repeat_from = serializers.ChoiceField(
        required=False,
        choices=Task.RepeatFrom.choices,
        help_text="`due`: the next instance follows the due date. `completion`: it is due one "
        "interval after `finished_at` (the day, at the due date's local time); `repeat` may "
        "then only have FREQ, INTERVAL, COUNT, UNTIL and WKST.",
    )

    position = serializers.FloatField(
        required=False,
        help_text="Order among the tasks with the same parent, ascending. Starts as the time "
        "of creation in seconds since 1970; to move a task, send a number between those of its "
        "new neighbours.",
    )

    class Meta:
        model = Task
        fields = (
            "id",
            "client_id",
            "name",
            "category",
            "parent",
            "start_date",
            "end_date",
            "description",
            "priority",
            "status",
            "finished_at",
            "reminders",
            "repeat",
            "repeat_from",
            "position",
            "created_at",
            "updated_at",
            "version",
        )

    def validate(self, attrs):
        attrs = super().validate(attrs)
        if "repeat" in attrs:
            attrs["repeat"] = (attrs["repeat"] or "").strip().upper() or None

        def value(name):
            return attrs[name] if name in attrs else getattr(self.instance, name, None)

        owner = self._owner(attrs)
        parent = value("parent")
        if parent is not None and parent.author_id != owner.pk:
            if attrs.get("parent") is not None:
                raise serializers.ValidationError(
                    {"parent": _("Choose a task from a category of the same owner.")}
                )
            attrs["parent"] = None  # moved to a category of another owner

        rule = value("repeat")
        dependencies = {"repeat", "repeat_from", "start_date", "end_date"}
        changed = self.instance is None or dependencies & set(attrs)
        if rule and changed:
            due = value("end_date") or value("start_date")
            if due is None:
                raise serializers.ValidationError(
                    {"repeat": _("A repeating task needs a due date or a start date.")}
                )
            try:
                recurrence.normalize(rule, due, recurrence.zone(owner.time_zone))
                if value("repeat_from") == Task.RepeatFrom.COMPLETION:
                    recurrence.validate_interval(rule)
            except DjangoValidationError as exc:
                raise serializers.ValidationError({"repeat": exc.messages}) from exc
        return attrs

    def create(self, validated_data):
        if "reminders" not in validated_data:
            validated_data["reminders"] = list(self.context["request"].user.default_task_reminders)
        return super().create(validated_data)

    def update(self, instance, validated_data):
        user = self.context["request"].user
        if instance.author_id != user.pk:
            instance.changed_by = user
        return super().update(instance, validated_data)

    def validate_position(self, position):
        if not math.isfinite(position):
            raise serializers.ValidationError(_("Enter a number."))
        return position

    def validate_parent(self, parent):
        if parent is None or self.instance is None:
            return parent
        ancestor = parent
        while ancestor is not None:
            if ancestor.pk == self.instance.pk:
                raise serializers.ValidationError(
                    _("A task cannot be its own parent or a subtask of its subtasks.")
                )
            ancestor = ancestor.parent
        return parent
