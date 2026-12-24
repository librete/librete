"""What the assistant gets to see: a user's items as plain data, and the prompt made of them.

Everything is loaded before the model runs. Its tools run in other threads, i.e. on other
database connections, so they only read the `Snapshot`.
"""

import re
from dataclasses import dataclass, field
from datetime import datetime, time, timedelta

from django.db.models.functions import Coalesce
from django.utils import timezone

from librete.contrib.categories.models import Category
from librete.contrib.events.models import Event
from librete.contrib.events.recurrence import occurrences, overridden_starts
from librete.contrib.notes.models import Note
from librete.contrib.tasks.models import Task
from librete.utils.recurrence import zone

from .models import Fact, Message
from .weather import forecast

TASK, EVENT, NOTE = "task", "event", "note"
SOON = timedelta(days=30)
EVENTS_AHEAD = timedelta(days=21)
HISTORY_MESSAGES = 30
SEARCH_RESULTS = 15
# Bounds the work for accounts with extreme amounts of data.
MAX_ROWS = 3000
# Room for the instructions and the schemas of the tools and the answer.
FIXED_TOKENS = 2500
END_OF_DAY = time(23, 59)


@dataclass(frozen=True)
class Item:
    type: str
    id: int
    name: str
    line: str
    text: str = ""
    version: int = 0
    active: bool = True
    due: datetime | None = None

    @property
    def key(self):
        return self.type, self.id


@dataclass(frozen=True)
class Snapshot:
    now: datetime  # in the user's time zone
    language: str
    categories: dict  # {id: name}
    items: dict  # {(type, id): Item}, the most relevant first within each type
    upcoming: tuple = ()  # keys of the events of the next weeks, soonest first
    facts: dict = field(default_factory=dict)  # {id: line}
    history: tuple = ()  # lines, oldest first
    weather: tuple = ()  # lines, one per day

    def of_type(self, type):
        return [item for item in self.items.values() if item.type == type]

    def search(self, query):
        """Items containing words of the query, best first. Word endings may differ."""
        stems = {_stem(word) for word in _words(query) if len(word) > 2}
        scored = []
        for item in self.items.values():
            name, text = _words(item.name), _words(f"{item.line} {item.text}")
            score = sum(3 if _has(name, stem) else 1 if _has(text, stem) else 0 for stem in stems)
            if score:
                scored.append((-score, not item.active, len(scored), item))
        return [item for *_, item in sorted(scored, key=lambda row: row[:3])]


def _words(text):
    return set(re.findall(r"\w+", text.casefold()))


def _stem(word):
    """Bulgarian and English mostly inflect at the end: "маслото" should find "масло"."""
    return word[: max(4, len(word) - 3)]


def _has(words, stem):
    return any(word.startswith(stem) for word in words)


def tokens(text):
    """A cautious estimate: about 3 characters per token in English, 1.5 in Cyrillic."""
    return len(text.encode()) // 3 + 1


def format_moment(moment, tz, end_of_day=False):
    """'Fri 2026-12-25 18:00', or only the day for a due date without a time (23:59)."""
    local = moment.astimezone(tz)
    if end_of_day and local.time().replace(second=0, microsecond=0) == END_OF_DAY:
        return local.strftime("%a %Y-%m-%d")
    return local.strftime("%a %Y-%m-%d %H:%M")


def _join(*parts):
    """One line: names can hold line breaks, e.g. in imported events."""
    return " · ".join(" ".join(part.split()) for part in parts if part)


def _task_item(task, categories, now):
    tz = now.tzinfo
    due = task.end_date or task.start_date
    active = task.status == Task.Status.ACTIVE
    if active:
        state = due and f"due {format_moment(due, tz, end_of_day=True)}"
        if due and due < now:
            state = f"OVERDUE, {state}"
    elif task.finished_at:
        state = f"finished {task.finished_at.astimezone(tz):%Y-%m-%d}"
    else:
        state = "finished, date unknown"
    starts = active and task.start_date and task.end_date
    repeat = task.repeat and f"repeats {task.repeat} from the {_REPEAT_FROM[task.repeat_from]}"
    line = _join(
        f"[task {task.pk}] {task.name}",
        categories.get(task.category_id),
        state,
        starts and f"starts {format_moment(task.start_date, tz)}",
        active and task.priority and f"{task.priority} priority",
        repeat,
        task.parent_id and f"subtask of task {task.parent_id}",
    )
    return Item(TASK, task.pk, task.name, line, task.description or "", task.version, active, due)


_REPEAT_FROM = {
    Task.RepeatFrom.DUE: "due date",
    Task.RepeatFrom.COMPLETION: "day it is finished",
}


def _event_item(event, categories, tz, start=None, end=None):
    start, end = start or event.start_date, end or event.end_date
    line = _join(
        f"[event {event.pk}] {event.name}",
        categories.get(event.category_id),
        f"{format_moment(start, tz)} to {format_moment(end, tz)}",
        event.location,
        event.recurrence and f"repeats {event.recurrence}",
    )
    return Item(EVENT, event.pk, event.name, line, event.description or "", due=start)


def _events(queryset, categories, now):
    """({key: Item}, keys of those in the next weeks). A series is shown at its next start."""
    tz, until = now.tzinfo, now + EVENTS_AHEAD
    events = list(queryset.order_by("-start_date")[:MAX_ROWS])
    skipped = overridden_starts(event for event in events if event.recurrence_parent_id)
    items = {}
    for event in events:
        start, end = event.start_date, event.end_date
        if event.recurrence:
            dates = occurrences(event, tz, now, until, skipped.get(event.pk, frozenset()))
            if dates:
                start, end = min(dates)
        item = _event_item(event, categories, tz, start, end)
        items[item.key] = item, end
    upcoming = [item for item, end in items.values() if item.due <= until and end >= now]
    upcoming.sort(key=lambda item: item.due)
    return {key: item for key, (item, _) in items.items()}, tuple(i.key for i in upcoming)


