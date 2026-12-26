"""Imports the events of an iCalendar (.ics) file: the reverse of `feed.py`.

- An event is recognised by its UID (`Event.ics_uid`, or the UID the feed gives to events and
  tasks the user can see, also shared ones), so importing a file again changes nothing.
- All-day events are stored from 00:00 to 23:59 in the user's time zone, as the feed expects.
- A series repeats in the user's time zone, the only one Librete knows. One written in another
  zone keeps its days (BYDAY is moved when the local day differs) but, when the zones change
  to summer time on different days, not its exact time between those days. When the days can't be
  kept ("first Monday" that is a Tuesday here), it is skipped.
- What can't be represented is skipped and reported, never imported with a different meaning.
- The file is untrusted: see `reader.py`, `_never_occurs` and `MAX_SECONDS`.

`plan_import` decides everything without writing, `save_items` only saves, so a dry run gives
the same answer as an import.
"""

import hashlib
import itertools
import re
import time as clock
from dataclasses import dataclass, field
from datetime import UTC, datetime, time, timedelta

from dateutil import rrule
from django.conf import settings
from django.core.exceptions import ValidationError
from django.utils.translation import gettext as _

from librete.contrib.events.models import Event
from librete.contrib.events.recurrence import normalize_exdates
from librete.contrib.reminders.validators import MAX_MINUTES_BEFORE, MAX_REMINDERS
from librete.contrib.sharing.access import visible
from librete.contrib.tasks.models import Task
from librete.utils import recurrence

from .feed import UTC_NAMES
from .reader import (
    Zones,
    moment,
    moments,
    parse_duration,
    parse_value,
    read,
)

MAX_EVENTS = 2000
# Skipped dates per series; more than this isn't a real calendar.
MAX_EXDATES = 2000
# An import that takes longer is given up (gunicorn stops a request after 30 seconds).
MAX_SECONDS = 25
# 1604 is the year Apple gives to birthdays without one.
FIRST_YEAR, LAST_YEAR = 1600, 2200
UID_LENGTH = Event._meta.get_field("ics_uid").max_length
NAME_LENGTH = Event._meta.get_field("name").max_length
LOCATION_LENGTH = Event._meta.get_field("location").max_length
WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]
# Two zones never differ by more within a series than their summer times.
SAME_DAY = timedelta(hours=12)
RULE_ERRORS = (ValidationError, ValueError, TypeError, KeyError, IndexError, OverflowError)

NEW, EXISTING, SKIPPED = "new", "existing", "skipped"


class ImportTooSlow(Exception):
    """The import would take more than MAX_SECONDS."""


class Unsupported(ValueError):
    """The event can't be represented in Librete."""


class Deadline:
    def __init__(self):
        self.end = clock.monotonic() + MAX_SECONDS

    def check(self):
        if clock.monotonic() > self.end:
            raise ImportTooSlow


@dataclass
class Item:
    """One event of the file. `event` and `overrides` are unsaved, without author/category."""

    uid: str
    event: Event
    status: str = NEW
    overrides: list = field(default_factory=list)
    # For a changed occurrence without its series: the UID of the series.
    series_uid: str | None = None


# Texts


def _line(value, separator, length):
    parts = (
        part.strip(" \t,") if separator == ", " else part.strip() for part in value.split("\n")
    )
    return separator.join(part for part in parts if part)[:length].strip()


def _uid(value):
    """The UID as stored: a very long one is shortened, but stays unique."""
    if len(value) <= UID_LENGTH:
        return value
    digest = hashlib.sha256(value.encode()).hexdigest()
    return f"{value[: UID_LENGTH - len(digest) - 1]}-{digest}"


def _sequence(component):
    value = component.text("SEQUENCE").strip()
    return int(value) if re.fullmatch(r"[0-9]{1,9}", value) else 0


# Dates


