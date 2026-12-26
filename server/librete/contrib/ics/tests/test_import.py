import random
from datetime import UTC, datetime, timedelta

import pytest

from librete.contrib.events.models import Event
from librete.contrib.ics import importer
from librete.contrib.ics.feed import build_feed
from librete.contrib.ics.import_views import IcsImportThrottle
from librete.contrib.ics.reader import InvalidFile
from librete.contrib.reminders.models import ScheduledReminder
from librete.contrib.sync.models import Change
from librete.tests.factories import (
    CategoryFactory,
    EventFactory,
    ShareFactory,
    TaskFactory,
    UserFactory,
)

URL = "/api/events/import/"


def utc(*args):
    return datetime(*args, tzinfo=UTC)


def vevent(*lines, uid="one@example.com", start="DTSTART:20300305T130000Z"):
    head = [f"UID:{uid}"] if uid else []
    return "\r\n".join(["BEGIN:VEVENT", *head, *([start] if start else []), *lines, "END:VEVENT"])


def calendar(*components):
    return "\r\n".join(
        ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Test//EN", *components, "END:VCALENDAR", ""]
    )


@pytest.fixture
def user(db):
    return UserFactory(time_zone="Europe/Sofia")


@pytest.fixture
def category(user):
    return CategoryFactory(author=user)


@pytest.fixture
def run(auth_client, category):
    """Imports VEVENTs (a dry run must have given the same answer) and returns the answer."""

    def make(*components, status=200):
        text = calendar(*components)
        before = Event.objects.count()
        dry = auth_client.post(URL, {"ics": text, "dry_run": True})
        assert Event.objects.count() == before
        response = auth_client.post(URL, {"ics": text, "category": category.id})
        assert response.status_code == status, response.content
        assert dry.json() == response.json()
        return response.json()

    return make


def counts(answer):
    return answer["new"], answer["existing"], answer["skipped"]


def starts(client, start, end):
    """Starts of all occurrences the API lists in the range."""
    response = client.get(
        "/api/events/", {"expand": 1, "end_date__gte": start, "start_date__lte": end}
    )
    assert response.status_code == 200, response.content
    return [item["start_date"] for item in response.json()["results"]]


# Request


@pytest.mark.django_db
def test_requires_authentication(api_client):
    assert api_client.post(URL, {"ics": calendar(), "dry_run": True}).status_code == 401


def test_import(auth_client, category, user):
    text = calendar(
        vevent(
            "SUMMARY:Lunch\\, with",
            "  Ana",  # folded line
            "DTEND:20300305T140000Z",
            "LOCATION:Main St 1\\nSofia",
            "DESCRIPTION:First\\nSecond <b>line</b>",
        )
    )
    response = auth_client.post(URL, {"ics": text, "category": category.id})
    assert response.status_code == 200, response.content
    assert response.json() == {
        "events": [
            {
                "name": "Lunch, with Ana",
                "start_date": "2030-03-05T13:00:00Z",
                "end_date": "2030-03-05T14:00:00Z",
                "location": "Main St 1, Sofia",
                "recurrence": None,
                "status": "new",
            }
        ],
        "new": 1,
        "existing": 0,
        "skipped": 0,
    }
    event = Event.objects.get()
    assert event.author == user
    assert event.category == category
    assert event.ics_uid == "one@example.com"
    assert event.description == "First\nSecond <b>line</b>"
    assert event.reminders == []  # not the user's default
    assert event.version == 1
    assert Change.objects.filter(user=user, type="events", object_id=event.pk).count() == 1


def test_dry_run_changes_nothing(auth_client, user):
    data = {"ics": calendar(vevent()), "dry_run": True}
    response = auth_client.post(URL, data, headers={"Accept": "text/html, */*"})
    assert response.status_code == 200
    assert counts(response.json()) == (1, 0, 0)
    assert not Event.objects.exists()
    assert not Change.objects.filter(user=user, type="events").exists()