def _history(user, tz, run):
    messages = (
        Message.objects.filter(user=user)
        .exclude(run=run)
        .prefetch_related("run__proposals")
        .order_by("-created_at", "-pk")[:HISTORY_MESSAGES]
    )
    lines = []
    for message in reversed(messages):
        lines.append(
            f"{message.role} ({message.created_at.astimezone(tz):%Y-%m-%d %H:%M}): {message.text}"
        )
        if message.role == Message.Role.ASSISTANT:
            lines += [
                f"(assistant suggested {proposal.action}: "
                f"{proposal.payload.get('name') or f'task {proposal.target_id}'}; "
                f"the user's decision: {proposal.status})"
                for proposal in message.run.proposals.all()
            ]
    return tuple(lines)


def load_snapshot(user, assistant_settings, run=None, now=None):
    """Everything the assistant may know about the user, without the excluded categories."""
    now = (now or timezone.now()).astimezone(zone(user.time_zone))
    excluded = set(assistant_settings.excluded_categories.values_list("pk", flat=True))
    categories = dict(
        Category.objects.filter(author=user).exclude(pk__in=excluded).values_list("pk", "name")
    )

    def allowed(model):
        return model.objects.filter(author=user, category__in=categories)

    active = allowed(Task).filter(status=Task.Status.ACTIVE)[:MAX_ROWS]
    finished = (
        allowed(Task)
        .filter(status=Task.Status.FINISHED)
        .order_by(Coalesce("finished_at", "updated_at").desc())[:MAX_ROWS]
    )
    items = {}
    for task in [*sorted(active, key=_urgency), *finished]:
        item = _task_item(task, categories, now)
        items[item.key] = item
    events, upcoming = _events(allowed(Event), categories, now)
    items |= events
    for note in allowed(Note).order_by("-updated_at")[:MAX_ROWS]:
        line = _join(f"[note {note.pk}] {note.name}", categories[note.category_id])
        items[NOTE, note.pk] = Item(NOTE, note.pk, note.name, line, note.text)

    facts = {
        fact.pk: f"[fact {fact.pk}] {fact.text} (as of {fact.as_of})"
        for fact in Fact.objects.filter(user=user, replaced_by=None)
    }
    return Snapshot(
        now=now,
        language=user.language,
        categories=categories,
        items=items,
        upcoming=upcoming,
        facts=facts,
        history=_history(user, now.tzinfo, run),
        weather=forecast(assistant_settings.home),
    )


_PRIORITIES = {Task.Priority.HIGH: 0, Task.Priority.MEDIUM: 1, Task.Priority.LOW: 2}


def _urgency(task):
    due = task.end_date or task.start_date
    return due is None, due.timestamp() if due else 0, _PRIORITIES.get(task.priority, 3)


def output_tokens(context):
    return min(8000, context // 4)


class _Budget:
    def __init__(self, size):
        self.left = size

    def take(self, lines, share=1.0):
        """The first lines that fit in what is left (or in that share of it)."""
        available = int(self.left * share)
        taken = []
        for line in lines:
            cost = tokens(line)
            if cost > available:
                break
            available -= cost
            self.left -= cost
            taken.append(line)
        return taken


def build_prompt(snapshot, question, context):
    """The user prompt: the data that fits, most useful first, and what has to be answered.

    A quarter of the context is kept for tool results and another for the answer.
    """
    budget = _Budget(context - output_tokens(context) - context // 4 - FIXED_TOKENS)
    budget.left -= tokens(question)
    shown = set()

    def section(title, items, share=1.0):
        items = [item for item in items if item.key not in shown]
        lines = budget.take([item.line for item in items], share)
        shown.update(item.key for item in items[: len(lines)])
        return _section(title, lines, len(items) - len(lines))

    tasks = snapshot.of_type(TASK)
    active = [task for task in tasks if task.active]
    soon = [task for task in active if task.due and task.due <= snapshot.now + SOON]
    category_lines = [f"{pk}: {name}" for pk, name in snapshot.categories.items()]
    categories = budget.take(category_lines, 0.3)
    facts = budget.take(snapshot.facts.values(), 0.3)
    weather = budget.take(snapshot.weather, 0.2)
    history = budget.take(reversed(snapshot.history), 0.3)[::-1]
    parts = [
        f"Now: {snapshot.now:%A %Y-%m-%d %H:%M} ({snapshot.now.tzinfo})",
        _section("Categories (id: name)", categories, len(category_lines) - len(categories)),
        _section("Remembered facts", facts, len(snapshot.facts) - len(facts)),
        _section("Weather forecast at the user's home", weather, 0),
        section("Items matching the message", snapshot.search(question)[:SEARCH_RESULTS], 0.4),
        section("Tasks overdue or due within 30 days", soon, 0.6),
        section("Events of the next 3 weeks", [snapshot.items[k] for k in snapshot.upcoming], 0.5),
        section("Other active tasks", active, 0.6),
        section("Finished tasks, latest first", [t for t in tasks if not t.active], 0.6),
        section("Notes (titles only)", snapshot.of_type(NOTE)),
        _section("Conversation so far", history, len(snapshot.history) - len(history)),
    ]
    # Stored text must not be able to end the block it is quoted in.
    data = "\n\n".join(part for part in parts if part).replace("</data", "< /data")
    return f"<data>\n{data}\n</data>\n\n{question}"


def _section(title, lines, omitted):
    if not lines and not omitted:
        return ""
    more = [f"({omitted} more not shown)"] if omitted else []
    return "\n".join([f"## {title}", *lines, *more])