def _utc(value):
    """The instant in UTC, whole seconds; refuses dates no calendar has."""
    try:
        value = value.astimezone(UTC).replace(microsecond=0)
    except (ValueError, OverflowError) as exc:
        raise Unsupported from exc
    if not FIRST_YEAR <= value.year <= LAST_YEAR:
        raise Unsupported
    return value


class Span:
    """When a VEVENT takes place, and how its series maps to the user's time zone."""

    def __init__(self, component, zones, tz):
        start = moment(component, "DTSTART", zones)
        if start is None:
            raise Unsupported
        self.tz = tz
        self.zones = zones
        self.all_day = not isinstance(start, datetime)
        if self.all_day:
            start = datetime.combine(start, time(0), tzinfo=tz)
        self.source = start  # wall-clock time in the zone of the file
        self.start = _utc(start)
        self.local = self.start.astimezone(tz)
        self.local_time = self.local.time().replace(fold=0)
        # How many days later it is for the user (-1, 0 or 1).
        self.shift = self.local.date() - start.date()
        self.end = _utc(self._end(component, zones))
        if self.end < self.start:
            self.end = self.start

    def _end(self, component, zones):
        end = moment(component, "DTEND", zones)
        prop = component.get("DURATION")
        duration = parse_duration(prop.value) if prop else None
        try:
            if self.all_day:
                last = self.source.date()
                if end is not None:
                    end = end.date() if isinstance(end, datetime) else end
                    last = max(last, end - timedelta(days=1))
                elif duration is not None:
                    last = max(last, last + timedelta(days=duration[0] - 1))
                return datetime.combine(last, time(23, 59), tzinfo=self.tz)
            if isinstance(end, datetime):
                return end
            if end is not None:
                return datetime.combine(end, time(0), tzinfo=self.source.tzinfo)
            if duration is not None:
                days, rest = duration
                return (self.source + timedelta(days=days)).astimezone(UTC) + rest
        except (ValueError, OverflowError) as exc:
            raise Unsupported from exc
        return self.source

    def on_day(self, day):
        """The start for the user of the occurrence on `day` (a day in the file's zone)."""
        try:
            return _utc(datetime.combine(day + self.shift, self.local_time, tzinfo=self.tz))
        except OverflowError as exc:
            raise Unsupported from exc

    def occurrence(self, value):
        """The start in Librete of the occurrence an EXDATE or RECURRENCE-ID names."""
        if not isinstance(value, datetime):
            return self.on_day(value)
        if self.all_day:
            return self.on_day(value.date())
        instant = _utc(value)
        local = instant.astimezone(self.source.tzinfo)
        return self.on_day(local.date()) if local.time() == self.source.time() else instant

    def until(self, value):
        """UNTIL in UTC: (as in the file, for the user), both including the same occurrences."""
        end_of_day = time(23, 59, 59)
        until = parse_value(value, self.source.tzinfo)
        if until is None:
            raise Unsupported
        if self.all_day:
            day = until.date() if isinstance(until, datetime) else until
            until = datetime.combine(day, end_of_day, tzinfo=self.tz)
        elif not isinstance(until, datetime):
            until = datetime.combine(until, end_of_day, tzinfo=self.source.tzinfo)
        try:
            original = until.astimezone(UTC)
            if self.source.tzinfo != self.tz:
                # The last occurrence may be at another time for the user: name it exactly.
                local = until.astimezone(self.source.tzinfo)
                day = local.date()
                if local.time() < self.source.time():
                    day -= timedelta(days=1)
                until = datetime.combine(day + self.shift, self.local_time, tzinfo=self.tz)
            return tuple(
                # strftime doesn't pad years before 1000.
                until.strftime("%Y%m%dT%H%M%SZ").zfill(16)
                for until in (original, until.astimezone(UTC))
            )
        except (ValueError, OverflowError) as exc:
            raise Unsupported from exc


# Recurrence


