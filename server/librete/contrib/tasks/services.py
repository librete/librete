"""Repeating tasks (the next instance created when one is completed) and the deletion of old
finished tasks."""

import uuid
from datetime import timedelta

from django.db import transaction
from django.utils import timezone

from librete.contrib.categories.models import Category
from librete.utils import recurrence
from librete.utils.models import lock_owner

from .models import Task


def due_date(task):
    """The date reminders and repeats are measured from: `end_date`, else `start_date`."""
    return task.end_date or task.start_date


def next_instance_client_id(task, next_due):
    """UUIDv5(NAMESPACE_URL, "librete:task-repeat:<series_key>:<next due, UTC>").

    `series_key` is the completed task's `client_id`, or `id:<pk>` without one. The app
    derives the same id when it completes a task offline, so the instance is never doubled.
    """
    series_key = str(task.client_id) if task.client_id else f"id:{task.pk}"
    name = f"librete:task-repeat:{series_key}:{recurrence.format_utc(next_due)}"
    return uuid.uuid5(uuid.NAMESPACE_URL, name)


def next_due_date(task):
    """When the instance after `task` is due, or None (no rule, or ended).

    Counted from the due date: the rule's next occurrence strictly after it. Counted from
    the completion: one interval after the day it was finished, at the due date's local time.
    """
    due = due_date(task)
    if not task.repeat or due is None:
        return None
    tz = recurrence.zone(task.author.time_zone)
    if task.repeat_from == Task.RepeatFrom.COMPLETION and task.finished_at:
        finished_on = task.finished_at.astimezone(tz).date()
        base = due.astimezone(tz)
        base = base.replace(year=finished_on.year, month=finished_on.month, day=finished_on.day)
        return recurrence.after_interval(task.repeat, base, tz)
    return recurrence.next_after(task.repeat, due, tz)


def remaining_rule(rule):
    """The rule for the next instance: COUNT counts the instances left, so it drops by one.

    Each instance expands the rule from its own due date, so without this a COUNT would
    never run out.
    """
    parts = rule.split(";")
    for index, part in enumerate(parts):
        name, _, value = part.partition("=")
        if name == "COUNT":
            parts[index] = f"COUNT={int(value) - 1}"
    return ";".join(parts)


def create_next_instance(task, using=None):
    """Create the instance after `task` (just completed); return it, or None.

    Nothing is created when the rule has ended or the instance already exists (the app
    created it offline with the same derived `client_id`).
    """
    next_due = next_due_date(task)
    if next_due is None:
        return None
    # Counted from the completion, the next due date depends on when the task was finished.
    # Finishing it again on another day must not create a second instance, so the id is
    # derived from this task's own due date instead.
    from_completion = task.repeat_from == Task.RepeatFrom.COMPLETION
    client_id = next_instance_client_id(task, due_date(task) if from_completion else next_due)
    manager = Task.objects.db_manager(using)
    if manager.filter(author_id=task.author_id, client_id=client_id).exists():
        return None
    delta = next_due - due_date(task)
    fields = {
        "name": task.name,
        "category_id": task.category_id,
        "parent_id": task.parent_id,
        "description": task.description,
        "priority": task.priority,
        "repeat": remaining_rule(task.repeat),
        "repeat_from": task.repeat_from,
        "reminders": list(task.reminders),
    }
    return manager.create(
        author_id=task.author_id,
        client_id=client_id,
        status=Task.Status.ACTIVE,
        start_date=task.start_date + delta if task.start_date else None,
        end_date=task.end_date + delta if task.end_date else None,
        **fields,
    )


def _expired(category, now):
    """Tasks finished longer ago than the category keeps them. Without `finished_at` it isn't
    known when that was, so those are kept."""
    limit = now - timedelta(days=category.delete_finished_after)
    return category.tasks.filter(status=Task.Status.FINISHED, finished_at__lt=limit)


def _with_kept_subtasks(ids):
    """The tasks among `ids` with a subtask (at any depth) that isn't among them.

    Deleting a task deletes its subtasks, so these have to stay.
    """
    kept = set()
    edges = list(Task.objects.filter(parent_id__in=ids).values_list("pk", "parent_id"))
    while found := {p for pk, p in edges if pk not in ids or pk in kept} - kept:
        kept |= found
    return kept


def delete_old_finished_tasks(now=None):
    """Delete finished tasks as set by their category's `delete_finished_after`.

    One transaction per category, holding the owner's lock, so a task that is reopened at the
    same time is either seen as active or already gone. Returns the number of deleted tasks.
    """
    now = now or timezone.now()
    count = 0
    for category in Category.objects.filter(delete_finished_after__isnull=False):
        if not _expired(category, now).exists():
            continue
        with transaction.atomic():
            lock_owner(category.author_id)
            # The setting may have changed while waiting.
            category = Category.objects.filter(
                pk=category.pk, delete_finished_after__isnull=False
            ).first()
            if category is None:
                continue
            ids = set(_expired(category, now).values_list("pk", flat=True))
            ids -= _with_kept_subtasks(ids)
            # Instances are deleted one by one by the collector, so the change log gets a row
            # for each of them.
            Task.objects.filter(pk__in=ids).delete()
            count += len(ids)
    return count