def test_category_is_required_and_must_be_own(auth_client, other_user):
    text = calendar(vevent())
    theirs = CategoryFactory(author=other_user)
    for data in ({}, {"category": None}, {"category": theirs.id}, {"category": 999999}):
        response = auth_client.post(URL, {"ics": text, **data})
        assert response.status_code == 400
        assert set(response.json()) == {"category"}
    response = auth_client.post(URL, {"ics": text, "category": theirs.id, "dry_run": True})
    assert response.status_code == 400
    assert not Event.objects.exists()


@pytest.mark.parametrize(
    "text",
    [
        "",
        "hello",
        "<html></html>",
        "BEGIN:VCALENDAR",
        "END:VCALENDAR",
        "BEGIN:VCARD\nEND:VCARD",
        "BEGIN:VCALENDAR\nBEGIN:VEVENT\nEND:VCALENDAR",
        "BEGIN:VCALENDAR\x00\nEND:VCALENDAR",
        None,
        5,
        ["BEGIN:VCALENDAR"],
    ],
)
def test_not_a_calendar(auth_client, text):
    response = auth_client.post(URL, {"ics": text, "dry_run": True})
    assert response.status_code == 400
    assert set(response.json()) == {"ics"}


def test_lone_surrogates_are_refused(auth_client):
    body = '{"ics": "BEGIN:VCALENDAR\\n\\ud800\\nEND:VCALENDAR", "dry_run": true}'
    response = auth_client.post(URL, body, content_type="application/json")
    assert response.status_code == 400
    assert set(response.json()) == {"ics"}


@pytest.mark.parametrize("body", ["", "{", "[]", "5", '"text"', "\xff"])
def test_malformed_body(auth_client, body):
    response = auth_client.post(URL, body.encode("latin-1"), content_type="application/json")
    assert response.status_code == 400
    assert response.json()


def test_errors_are_translated(auth_client):
    response = auth_client.post(
        URL, {"ics": "hello", "dry_run": True}, headers={"Accept-Language": "bg"}
    )
    assert response.json() == {"ics": ["Това не е валиден календарен файл (.ics)."]}
    response = auth_client.post(
        URL, {"ics": calendar(vevent()), "dry_run": True}, headers={"Accept-Language": "bg"}
    )
    assert response.json()["events"][0]["name"] == "Събитие без име"


