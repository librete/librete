# AGENTS.md — Librete

Librete is a personal organizer: categories, events, notes and tasks, with reminders,
repeating items, offline sync, search and a calendar feed. This monorepo holds both parts:

```
server/      Django project: REST API, data model + migrations, reminder worker, admin,
             calendar feed, Docker image and production deployment (server/deploy/)
client/      Angular + Ionic app: Android (Capacitor) and installable PWA, from one code base
contracts/   test data both sides must agree on (rrule_vectors.json)
.woodpecker/ CI on ci.contuga.eu (server, client, e2e; path-filtered)
.github/     dependabot
```

Each part has its own `AGENTS.md` with its stack, commands, layout and conventions — read
the one for the part you change. This file holds what spans both.

## Commands
```bash
cd server && uv sync && uv run pytest && uv run ruff check . && uv run ruff format --check .
cd client && npm ci && npm run lint && npm run format:check && npm run check:i18n && npm run test:ci
cd client && npm run e2e     # full stack: starts ../server (fresh SQLite) + ng serve
```
`uv` may live in `~/.local/bin`; Node comes from nvm (`client/.nvmrc`).

## Working across both parts
- A change to an API the client uses lands in the same commit (or at least the same branch)
  as the client change and its e2e coverage.
- The contracts below are implemented on both sides (the server in Python, the client in
  TypeScript, for offline use): change both together and update this file.
- Run the suites of every part you touched; run e2e when the contract or a flow changes.
- Git: linear history (rebase, no merge commits). The one merge commit joining the
  former librete-api and librete-mobile histories is the exception.

## Contracts between server and client

### Reminders
- `Event.reminders` / `Task.reminders`: minutes before the event start / task due date
  (`end_date`, else `start_date`), each 0..40320, at most 5, deduplicated, stored/returned
  sorted descending (`"reminders": [60, 15]`). Omitted on create → the author's
  `default_reminders` (events, default `[15]`) / `default_task_reminders` (tasks, default
  `[]`); `[]` = none. Tasks without a date, or finished, get no scheduled reminders.
- `/api/users/me/`: `default_reminders`, `default_task_reminders` and `time_zone` (IANA
  name, default `"UTC"`; formats push text and is the zone recurrences expand in).
- `ScheduledReminder(event | task (exactly one), user (null = everyone with access),
  occurrence_start, minutes_before, remind_at, sent_at, one_off)` rows are derived on every
  save (rescheduled rows get `sent_at = null`); never edit them directly. A **series** gets rows for occurrences
  starting in [now − 1 h, now + 60 days] (`occurrence_start` set; exdates and overridden
  occurrences skipped); saving the series, saving/deleting one of its overrides and
  changing the user's time zone refresh them, and the worker tops the window up every
  12 h. `one_off` rows are snoozes from notification actions; the sync never touches them.
- Web Push for the PWA (the Android app schedules local notifications instead):
  `GET /api/push/vapid-key/` → `{"public_key": str | null}`;
  `POST /api/push/subscriptions/` with the browser `PushSubscription` JSON → 201/200
  `{"id", "endpoint", "created_at"}` (an endpoint registered by another user moves to the
  caller; HTTPS only); `DELETE /api/push/subscriptions/<id>/` → 204 (own only).
  `PushSubscription` has a `user` FK (not `OwnedModel`); its viewset filters by
  `request.user` itself.
- `send_reminders` (the `worker` service runs it with `--loop`, every 60 s) first runs the
  series top-up when the last one (a `WorkerRun` row) is ≥ 12 h old (it also deletes snoozes
  and used action tokens older than 8 days), then sends due rows to all of the author's
  subscriptions, and to those of everyone the category is shared with who hasn't muted it, each in
  their own language and time zone (viewers get no `done`). Snoozes go only to who snoozed.
  It skips rows more than 1 h late or whose event/occurrence started (task
  was due) more than 1 h ago (snoozes: only lateness counts) and marks them sent, deletes
  subscriptions answering 404/410, and does nothing without `VAPID_*` keys. Due rows are
  claimed (`sent_at` set, `SELECT … FOR UPDATE SKIP LOCKED`) in a short transaction and
  pushed after it commits — never make network calls while holding row locks. Delivery is
  at-most-once (no retry for failed pushes). With `--heartbeat FILE` it touches the file
  after every successful run; the compose health check fails when it is > 5 min old.
