"""Turns the model's suggestions into API payloads the app can send as they are."""

from dataclasses import dataclass
from datetime import datetime, time, timedelta
from types import SimpleNamespace

from django.utils import translation

from librete.contrib.events.serializers import EventSerializer
from librete.contrib.notes.serializers import NoteSerializer
from librete.contrib.tasks.models import Task
from librete.contrib.tasks.serializers import TaskSerializer
from librete.utils.recurrence import format_utc

from .context import END_OF_DAY, TASK
from .models import Proposal

MAX_PROPOSALS = 8
Action = Proposal.Action
SERIALIZERS = {
    Action.CREATE_TASK: TaskSerializer,
    Action.UPDATE_TASK: TaskSerializer,
    Action.COMPLETE_TASK: TaskSerializer,
    Action.CREATE_EVENT: EventSerializer,
    Action.CREATE_NOTE: NoteSerializer,
}


class InvalidSuggestion(Exception):
    pass


@dataclass(frozen=True)
class Checked:
    action: str
    payload: dict
    reason: str
    target_id: int | None = None
    target_version: int | None = None


def _moment(value, tz, time_of_day):
    """The model's local date or date and time as UTC; a bare date gets `time_of_day`."""
    if not value:
        return None
    try:
        moment = datetime.fromisoformat(value)
    except ValueError as exc:
        raise InvalidSuggestion(f"{value!r} is not YYYY-MM-DD or YYYY-MM-DDTHH:MM.") from exc
    if len(value) == len("YYYY-MM-DD"):
        moment = datetime.combine(moment, time_of_day)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=tz)
    return moment


def _task_fields(suggestion, tz):
    due = _moment(suggestion.due, tz, END_OF_DAY)
    repeat = suggestion.repeat and suggestion.repeat.strip().removeprefix("RRULE:")
    return {
        "name": suggestion.name,
        "category": suggestion.category_id,
        "description": suggestion.text,
        "end_date": due and format_utc(due),
        "priority": suggestion.priority,
        "repeat": repeat,
        "repeat_from": suggestion.repeat_from if repeat else None,
    }


def _event_fields(suggestion, tz):
    start = _moment(suggestion.start or suggestion.due, tz, time.min)
    if start is None:
        raise InvalidSuggestion("An event needs a start.")
    # Without times the event lasts all day, which the app stores as 00:00 to 23:59.
    all_day = len(suggestion.start or suggestion.due) == len("YYYY-MM-DD")
    default_end = datetime.combine(start, END_OF_DAY, start.tzinfo)
    end = _moment(suggestion.end, tz, END_OF_DAY) or (
        default_end if all_day else start + timedelta(hours=1)
    )
    return {
        "name": suggestion.name,
        "category": suggestion.category_id,
        "description": suggestion.text,
        "start_date": format_utc(start),
        "end_date": format_utc(end),
        "location": suggestion.location,
    }


def _payload(suggestion, tz):
    if suggestion.action == Action.COMPLETE_TASK:
        return {"status": Task.Status.FINISHED.value}
    if suggestion.action == Action.CREATE_EVENT:
        fields = _event_fields(suggestion, tz)
    elif suggestion.action == Action.CREATE_NOTE:
        fields = {
            "name": suggestion.name,
            "category": suggestion.category_id,
            "text": suggestion.text,
        }
    else:
        fields = _task_fields(suggestion, tz)
        if suggestion.action == Action.CREATE_TASK:
            fields["priority"] = fields["priority"] or Task.Priority.MEDIUM.value
    return {name: value for name, value in fields.items() if value is not None}


def check(suggestion, user, snapshot):
    """The suggestion as a `Checked` proposal, or `InvalidSuggestion` saying what is wrong."""
    item = instance = None
    if suggestion.action in (Action.UPDATE_TASK, Action.COMPLETE_TASK):
        item = snapshot.items.get((TASK, suggestion.task_id))
        instance = item and Task.objects.filter(author=user, pk=item.id).first()
        if instance is None:
            raise InvalidSuggestion(f"There is no task {suggestion.task_id}.")
        if suggestion.action == Action.COMPLETE_TASK and not item.active:
            raise InvalidSuggestion("The task is already finished.")
    # The serializer accepts all of the user's categories, also the excluded ones.
    category = suggestion.category_id
    if category is not None and category not in snapshot.categories:
        raise InvalidSuggestion(f"There is no category {category}.")
    payload = _payload(suggestion, snapshot.now.tzinfo)
    if not payload:
        raise InvalidSuggestion("Nothing to change.")
    serializer = SERIALIZERS[suggestion.action](
        instance,
        data=payload,
        partial=instance is not None,
        context={"request": SimpleNamespace(user=user)},
    )
    with translation.override("en"):
        if not serializer.is_valid():
            errors = [f"{key}: {' '.join(map(str, e))}" for key, e in serializer.errors.items()]
            raise InvalidSuggestion("; ".join(errors))
    return Checked(
        suggestion.action,
        payload,
        suggestion.reason,
        item and item.id,
        item and item.version,
    )


def check_all(suggestions, user, snapshot):
    """(valid proposals, error messages for the model)."""
    valid, errors = [], []
    for number, suggestion in enumerate(suggestions[:MAX_PROPOSALS], 1):
        try:
            valid.append(check(suggestion, user, snapshot))
        except InvalidSuggestion as error:
            errors.append(f"Suggestion {number} ({suggestion.action}): {error}")
    return valid, errors