def test_size_limit(auth_client):
    text = calendar(vevent("DESCRIPTION:"))
    # Cyrillic letters are two bytes each: the limit is in bytes.
    fitting = text.replace("DESCRIPTION:", "DESCRIPTION:" + "я" * (2**20 - len(text) // 2 - 1))
    assert auth_client.post(URL, {"ics": fitting, "dry_run": True}).status_code == 200
    # As JSON it may be larger than what other requests can send.
    lines = calendar() + "\r\n" * (2**20 - 100)
    assert auth_client.post(URL, {"ics": lines, "dry_run": True}).status_code == 200
    response = auth_client.post(URL, {"ics": fitting + "\n" * 5, "dry_run": True})
    assert response.status_code == 400
    assert response.json() == {"ics": ["The file is too large (at most 2 MB)."]}
    response = auth_client.post(URL, {"ics": "x" * 9 * 2**20, "dry_run": True})
    assert response.json() == {"ics": ["The file is too large (at most 2 MB)."]}


def test_event_limit_and_listed_rows(auth_client):
    events = [vevent(uid=f"{n}@example.com") for n in range(2001)]
    response = auth_client.post(URL, {"ics": calendar(*events), "dry_run": True})
    assert response.status_code == 400
    assert response.json() == {"ics": ["The file has more than 2000 events."]}
    response = auth_client.post(URL, {"ics": calendar(*events[1:]), "dry_run": True})
    assert response.json()["new"] == 2000
    assert len(response.json()["events"]) == 200


def test_slow_import_is_given_up(auth_client, category, monkeypatch):
    monkeypatch.setattr(importer, "MAX_SECONDS", -1)
    response = auth_client.post(URL, {"ics": calendar(vevent()), "category": category.id})
    assert response.status_code == 400
    assert set(response.json()) == {"ics"}
    assert not Event.objects.exists()


def test_import_is_atomic(auth_client, category, monkeypatch):
    save = Event.save

    def failing(self, *args, **kwargs):
        if self.name == "Second":
            raise importer.ImportTooSlow
        save(self, *args, **kwargs)

    monkeypatch.setattr(Event, "save", failing)
    text = calendar(vevent("SUMMARY:First", uid="1"), vevent("SUMMARY:Second", uid="2"))
    assert auth_client.post(URL, {"ics": text, "category": category.id}).status_code == 400
    assert not Event.objects.exists()


def test_throttled_per_user(auth_client, client_for, other_user, monkeypatch):
    rates = {**IcsImportThrottle.THROTTLE_RATES, "ics_import": "2/hour"}
    monkeypatch.setattr(IcsImportThrottle, "THROTTLE_RATES", rates)
    data = {"ics": calendar(), "dry_run": True}
    assert auth_client.post(URL, data).status_code == 200
    assert auth_client.post(URL, data).status_code == 200
    assert auth_client.post(URL, data).status_code == 429
    assert client_for(other_user).post(URL, data).status_code == 200


# Duplicates


def test_import_again_changes_nothing(run):
    first = vevent("SUMMARY:Old name")
    assert counts(run(first)) == (1, 0, 0)
    answer = run(vevent("SUMMARY:New name"), vevent("SUMMARY:Other", uid="two@example.com"))
    assert [(row["name"], row["status"]) for row in answer["events"]] == [
        ("New name", "existing"),
        ("Other", "new"),
    ]
    assert set(Event.objects.values_list("name", "version")) == {("Old name", 1), ("Other", 1)}


def test_events_of_other_users_dont_count(run, other_user):
    EventFactory(author=other_user, ics_uid="one@example.com")
    assert counts(run(vevent())) == (1, 0, 0)


def test_uid_twice_in_a_file(run):
    answer = run(
        vevent("SUMMARY:Newer", "SEQUENCE:2"),
        vevent("SUMMARY:Older", "SEQUENCE:1"),
    )
    assert counts(answer) == (1, 1, 0)
    assert Event.objects.get().name == "Newer"


def test_missing_and_long_uids(run):
    long = "x" * 300
    components = [
        vevent("SUMMARY:A", uid=None),
        vevent("SUMMARY:B", uid=None),
        vevent(uid=long + "1"),
        vevent(uid=long + "2"),
    ]
    assert counts(run(*components)) == (4, 0, 0)
    assert counts(run(*components)) == (0, 4, 0)


# Round trip with the feed


def test_round_trip(auth_client, client_for, user, settings):
    settings.PUBLIC_DOMAIN = "librete.example"
    category = CategoryFactory(author=user)
    common = {"author": user, "category": category}
    EventFactory(
        **common,
        name="Dentist",
        start_date=utc(2030, 3, 5, 13),
        end_date=utc(2030, 3, 5, 14),
        description="Bring; the, card\\\nand more",
        reminders=[60, 15],
    )
    EventFactory(
        **common,
        name="Holiday",
        start_date=utc(2030, 3, 2, 22),
        end_date=utc(2030, 3, 4, 21, 59),
        reminders=[],
    )
    birthday = EventFactory(
        **common,
        name="Birthday",
        start_date=utc(2030, 5, 9, 21),
        end_date=utc(2030, 5, 10, 20, 59),
        recurrence="FREQ=YEARLY;UNTIL=20340510T205959Z",
        exdates=["2031-05-09T21:00:00Z"],
        reminders=[1440],
    )
    standup = EventFactory(
        **common,
        name="Standup",
        start_date=utc(2030, 3, 4, 7),  # 09:00; summer time starts on 31 March
        end_date=utc(2030, 3, 4, 7, 30),
        recurrence="FREQ=WEEKLY;UNTIL=20300429T060000Z;BYDAY=MO",
        exdates=["2030-04-08T06:00:00Z"],
        reminders=[0],
    )
    EventFactory(
        **common,
        name="Party",
        recurrence_parent=birthday,
        original_start=utc(2032, 5, 9, 21),
        start_date=utc(2032, 5, 10, 15),
        end_date=utc(2032, 5, 10, 18),
        reminders=[],
    )
    EventFactory(
        **common,
        name="Standup (moved)",
        recurrence_parent=standup,
        original_start=utc(2030, 4, 15, 6),
        start_date=utc(2030, 4, 15, 8),
        end_date=utc(2030, 4, 15, 9),
        reminders=[5],
    )
    TaskFactory(author=user, category=category, name="Task", end_date=utc(2030, 1, 1, 8))
    text = build_feed(user, include_tasks=True).decode()

    # The user's own events are recognised.
    answer = auth_client.post(URL, {"ics": text, "category": category.id}).json()
    assert counts(answer) == (0, 5, 0)

    friend = UserFactory(time_zone="Europe/Sofia")
    client = client_for(friend)
    target = CategoryFactory(author=friend)
    without_tasks = build_feed(user).decode()
    for expected in ((4, 0, 0), (0, 4, 0)):
        answer = client.post(URL, {"ics": without_tasks, "category": target.id}).json()
        assert counts(answer) == expected

    fields = (
        "name",
        "start_date",
        "end_date",
        "location",
        "description",
        "recurrence",
        "exdates",
        "original_start",
        "recurrence_parent__name",
        "reminders",
    )

    def stored(owner):
        return list(Event.objects.filter(author=owner).order_by("name").values(*fields))

    assert stored(friend) == stored(user)
    copied = build_feed(friend).decode()
    assert "UID:librete-event-" in copied
    # And back again: the friend's file holds the original UIDs.
    assert counts(
        auth_client.post(URL, {"ics": copied, "category": category.id, "dry_run": True}).json()
    ) == (0, 4, 0)


# Dates


@pytest.mark.parametrize(
    ("lines", "start", "end"),
    [
        # All-day events: 00:00-23:59 in the user's zone, DTEND is exclusive.
        (
            ["DTSTART;VALUE=DATE:20300303", "DTEND;VALUE=DATE:20300305"],
            utc(2030, 3, 2, 22),
            utc(2030, 3, 4, 21, 59),
        ),
        (["DTSTART;VALUE=DATE:20300303"], utc(2030, 3, 2, 22), utc(2030, 3, 3, 21, 59)),
        (
            ["DTSTART;VALUE=DATE:20300303", "DTEND;VALUE=DATE:20300303"],
            utc(2030, 3, 2, 22),
            utc(2030, 3, 3, 21, 59),
        ),
        (
            ["DTSTART;VALUE=DATE:20300303", "DURATION:P1W"],
            utc(2030, 3, 2, 22),
            utc(2030, 3, 9, 21, 59),
        ),
        # The day summer time starts has 23 hours.
        (["DTSTART;VALUE=DATE:20300331"], utc(2030, 3, 30, 22), utc(2030, 3, 31, 20, 59)),
        # Floating times are the user's.
        (
            ["DTSTART:20300701T100000", "DTEND:20300701T113000"],
            utc(2030, 7, 1, 7),
            utc(2030, 7, 1, 8, 30),
        ),
        (
            ["DTSTART;TZID=America/New_York:20300701T100000", "DURATION:PT1H30M"],
            utc(2030, 7, 1, 14),
            utc(2030, 7, 1, 15, 30),
        ),
        (
            ['DTSTART;TZID="W. Europe Standard Time":20300101T100000'],
            utc(2030, 1, 1, 9),
            utc(2030, 1, 1, 9),
        ),
        (
            ["DTSTART;TZID=/example.org/20200101/Europe/Berlin:20300101T100000"],
            utc(2030, 1, 1, 9),
            utc(2030, 1, 1, 9),
        ),
        # Unknown zones are read as the user's.
        (["DTSTART;TZID=../../etc:20300101T100000"], utc(2030, 1, 1, 8), utc(2030, 1, 1, 8)),
        # A day of a duration is a calendar day, 24 hours are not.
        (["DTSTART:20300330T120000", "DURATION:P1D"], utc(2030, 3, 30, 10), utc(2030, 3, 31, 9)),
        (
            ["DTSTART:20300330T120000", "DURATION:PT24H"],
            utc(2030, 3, 30, 10),
            utc(2030, 3, 31, 10),
        ),
        # An end before the start is ignored.
        (
            ["DTSTART:20300101T100000Z", "DTEND:20300101T090000Z"],
            utc(2030, 1, 1, 10),
            utc(2030, 1, 1, 10),
        ),
        (
            ["DTSTART:20300101T100000Z", "DTEND:garbage"],
            utc(2030, 1, 1, 10),
            utc(2030, 1, 1, 10),
        ),
    ],
)
def test_dates(run, lines, start, end):
    assert counts(run(vevent(*lines, start=None))) == (1, 0, 0)
    event = Event.objects.get()
    assert (event.start_date, event.end_date) == (start, end)


def test_custom_time_zone_of_the_file(run):
    zone = """BEGIN:VTIMEZONE
TZID:Customized Time Zone
BEGIN:STANDARD
DTSTART:16010101T040000
TZOFFSETFROM:+0300
TZOFFSETTO:+0200
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:16010101T030000
TZOFFSETFROM:+0200
TZOFFSETTO:+0300
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3
END:DAYLIGHT
END:VTIMEZONE
BEGIN:VTIMEZONE
TZID:Fixed
BEGIN:STANDARD
DTSTART:16010101T000000
TZOFFSETFROM:-0330
TZOFFSETTO:-0330
END:STANDARD
END:VTIMEZONE"""
    local = {
        "winter": "20300330T120000",
        "summer": "20300331T120000",
        "late": "20301027T023000",
        "after": "20301027T043000",
    }
    events = [
        vevent(uid=uid, start=f"DTSTART;TZID=Customized Time Zone:{value}")
        for uid, value in local.items()
    ]
    run(*events, vevent(uid="fixed", start="DTSTART;TZID=Fixed:20300101T120000"), zone)
    assert dict(Event.objects.values_list("ics_uid", "start_date")) == {
        "winter": utc(2030, 3, 30, 10),
        "summer": utc(2030, 3, 31, 9),
        "late": utc(2030, 10, 26, 23, 30),
        "after": utc(2030, 10, 27, 2, 30),
        "fixed": utc(2030, 1, 1, 15, 30),
    }


# Recurrence


def test_series_across_a_dst_change(run, auth_client):
    run(
        vevent(
            "DTEND;TZID=Europe/Sofia:20300320T190000",
            "RRULE:FREQ=WEEKLY;BYDAY=WE;UNTIL=20300417",
            "EXDATE;TZID=Europe/Sofia:20300403T180000,20300327T180000",
            start="DTSTART;TZID=Europe/Sofia:20300320T180000",
        )
    )
    event = Event.objects.get()
    assert event.exdates == ["2030-03-27T16:00:00Z", "2030-04-03T15:00:00Z"]
    assert event.recurrence == "FREQ=WEEKLY;BYDAY=WE;UNTIL=20300417T205959Z"
    assert starts(auth_client, "2030-03-01T00:00:00Z", "2030-06-01T00:00:00Z") == [
        "2030-03-20T16:00:00Z",
        "2030-04-10T15:00:00Z",
        "2030-04-17T15:00:00Z",
    ]


def test_all_day_series(run, auth_client):
    run(
        vevent(
            "RRULE:FREQ=DAILY;UNTIL=20300402",
            "EXDATE;VALUE=DATE:20300331",
            start="DTSTART;VALUE=DATE:20300330",
        )
    )
    assert starts(auth_client, "2030-03-01T00:00:00Z", "2030-06-01T00:00:00Z") == [
        "2030-03-29T22:00:00Z",
        "2030-03-31T21:00:00Z",
        "2030-04-01T21:00:00Z",
    ]


def test_series_of_another_zone_on_another_local_day(run, auth_client):
    # Monday 20:00 in New York is Tuesday 03:00 in Sofia (02:00 between the DST changes).
    zone = "TZID=America/New_York"
    run(
        vevent(
            "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO;UNTIL=20300402T000000Z",
            f"EXDATE;{zone}:20300304T200000",
            start=f"DTSTART;{zone}:20300217T200000",
        ),
        vevent(
            f"RECURRENCE-ID;{zone}:20300318T200000",
            "SUMMARY:Moved",
            start=f"DTSTART;{zone}:20300318T210000",
        ),
    )
    series = Event.objects.get(original_start=None)
    assert series.recurrence == (
        "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU;UNTIL=20300402T000000Z;WKST=TU"
    )
    override = Event.objects.get(name="Moved")
    assert override.original_start == utc(2030, 3, 19, 1)
    assert override.start_date == utc(2030, 3, 19, 1)
    assert series.exdates == ["2030-03-05T01:00:00Z"]


@pytest.mark.parametrize(
    "rule",
    [
        "FREQ=HOURLY",
        "FREQ=DAILY;BYHOUR=9,17",
        "FREQ=DAILY;INTERVAL=0",
        "FREQ=DAILY;COUNT=0",
        "FREQ=DAILY;COUNT=5;UNTIL=20310101T000000Z",
        "FREQ=DAILY;UNTIL=soon",
        "FREQ=DAILY;UNTIL=20200101T000000Z",
        "FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30",
        "FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30;UNTIL=20330101T000000Z",
        "FREQ=DAILY;BYSETPOS=5;COUNT=3",
        "FREQ=WEEKLY;BYDAY=,",
        "FREQ=WEEKLY;BYDAY=XX",
        "FREQ=WEEKLY;FREQ=DAILY",
        "FREQ=WEEKLY;" + "BYDAY=" + "MO," * 200 + "TU",
        "nonsense",
        "",
        "FREQ=DAILY\r\nRRULE:FREQ=WEEKLY",
        "FREQ=DAILY\r\nEXRULE:FREQ=WEEKLY",
        "FREQ=DAILY\r\nRDATE:20300601T120000Z",
    ],
)
def test_unsupported_rules_are_skipped(run, rule):
    answer = run(vevent(f"RRULE:{rule}"), vevent(uid="fine"))
    assert counts(answer) == (1, 0, 1)
    assert {row["status"]: row["recurrence"] for row in answer["events"]} == {
        "new": None,
        "skipped": None,
    }
    assert Event.objects.get().ics_uid == "fine"


def test_days_that_cannot_be_kept_are_skipped(run):
    # The first Monday in New York isn't always the day before the first Tuesday.
    start = "DTSTART;TZID=America/New_York:20300204T200000"
    assert counts(run(vevent("RRULE:FREQ=MONTHLY;BYDAY=1MO", start=start))) == (0, 0, 1)
    # A day that is the same in both zones is fine.
    start = "DTSTART;TZID=America/New_York:20300204T100000"
    assert counts(run(vevent("RRULE:FREQ=MONTHLY;BYDAY=1MO", start=start))) == (1, 0, 0)


def test_overrides_and_cancelled_occurrences(run, auth_client):
    answer = run(
        vevent(
            "RECURRENCE-ID;TZID=Europe/Sofia:20300402T100000",
            "SUMMARY:Moved",
            start="DTSTART:20300402T120000Z",
        ),
        vevent(
            "RRULE:FREQ=DAILY;COUNT=4",
            "SUMMARY:Series",
            "BEGIN:VALARM",
            "TRIGGER:-PT15M",
            "END:VALARM",
            start="DTSTART;TZID=Europe/Sofia:20300330T100000",
        ),
        vevent(
            "RECURRENCE-ID;TZID=Europe/Sofia:20300331T100000",
            "STATUS:CANCELLED",
            start="DTSTART:20300331T070000Z",
        ),
    )
    assert counts(answer) == (1, 0, 0)
    assert [row["name"] for row in answer["events"]] == ["Series"]
    series = Event.objects.get(name="Series")
    override = Event.objects.get(name="Moved")
    assert override.recurrence_parent == series
    assert override.original_start == utc(2030, 4, 2, 7)
    assert series.reminders == [15]
    assert starts(auth_client, "2030-03-01T00:00:00Z", "2030-06-01T00:00:00Z") == [
        "2030-03-30T08:00:00Z",
        "2030-04-01T07:00:00Z",
        "2030-04-02T12:00:00Z",
    ]


def test_reminders_of_a_series_leave_out_changed_occurrences(run):
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=10, minute=0, second=0)
    second = start + timedelta(days=1)
    run(
        vevent(
            "RRULE:FREQ=DAILY;COUNT=3",
            "BEGIN:VALARM",
            "TRIGGER:-PT5M",
            "END:VALARM",
            start=f"DTSTART:{start:%Y%m%dT%H%M%SZ}",
        ),
        vevent(
            f"RECURRENCE-ID:{second:%Y%m%dT%H%M%SZ}",
            start=f"DTSTART:{second:%Y%m%dT}120000Z",
        ),
    )
    rows = ScheduledReminder.objects.values_list("occurrence_start__day", flat=True)
    assert sorted(rows) == sorted([start.day, (start + timedelta(days=2)).day])


def test_changed_occurrence_without_its_series(run):
    moved = vevent("RECURRENCE-ID:20300305T100000Z", "SUMMARY:Invitation")
    assert counts(run(moved)) == (1, 0, 0)
    event = Event.objects.get()
    assert (event.recurrence_parent, event.original_start) == (None, None)
    assert counts(run(moved)) == (0, 1, 0)
    # With the series already imported it is a part of that.
    Event.objects.all().delete()
    run(vevent("RRULE:FREQ=DAILY"))
    assert counts(run(moved)) == (0, 1, 0)


def test_this_and_following_is_unsupported(run):
    answer = run(
        vevent("RRULE:FREQ=DAILY"),
        vevent("RECURRENCE-ID;RANGE=THISANDFUTURE:20300307T130000Z"),
    )
    assert counts(answer) == (0, 0, 1)


# Fields


@pytest.mark.parametrize(
    ("triggers", "expected"),
    [
        ([], []),
        (["TRIGGER:-PT15M", "TRIGGER:-PT15M", "TRIGGER:-P1D"], [1440, 15]),
        (["TRIGGER;RELATED=START:PT0S"], [0]),
        (["TRIGGER;RELATED=END:-PT90M"], [30]),  # the event lasts an hour
        (["TRIGGER;VALUE=DATE-TIME:20300305T120000Z"], [60]),
        # After the start, more than 4 weeks before, malformed.
        (["TRIGGER:PT5M", "TRIGGER:-P5W", "TRIGGER:-PT", "TRIGGER:x", "TRIGGER:"], [0]),
        ([f"TRIGGER:-PT{n}M" for n in range(1, 9)], [5, 4, 3, 2, 1]),
        (["ACTION:NONE\r\nTRIGGER:-PT5M"], []),
        (["TRIGGER:-P999999999W"], []),
    ],
)
def test_reminders(run, triggers, expected):
    alarms = [f"BEGIN:VALARM\r\n{trigger}\r\nEND:VALARM" for trigger in triggers]
    run(vevent("DTEND:20300305T140000Z", *alarms))
    assert Event.objects.get().reminders == expected


def test_long_and_missing_texts(run):
    run(
        vevent(f"SUMMARY:{'n' * 300}", f"LOCATION:{'l' * 300}", uid="long"),
        vevent("SUMMARY: ", uid="empty"),
    )
    long = Event.objects.get(ics_uid="long")
    assert (long.name, long.location) == ("n" * 254, "l" * 254)
    assert Event.objects.get(ics_uid="empty").name == "Untitled event"


def test_skipped_events_are_listed_last_without_start(run):
    answer = run(
        vevent("SUMMARY:No start", uid="1", start=None),
        vevent("SUMMARY:Bad start", uid="2", start="DTSTART:20301399T990000Z"),
        vevent("SUMMARY:Cancelled", "STATUS:CANCELLED", uid="3"),
        vevent("SUMMARY:Year 1", uid="4", start="DTSTART:00010101T000000"),
        vevent("SUMMARY:Year 9999", uid="5", start="DTSTART:99991231T235959"),
        vevent("SUMMARY:Endless", "DURATION:P999999999W", uid="6"),
        vevent("SUMMARY:Early", uid="7", start="DTSTART:20290101T000000Z"),
    )
    assert counts(answer) == (1, 0, 6)
    assert [row["name"] for row in answer["events"][:2]] == ["Early", "Cancelled"]
    assert answer["events"][-1]["start_date"] is None


def test_malformed_values_never_fail(run):
    """Random damage to a valid file: the answer is 200 or 400, never a server error."""
    text = calendar(
        vevent(
            "RRULE:FREQ=WEEKLY;BYDAY=TU;UNTIL=20310101T000000Z",
            "EXDATE;TZID=Europe/Berlin:20300312T140000",
            "DURATION:PT1H",
            "BEGIN:VALARM",
            "TRIGGER;RELATED=START:-PT15M",
            "END:VALARM",
            start="DTSTART;TZID=America/New_York:20300305T130000",
        ),
        vevent("RECURRENCE-ID;VALUE=DATE:20300319", "SEQUENCE:x"),
    )
    user = UserFactory(time_zone="Europe/Sofia")
    generator = random.Random(1)  # noqa: S311
    pieces = [*':;,=-+"\\\n 09ZT', "", "DATE", "99999999999", "TZID=", "\ud7ff"]
    for _ in range(600):
        damaged = text
        for _ in range(generator.randint(1, 4)):
            at = generator.randrange(len(damaged))
            size = generator.randint(0, 3)
            damaged = damaged[:at] + generator.choice(pieces) + damaged[at + size :]
        try:
            items = importer.plan_import(user, damaged, importer.Deadline())
        except InvalidFile:
            continue
        for item in items:
            if item.status == "new":
                assert item.event.end_date >= item.event.start_date


# Shared categories


def test_shared_events_of_the_feed_are_not_imported_again(user, auth_client, category):
    share = ShareFactory(user=user, role="viewer")
    event = EventFactory(author=share.category.author, category=share.category)
    imported = EventFactory(
        author=share.category.author, category=share.category, ics_uid="theirs@example.com"
    )
    text = build_feed(user).decode()
    assert event.name in text and imported.name in text
    response = auth_client.post(URL, {"ics": text, "category": category.id})
    assert counts(response.json()) == (0, 2, 0)


def test_events_are_only_imported_into_own_categories(user, auth_client):
    share = ShareFactory(user=user, role="editor")
    response = auth_client.post(URL, {"ics": calendar(vevent()), "category": share.category.id})
    assert response.status_code == 400
    assert "category" in response.json()
