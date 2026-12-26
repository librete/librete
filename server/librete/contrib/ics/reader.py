"""Reads the parts of an iCalendar (RFC 5545) file that the import needs.

The file is untrusted, and `icalendar`'s `Calendar.from_ical` is not made for that: it keeps
the VTIMEZONEs of a file in a cache shared by the whole process (one user's file would change
how the next one is read) and expands their rules. So only its content line functions are used
here. Nothing is ever fetched, and properties that aren't needed (attachments…) aren't parsed.
"""

import functools
import re
from datetime import UTC, date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo, available_timezones

from dateutil import tz as dateutil_tz
from dateutil.relativedelta import FR, MO, SA, SU, TH, TU, WE, relativedelta
from icalendar.parser import Contentlines, unescape_backslash
from icalendar.timezone.windows_to_olson import WINDOWS_TO_OLSON

from .feed import UTC_NAMES

NAME_RE = re.compile(r"[A-Za-z0-9-]+")
# The components and properties that are kept; everything else is skipped unread.
PROPERTIES = {
    "VEVENT": {
        "UID",
        "SUMMARY",
        "LOCATION",
        "DESCRIPTION",
        "DTSTART",
        "DTEND",
        "DURATION",
        "STATUS",
        "SEQUENCE",
        "RRULE",
        "RDATE",
        "EXRULE",
        "EXDATE",
        "RECURRENCE-ID",
    },
    "VALARM": {"ACTION", "TRIGGER"},
    "VTIMEZONE": {"TZID", "X-LIC-LOCATION"},
    "STANDARD": {"DTSTART", "RRULE", "TZOFFSETTO"},
    "DAYLIGHT": {"DTSTART", "RRULE", "TZOFFSETTO"},
}

DATE_RE = re.compile(r"(\d{4})(\d\d)(\d\d)", re.ASCII)
DATE_TIME_RE = re.compile(r"(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)?(Z?)", re.ASCII)
DURATION_RE = re.compile(
    r"([+-]?)P(?:(\d{1,9})W)?(?:(\d{1,9})D)?"
    r"(?:T(?:(\d{1,9})H)?(?:(\d{1,9})M)?(?:(\d{1,9})S)?)?",
    re.ASCII,
)
OFFSET_RE = re.compile(r"([+-])(\d\d)(\d\d)(\d\d)?", re.ASCII)
NTH_WEEKDAY_RE = re.compile(r"([+-]?[1-5])(MO|TU|WE|TH|FR|SA|SU)", re.ASCII)
WEEKDAYS = {"MO": MO, "TU": TU, "WE": WE, "TH": TH, "FR": FR, "SA": SA, "SU": SU}


class InvalidFile(ValueError):
    """The text is not an iCalendar file."""


class TooManyEvents(ValueError):
    """The file has more VEVENTs than allowed."""


class Property:
    def __init__(self, params, value):
        self.params = params
        self.value = value

    @property
    def text(self):
        return unescape_backslash(self.value)

    def param(self, name):
        value = self.params.get(name, "")
        return value if isinstance(value, str) else ",".join(map(str, value))


class Component:
    def __init__(self, name):
        self.name = name
        self.lines = {}
        self.children = []

    def all(self, name):
        """The (readable) properties with this name."""
        found = []
        for line in self.lines.get(name, ()):
            try:
                _name, params, value = line.raw_parts()
            except ValueError:
                continue
            found.append(Property(params, value))
        return found

    def get(self, name):
        found = self.all(name)
        return found[0] if found else None

    def text(self, name):
        prop = self.get(name)
        return prop.text if prop else ""

    def walk(self, name):
        return [child for child in self.children if child.name == name]