def _never_occurs(parts, start):
    """Whether the rule can't produce anything (30 February, ...).

    dateutil searches such a rule day by day until the year 9999, which takes many seconds.
    The calendar repeats every 400 years, so the search is moved close to that end.
    """
    start = start.replace(tzinfo=None)
    start = start.replace(year=start.year + (9980 - start.year) // 400 * 400)
    rule = ";".join(
        f"{name}={value}" for name, value in parts.items() if name not in ("COUNT", "UNTIL")
    )
    return next(iter(rrule.rrulestr(rule, dtstart=start)), None) is None


def _moved_weekdays(parts, days):
    """The rule for a user for whom every occurrence is `days` later (or earlier)."""

    def move(value):
        return ",".join(
            WEEKDAYS[(WEEKDAYS.index(day) + days) % 7] if day in WEEKDAYS else day
            for day in value.split(",")
        )

    if parts["FREQ"] not in ("DAILY", "WEEKLY"):
        return parts
    moved = {name: move(value) if name == "BYDAY" else value for name, value in parts.items()}
    if parts["FREQ"] == "WEEKLY" and parts.get("INTERVAL", "1") != "1":
        # The week must turn with the days, or "every 2 weeks" would split them.
        moved["WKST"] = move(parts.get("WKST", "MO"))
    return moved


def _first_starts(parts, start, tz, limit, count=100):
    rule = ";".join(f"{name}={value}" for name, value in parts.items())
    starts = itertools.islice(recurrence.build(rule, start, tz), count)
    return [value.astimezone(UTC) for value in itertools.takewhile(lambda v: v < limit, starts)]


def _rule(component, span):
    """The RRULE as Librete stores it, or None for an event that doesn't repeat."""
    if component.lines.get("RDATE") or component.lines.get("EXRULE"):
        raise Unsupported
    rules = component.lines.get("RRULE", ())
    if not rules:
        return None
    prop = component.get("RRULE")
    value = prop.value.strip().upper().rstrip(";") if prop else ""
    if len(rules) > 1 or len(value) > recurrence.MAX_LENGTH:
        raise Unsupported
    pairs = [part.partition("=")[::2] for part in value.split(";")]
    parts = dict(pairs)
    if (
        len(parts) != len(pairs)
        or not set(parts) <= recurrence.PARTS
        or parts.get("FREQ") not in recurrence.FREQUENCIES
        # An interval of 0 would never end.
        or not re.fullmatch(r"0*[1-9][0-9]*", parts.get("INTERVAL", "1"))
    ):
        raise Unsupported
    moved = _moved_weekdays(parts, span.shift.days) if span.shift else dict(parts)
    if "UNTIL" in parts:
        parts["UNTIL"], moved["UNTIL"] = span.until(parts["UNTIL"])
    limit = span.start + recurrence.HORIZON
    try:
        if _never_occurs(moved, span.local):
            raise Unsupported
        rule = ";".join(f"{name}={value}" for name, value in moved.items())
        rule = recurrence.normalize(rule, span.start, span.tz)
        if not _first_starts(moved, span.start, span.tz, limit, count=1):
            raise Unsupported  # it ended before it began
        if span.source.tzinfo != span.tz:
            starts = _first_starts(moved, span.start, span.tz, limit)
            expected = _first_starts(parts, span.start, span.source.tzinfo, limit)
            pairs = itertools.zip_longest(expected, starts, fillvalue=limit)
            if any(abs(one - other) > SAME_DAY for one, other in pairs):
                raise Unsupported
    except RULE_ERRORS as exc:
        raise Unsupported from exc
    return rule


def _exdates(component, span):
    """Starts (UTC) of the occurrences the file leaves out."""
    values = moments(component, "EXDATE", span.zones)
    if len(values) > MAX_EXDATES:
        raise Unsupported
    found = set()
    for value in values:
        try:
            found.add(span.occurrence(value))
        except Unsupported:  # a date out of range excludes nothing
            continue
    return found


# Reminders


def _reminders(component, span, repeats=False):
    """Minutes before the start of the VALARMs; the closest ones when there are too many."""
    found = set()
    for alarm in component.walk("VALARM"):
        prop = alarm.get("TRIGGER")
        if prop is None or alarm.text("ACTION").strip().upper() == "NONE":
            continue
        duration = parse_duration(prop.value)
        try:
            if duration is not None:
                before = -(timedelta(days=duration[0]) + duration[1])
                if prop.param("RELATED").upper() == "END":
                    before -= span.end - span.start
            else:
                at = parse_value(prop.value, span.zones.get(prop.param("TZID")))
                if repeats or not isinstance(at, datetime):
                    continue
                before = span.start - _utc(at)
        except (Unsupported, OverflowError):
            continue
        minutes = before // timedelta(minutes=1)
        if 0 <= minutes <= MAX_MINUTES_BEFORE:
            found.add(minutes)
    return sorted(sorted(found)[:MAX_REMINDERS], reverse=True)


# Planning


def _fill(event, component, fallback=""):
    """The fields that don't depend on the dates."""
    event.name = _line(component.text("SUMMARY"), " ", NAME_LENGTH) or fallback
    event.location = _line(component.text("LOCATION"), ", ", LOCATION_LENGTH)
    event.description = component.text("DESCRIPTION").strip()
    return event


def _is_cancelled(component):
    return component.text("STATUS").strip().upper() == "CANCELLED"


def _single(component, span, name):
    """An event that doesn't repeat (also one that replaces an occurrence)."""
    event = _fill(Event(start_date=span.start, end_date=span.end), component, name)
    event.reminders = _reminders(component, span)
    return event


class _Planner:
    def __init__(self, user, text, deadline):
        self.deadline = deadline
        self.tz = UTC if user.time_zone in UTC_NAMES else recurrence.zone(user.time_zone)
        self.components, timezones = read(text, MAX_EVENTS)
        self.zones = Zones(timezones, self.tz)
        self.untitled = _("Untitled event")

    def span(self, component):
        return Span(component, self.zones, self.tz)

    def items(self):
        masters, changed = {}, {}
        for component in self.components:
            uid = component.text("UID").strip()
            # Without a UID (required, but some apps omit it) the same content is the same event.
            uid = _uid(uid) if uid else self._content_uid(component)
            group = changed if component.lines.get("RECURRENCE-ID") else masters
            group.setdefault(uid, []).append(component)

        items = []
        for uid, versions in masters.items():
            self.deadline.check()
            # A UID used again is an older or newer version of the event: the newest counts.
            newest = max(reversed(versions), key=_sequence)
            item = self._item(uid, newest, changed)
            items.append(item)
            for component in versions:
                if component is not newest:
                    status = SKIPPED if item.status == SKIPPED else EXISTING
                    items.append(Item(uid, self._preview(component), status))
        # Changed occurrences of a series that isn't in the file (an invitation to one date).
        for uid, components in changed.items():
            for component in components:
                self.deadline.check()
                items.append(self._orphan(uid, component))
        return items

    def _content_uid(self, component):
        lines = [line for name in sorted(component.lines) for line in component.lines[name]]
        return f"librete-import-{hashlib.sha256(chr(10).join(lines).encode()).hexdigest()}"

    def _preview(self, component):
        """What can be shown of an event that isn't imported."""
        event = _fill(Event(), component, self.untitled)
        try:
            span = self.span(component)
            event.start_date, event.end_date = span.start, span.end
        except Unsupported:
            pass
        return event

    def _item(self, uid, component, changed):
        """The item of an event or a series; takes its changed occurrences from `changed`."""
        try:
            if _is_cancelled(component):
                raise Unsupported
            span = self.span(component)
            event = _single(component, span, self.untitled)
            event.recurrence = _rule(component, span)
            if event.recurrence is None:
                # Changed occurrences without a series (RDATE is unsupported) stay in
                # `changed` and become events of their own.
                return Item(uid, event)
            event.reminders = _reminders(component, span, repeats=True)
            exdates = _exdates(component, span)
            overrides = {}
            components = changed.get(uid, ())
            for override in sorted(components, key=_sequence):
                self._override(override, span, event, overrides, exdates)
            event.exdates = normalize_exdates(list(exdates))
        except Unsupported:
            changed.pop(uid, None)
            return Item(uid, self._preview(component), SKIPPED)
        changed.pop(uid, None)
        return Item(uid, event, NEW, list(overrides.values()))

    def _override(self, component, series, event, overrides, exdates):
        self.deadline.check()
        original = moment(component, "RECURRENCE-ID", self.zones)
        if original is None:
            return
        if component.get("RECURRENCE-ID").param("RANGE"):  # "this and all following"
            raise Unsupported
        original = series.occurrence(original)
        overrides.pop(original, None)
        if _is_cancelled(component):
            exdates.add(original)
            return
        override = _single(component, self.span(component), event.name)
        override.original_start = original
        overrides[original] = override

    def _orphan(self, uid, component):
        original = moment(component, "RECURRENCE-ID", self.zones)
        name = "" if original is None else original.isoformat()
        series_uid, uid = uid, _uid(f"{uid}/{name}")
        try:
            if original is None or _is_cancelled(component):
                raise Unsupported
            event, status = _single(component, self.span(component), self.untitled), NEW
        except Unsupported:
            event, status = self._preview(component), SKIPPED
        return Item(uid, event, status, series_uid=series_uid)


def _feed_uids(user, uids):
    """Those of `uids` that the feed gives to events and tasks this user can see."""
    pattern = re.compile(
        rf"librete-(event|task)-([1-9][0-9]{{0,17}})@{re.escape(settings.PUBLIC_DOMAIN)}"
    )
    found = {"event": {}, "task": {}}
    for uid in uids:
        if match := pattern.fullmatch(uid):
            found[match.group(1)][int(match.group(2))] = uid
    own = set()
    for model, ids in ((Event, found["event"]), (Task, found["task"])):
        items = visible(model.objects.filter(pk__in=ids), user)
        existing = items.values_list("pk", flat=True)
        own.update(ids[pk] for pk in existing)
    return own


def plan_import(user, text, deadline):
    """The file's events as `Item`s in start order (those without a start last).

    Raises `InvalidFile`, `TooManyEvents` or `ImportTooSlow`.
    """
    items = _Planner(user, text, deadline).items()
    last = datetime.max.replace(tzinfo=UTC)
    return sorted(items, key=lambda item: item.event.start_date or last)


def mark_existing(user, items):
    """Set the status of the events the user already has, or sees in shared categories.

    Call it with the owner locked.
    """
    uids = {item.uid for item in items} | {item.series_uid for item in items if item.series_uid}
    known = _feed_uids(user, uids)
    known.update(
        visible(Event.objects.filter(original_start=None, ics_uid__in=uids), user).values_list(
            "ics_uid", flat=True
        )
    )
    stored = frozenset(known)
    for item in items:
        if item.uid in known or item.series_uid in stored:
            item.status = EXISTING
        elif item.status == NEW:
            # Two items with the same UID can't both be stored.
            known.add(item.uid)


def save_items(user, category, items, deadline):
    """Store the new events. Call it in a transaction with the owner locked."""
    for item in items:
        if item.status != NEW:
            continue
        deadline.check()
        event = item.event
        event.author, event.category, event.ics_uid = user, category, item.uid
        reminders = event.reminders
        if item.overrides and reminders:
            # Every override refreshes the reminders of its series: set them only once.
            event.reminders = []
        event.save()
        for override in item.overrides:
            deadline.check()
            override.author, override.category, override.ics_uid = user, category, item.uid
            override.recurrence_parent = event
            override.save()
        if event.reminders != reminders:
            event.reminders = reminders
            event.save()