- Payload (Angular service worker format), localized with the user's `language` and
  `time_zone`: `{"notification": {title, body, icon, badge, tag, actions, data}}`.
  - Events: title = name, body "Starts at 18:00" / "Starts on 05/02/2030 at 18:00"
    (+ " · location"), `tag: "event-<id>-<occurrence start (event start for plain events)
    epoch s>-<minutes>"`, `actions: [{action: "snooze", title: "Snooze 10 min"}]`,
    `data: {eventId, occurrenceStart: ISO | null, onActionClick: {default:
    {operation: "navigateLastFocusedOrOpen", url: "/events/<id>" (+ "?occurrence=<ISO>")},
    snooze: {operation: "sendRequest", url: "/api/actions/<token>/"}}}`.
  - Tasks: title = name, body "Due at 18:00" / "Due on 05/02/2030 at 18:00" (+ " · category"),
    `tag: "task-<id>-<minutes>"`, actions done ("Mark done") + snooze ("Snooze 1 h"),
    `data: {taskId, onActionClick: {default → "/tasks/<id>", done, snooze → sendRequest}}`.
  Tests mock `pywebpush.webpush` and pass `now`.
- `GET /api/actions/<token>/` (no login; `authentication_classes = []`): token =
  `django.core.signing.dumps({"op": "done"|"snooze", "type": "event"|"task", "id",
  "occurrence": ISO|null, "minutes", "user", "jti"}, salt="librete.actions")`, valid 7 days,
  single use (`UsedActionToken(jti)`). `done` (tasks only) finishes the task through
  `save()` (version, change log, next repeat instance); `snooze` adds a one-off reminder at
  now + `minutes` (events 10, tasks 60; `minutes_before = 0`). 204; malformed/tampered →
  400; expired, reused, or item gone → 410; nothing changes on errors.

### Recurrence
- `Event.recurrence` / `Task.repeat`: RRULE body without `RRULE:` (≤ 500 chars), stored
  upper-cased; FREQ DAILY/WEEKLY/MONTHLY/YEARLY; parts INTERVAL, COUNT, UNTIL
  (`YYYYMMDDTHHMMSSZ` only), WKST, BYDAY, BYMONTHDAY, BYMONTH, BYYEARDAY, BYWEEKNO, BYSETPOS
  (no BYHOUR/BYMINUTE/BYSECOND); not COUNT and UNTIL together; a rule without an end must
  produce an occurrence within 10 years. `null`/`""` = doesn't repeat.
- Expansion (`utils/recurrence.py`): dateutil with DTSTART = the start (task: due date)
  converted to the author's `time_zone` (for a shared category its owner's: the app takes it
  from `category.owner.time_zone`), microseconds dropped; wall-clock time kept across
  DST; a nonexistent local time uses the offset before the change, an ambiguous one is the
  first; DTSTART is only an occurrence if it matches the rule. Occurrences last
  `end_date - start_date`. The vectors in `contracts/rrule_vectors.json` (read by both test
  suites) pin this down; their `expected_starts` are the occurrences overlapping
  [range_start, range_end] (start ≤ range_end and end ≥ range_start).
- `Event.exdates`: original starts skipped, stored as sorted unique
  `YYYY-MM-DDTHH:MM:SSZ`. Overrides: `recurrence_parent` (own series only, CASCADE) +
  `original_start` (both or neither; DB check constraint), never with `recurrence`.
- `GET /api/events/?expand=1&end_date__gte=<start>&start_date__lte=<end>` (both required,
  ≤ 400 days, else 400): stored non-recurring events and overrides filtered as usual
  (overrides with `occurrence_start = original_start`), plus every overlapping occurrence of
  each series as the series' data with the occurrence's dates, `id` = series id,
  `occurrence_start` and `is_occurrence: true`; overridden/exdate occurrences left out.
  `category`/`search` apply to series; `start_date__gte`/`end_date__lte` to occurrences;
  `ordering` is ignored (sorted by `start_date`, then id), paginated as usual. Everywhere
  else events have `occurrence_start: null, is_occurrence: false`.