def read(text, max_events):
    """(VEVENTs, {TZID: VTIMEZONE}) of an iCalendar file, as `Component`s."""
    text = text.removeprefix("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    events, zones, stack = [], {}, []
    calendars = event_count = 0
    for line in Contentlines.from_ical(text):
        match = NAME_RE.match(line)
        name = match.group().upper() if match else ""
        if name == "BEGIN":
            component = Component(line.partition(":")[2].strip().upper())
            if component.name == "VEVENT":
                event_count += 1
                if event_count > max_events:
                    raise TooManyEvents
            if not stack:
                if component.name != "VCALENDAR":
                    raise InvalidFile
                calendars += 1
            stack.append(component)
        elif name == "END":
            component = stack.pop() if stack else None
            if component is None or component.name != line.partition(":")[2].strip().upper():
                raise InvalidFile
            if len(stack) == 1:
                if component.name == "VEVENT":
                    events.append(component)
                elif component.name == "VTIMEZONE":
                    zones.setdefault(component.text("TZID"), component)
            elif stack and component.name in PROPERTIES:
                stack[-1].children.append(component)
        elif stack and name in PROPERTIES.get(stack[-1].name, ()):
            stack[-1].lines.setdefault(name, []).append(line)
    if stack or not calendars:
        raise InvalidFile
    return events, zones


# Time zones


@functools.cache
def _known_zones():
    """{lower-case name: IANA name}, including the names Windows and Outlook use."""
    names = {name.lower(): name for name in available_timezones()}
    windows = {name.lower(): iana for name, iana in WINDOWS_TO_OLSON.items() if iana}
    return windows | names


def _known_zone(tzid):
    # Some apps write a prefix: "/freeassociation.sourceforge.net/Europe/Sofia".
    parts = tzid.strip().strip("/").lower().split("/")[-6:]
    for start in range(len(parts)):
        name = _known_zones().get("/".join(parts[start:]))
        if name is not None:
            return UTC if name in UTC_NAMES else ZoneInfo(name)
    return None


def _offset(component):
    match = OFFSET_RE.fullmatch(component.text("TZOFFSETTO").strip())
    if match is None:
        return None
    sign, hours, minutes, seconds = match.groups()
    offset = timedelta(hours=int(hours), minutes=int(minutes), seconds=int(seconds or 0))
    return None if offset >= timedelta(days=1) else -offset if sign == "-" else offset


def _change(component):
    """When the offset starts every year ("last Sunday of March at 03:00"), or None."""
    rule = dict(part.partition("=")[::2] for part in component.text("RRULE").upper().split(";"))
    weekday = NTH_WEEKDAY_RE.fullmatch(rule.get("BYDAY", ""))
    month = rule.get("BYMONTH", "")
    start = parse_value(component.text("DTSTART"), UTC)
    if (
        rule.get("FREQ") != "YEARLY"
        or weekday is None
        or not re.fullmatch(r"0?[1-9]|1[0-2]", month, re.ASCII)
        or not isinstance(start, datetime)
    ):
        return None
    nth = int(weekday.group(1))
    return {
        "month": int(month),
        "day": 1 if nth > 0 else 31,
        "weekday": WEEKDAYS[weekday.group(2)](nth),
        "hours": start.hour,
        "minutes": start.minute,
    }


def _custom_zone(component):
    """The zone a VTIMEZONE describes, from its latest rules (earlier ones are ignored)."""

    def latest(name):
        found = component.walk(name)
        return max(found, key=lambda item: item.text("DTSTART"), default=None)

    standard, daylight = latest("STANDARD"), latest("DAYLIGHT")
    offset = _offset(standard or daylight) if standard or daylight else None
    if offset is None:
        return None
    if standard and daylight:
        summer = _offset(daylight)
        begins, ends = _change(daylight), _change(standard)
        if summer is not None and summer != offset and begins and ends:
            # dateutil wants the end in standard time, the file has it in summer time.
            ends["minutes"] -= int((summer - offset).total_seconds()) // 60
            return dateutil_tz.tzrange(
                "STD", offset, "DST", summer, relativedelta(**begins), relativedelta(**ends)
            )
    return timezone(offset)


class Zones:
    """Resolves TZIDs: known zones by name, others from the file's VTIMEZONEs."""

    def __init__(self, components, default):
        self.components = components
        self.default = default
        self._cache = {}

    def get(self, tzid):
        """The zone, or the default one (the user's) without a TZID or with an unknown one."""
        if not tzid:
            return self.default
        if tzid not in self._cache:
            self._cache[tzid] = self._resolve(tzid) or self.default
        return self._cache[tzid]

    def _resolve(self, tzid):
        zone = _known_zone(tzid)
        component = self.components.get(tzid)
        if zone is None and component is not None:
            zone = _known_zone(component.text("X-LIC-LOCATION")) or _custom_zone(component)
        return zone


# Values


def parse_value(value, tz):
    """A date, or a date-time in `tz` (in UTC when it ends with `Z`); None when malformed."""
    value = value.strip().upper()
    try:
        if match := DATE_RE.fullmatch(value):
            return date(*map(int, match.groups()))
        if match := DATE_TIME_RE.fullmatch(value):
            *numbers, utc = match.groups()
            return datetime(*(int(number or 0) for number in numbers), tzinfo=UTC if utc else tz)
    except ValueError:
        pass
    return None


def moments(component, name, zones):
    """The dates and date-times of a property (EXDATE may list several)."""
    found = []
    for prop in component.all(name):
        tz = zones.get(prop.param("TZID"))
        found.extend(parse_value(value, tz) for value in prop.value.split(","))
    return [value for value in found if value is not None]


def moment(component, name, zones):
    return next(iter(moments(component, name, zones)), None)


def parse_duration(value):
    """(days, rest as a timedelta), or None. Days are calendar days, hours are exact."""
    match = DURATION_RE.fullmatch(value.strip().upper())
    if match is None:
        return None
    sign = -1 if match.group(1) == "-" else 1
    weeks, days, hours, minutes, seconds = (int(number or 0) for number in match.groups()[1:])
    try:
        rest = timedelta(hours=hours, minutes=minutes, seconds=seconds)
    except OverflowError:
        return None
    return sign * (weeks * 7 + days), sign * rest