- `GET /api/events/?repeating=1` (or `true`): only stored series (`recurrence` set) and
  overrides (`recurrence_parent` set); the app keeps these and expands them itself.
- `Task.finished_at`: set to now when the status becomes `finished` without it, cleared when
  the task is active again, otherwise writable (the app sends the real time, which matters
  offline). Null on a finished task = not known (finished before the field existed, or
  cleared by the user). When both sides set it, the app's merge keeps the server's value.
- `Task.repeat_from`: `due` (default) or `completion`. With `completion`, `repeat` may only have
  FREQ, INTERVAL, COUNT, UNTIL and WKST (else 400 on `repeat`), and the next due date is the
  local day of `finished_at` at the due date's local time + one interval, with month ends
  clamped (31 August + 6 months = 28 February), not an RRULE expansion.
- Completing a repeating task (status → finished via PUT/PATCH, the done action, admin or
  code; `Task.save` detects the transition) creates the next instance in the same
  transaction: copy of name, category, parent, description, priority, repeat (COUNT − 1),
  repeat_from, reminders; `status=active`; dates shifted by (next occurrence strictly after
  the due date − due date); `client_id = uuid5(NAMESPACE_URL, "librete:task-repeat:" + (client_id
  as lower-case hyphenated UUID, or "id:<pk>") + ":" + next due "YYYY-MM-DDTHH:MM:SSZ")`
  (with `completion`, the finished task's own due date instead of the next one, so finishing
  it again on another day doesn't create a second instance).
  Nothing if that `client_id` exists for the author or the rule ended. Un-finishing
  doesn't delete it.

### Order and subtasks of tasks
- `Task.position` (float, finite): order among the tasks with the same parent, ascending. Default =
  the time of creation in seconds since 1970, so new tasks come last; the app sends it on create
  (at least the highest it knows + 1). Moving a task sends a number between its new neighbours',
  and new ones for the siblings after it only if there is none in between. Data stored on a device
  before the field existed: `created_at`. When both sides set it, the app's merge keeps its own.
- Finishing a task (API, done action, admin or code) finishes its active subtasks at every depth
  with the same `finished_at`; reopening it reopens those whose `finished_at` equals the one it had
  (finished earlier, or not known: they stay finished). Each is a normal save (version, change log),
  but a repeating subtask finished this way creates no next instance. Subtasks the user can't
  change are left alone. The app does the same to its copies and sends only the task itself,
  except for subtasks with queued changes, which it queues too.

### Deleting finished tasks
`Category.delete_finished_after` (days, 1..3650, or null = keep; only the owner changes it): the
`send_reminders` worker deletes, once an hour, the category's finished tasks whose `finished_at` is
longer ago. Tasks without `finished_at`, and tasks with a subtask (at any depth, in any category)
that stays, are kept. Devices get the deletions through the sync; the app deletes nothing itself.

### Calendar import
`POST /api/events/import/` `{"ics": "<file text>", "category": <own id | null>, "dry_run":
bool}` (`category` required unless `dry_run`) → 200 `{"events": [{"name", "start_date",
"end_date", "location", "recurrence", "status"}], "new", "existing", "skipped"}`; not
offline.
- `status`: `new`; `existing` (the user has or sees an event with that UID, or the UID is that
  of an event or task in their feed; left unchanged); `skipped` (no usable start, cancelled,
  unsupported recurrence). `start_date`/`end_date` are null when unreadable. At most 200 rows by
  start; the counts cover all. Overrides of a series in the file are neither listed nor counted.
- `dry_run` changes nothing and answers the same. Imports are atomic. 400 on `ics`: over 2 MiB
  (UTF-8) or 2000 VEVENTs, not a calendar, or too slow (25 s). 429 after 30 requests an hour.
- All-day events are stored 00:00–23:59 in the user's `time_zone`; without VALARMs no reminders.

### Assistant
Online only: nothing here is synced or kept for offline use, and the rows have a `user` FK
(not `OwnedModel`). The app talks only to this API; the server calls the AI services.
- `GET/PATCH /api/assistant/settings/`: `enabled`, `backend`, `consent_operator`,
  `consent_at` (read-only), `excluded_categories`, `daily_review`, and read-only `active` and
  `backends` (`[{name, label, operator}]`, what this user may choose; empty → the app hides the
  feature). `operator` is who receives the data (`self` = the server's own). Turning it on needs
  `consent_operator` = the chosen backend's `operator`; when a backend's operator changes, or
  the user picks one of another operator, `active` is false until they agree again.
- `POST /api/assistant/runs/` `{"kind": "chat", "text"}` (≤ 4000 chars) or `{"kind":
  "review"}` → 202 with the run; refused with `{"detail", "code"}`: 403 `disabled`, 409
  `active` (one run per user at a time), 429 `user_limit` / `backend_limit` (24 h).
  A chat with the same text as a failed one replaces that question ("Try again").
  `GET /api/assistant/runs/<id>/`: `status` queued → running → done | failed, `error`
  (`configuration`, `quota`, `timeout`, `unavailable`, `answer`), `result` (reviews:
  `{"summary", "items": [{"text", "when": "today" | "week" | "later", "type", "id"}]}`; type
  and id null when not about an item) and `proposals`.
- `GET /api/assistant/review/` → `{"review": <run as above> | null}`: the latest review since
  midnight in the user's `time_zone` (a failed one only if there is no other). With
  `daily_review` the app starts one when this is null, on the first open of the day.
- Settings `review_hour` (0–23 local, null = never): the `assistant` worker makes the day's
  review itself at that hour (up to 4 h late), unless there is one already or the user hasn't
  opened the app (`GET settings/` or `review/`) for 14 days. Only such a review can send a
  nudge, so at most one a day: by Web Push (`tag: "assistant"`, opens `/home`), and for Android
  through `GET /api/assistant/nudge/` → `{"nudge": {"id", "title", "body"} | null}` (last 24 h,
  null once the app was opened). That URL takes no login but `X-Nudge-Token`, from `POST
  /api/assistant/nudge-tokens/` → 201 `{"token"}`; the token can do nothing else, and `DELETE
  /api/assistant/nudge/` revokes it. Unknown token → 403.
- Settings `home` (`{"name", "latitude", "longitude"}` rounded to 0.1°, or null), chosen from
  `GET /api/assistant/places/?q=` (a list of these; 503 when the weather service is down). The
  AI gets the forecast, not the place. `weather` (read-only) is false when the server doesn't
  use a weather service; the app then hides `home`.
- `GET /api/assistant/messages/`: the last 100 messages, oldest first, each with its `run`,
  and for answers `proposals` and `facts`. `DELETE` clears the conversation (204).
- Proposals change nothing by themselves. `payload` is the body of the normal API request:
  POST for `create_task|event|note`, adding the proposal's `client_id`; PATCH on task
  `target_id` with `If-Match: target_version` for `update_task|complete_task`. The app applies
  it, then sends `PATCH /api/assistant/proposals/<id>/` `{"status": "accepted" | "dismissed"}`.
- `/api/assistant/facts/`: `{id, text, as_of, created_at}`, paginated. A newer fact hides the
  one it replaces; `DELETE …/<id>/` removes both, `?restore=1` brings the older one back (undo).
- Replies, reasons and review texts are plain text from a model: never render them as HTML.

### Sharing
Categories are shared; their events, notes and tasks follow. The author of an item is always the
owner of its category, whoever created it.
- Categories have read-only `role` (`owner` | `editor` | `viewer`), `owner` (`{"name",
  "time_zone"}`, null for the user's own), `shared` (others have access) and `muted` (no reminders
  for this user). Editors create, change and delete items; only the owner changes the category.
  Without the right → 403; without access → 404. The app treats a missing `role` as `owner`
  (data stored before sharing).
- `GET/POST /api/categories/<id>/shares/`: list (not paginated) of `{id, name, email, role,
  accepted, is_me, created_at}`; `email` is only filled for the owner. POST `{"recipient": <email
  or username>, "role"}` (owner; at most 20 per category, `THROTTLE_INVITATIONS`) → 201. An email
  never reveals whether it has an account, and matches only a verified address.
  `PATCH …/<share id>/`: `{"role"}` by the owner, `{"muted"}` by the member. `DELETE`: the owner
  removes someone, a member leaves.
- `GET /api/invitations/` (not paginated): `{id, category_name, invited_by: {name, email}, role,
  created_at}`; `POST …/<id>/accept/` and `/decline/` → 204, 404 when withdrawn. Nothing is
  visible before accepting.
- `/api/users/me/` `username`: optional, unique, lower-cased; `""` → null.
- Sync: joining sends upserts of the items and then of the category, leaving or being removed
  sends deletes in the same order.
- Moving an item to another owner's category moves its subtasks / overrides in the same category
  with it and detaches the others. In someone else's category a task's parent is in the same
  category.
- The assistant sees and changes only the user's own categories. The calendar feed, search and
  statistics include shared ones.

### Offline sync
Applies to categories, events, notes and tasks (everything on `OwnedModel`). New fields
(`Category.color` — `#rrggbb` or null, input any case; event recurrence fields; task
`reminders`/`repeat`) are ordinary fields in GET/list/sync payloads.
- **`client_id`** (UUID or null): sent by the app on create, writable on create only
  (ignored on PUT/PATCH). Unique per (author, resource) when set. A POST with a
  `client_id` the author already used for that resource → **200** with the existing item
  (payload ignored, no validation); otherwise **201**. A concurrent duplicate that hits the
  unique constraint is answered the same way. Other users' `client_id`s are irrelevant.
- **`version`** (read-only int): 1 on create, +1 on every save (API, admin, code —
  `OwnedModel.save`). Single-item responses (GET/POST/PUT/PATCH) carry `ETag: "<version>"`.
- A queued edit or delete refused with 403 is undone on the device and reported.
  An edit answered with 404 (deleted, or access lost) can be restored on the Sync page; if its
  category is gone too, in one of the user's own.
- **`If-Match`** on PUT, PATCH, DELETE: `3`, `"3"` or `W/"3"` (`*` = no check). Different from
  the current version → **409** `{"detail": "This item was changed elsewhere."
  (translated), "current": <item as GET returns it>}` and nothing changes. Absent → last
  write wins. Unparseable → **400** `{"detail": ...}`. CORS allows `If-Match` and exposes
  `ETag`.
- **`GET /api/sync/`**: without `since` → `{"cursor": <latest change id of the user or 0>,
  "has_more": false, "changes": []}` (the app calls it before its initial full load).
  With `since=<int ≥ 0>` (+ `limit`, default 500, capped at 1000; + `types=events,notes`):
  `{"cursor": <seq of the last returned change, or since>, "has_more": bool, "changes":
  [{"seq", "type", "id", "op": "upsert" | "delete", "data": <item exactly as
  GET /api/<type>/<id>/ returns it, incl. category counts> | null}]}`, ordered by `seq`.
  Each object appears at most once (its latest change); an upsert whose object vanished is
  reported as a delete. Negative/invalid `since`, `limit < 1` or unknown types → 400.
- `Change(user, type, object_id, op, created_at)`, `id` = seq: for everyone who can see the
  object, exactly one row per (user,
  type, object_id); every change deletes the old row and inserts a new one in the same
  transaction (post_save / post_delete signals in `contrib/sync/signals.py`; cascaded
  deletes get their own rows; deleting the user just drops the log). Migration
  `sync/0002_backfill` gave pre-existing items an upsert row.
- Every write to an owned model takes `lock_owner(author)` (the user rows of the owner and
  everyone who shares their categories, in id order, `SELECT … FOR UPDATE`) first, so their
  writes are serialized: `If-Match` checks can't race and change
  ids are committed in order (a cursor never skips a change committed late).
