# AGENTS.md — server

Django project for Librete: REST API, data model and migrations, reminder worker, admin,
calendar feed and deployment. The client (`../client`) is an Android app + PWA. The
reminders, recurrence and offline sync contracts are in the root `AGENTS.md`.

## Stack
- Python 3.13 (`.python-version`), **uv** (`pyproject.toml`, `uv.lock`)
- Django **5.2 LTS**, Django REST framework, django-filter, drf-spectacular (OpenAPI),
  python-dateutil (RRULE expansion), Pydantic AI (assistant)
- **django-allauth headless** ("app" client) for authentication; django-parler for the
  translated default categories
- PostgreSQL in Docker/production, SQLite by default locally; WhiteNoise, gunicorn, Caddy
- Tests: pytest + pytest-django + factory_boy. Lint/format: ruff

## Commands
```bash
uv sync                                   # install
uv run python manage.py runserver         # needs DEBUG=1 (see .env.example) or SECRET_KEY
uv run pytest                             # tests (librete/settings_test.py)
uv run pytest --cov=librete
uv run ruff check . && uv run ruff format --check .
uv run python manage.py makemigrations    # with DEBUG=1
uv run python manage.py makemessages -l bg --ignore=.venv --ignore=staticfiles --ignore=deploy
uv run python manage.py compilemessages -l bg --ignore=.venv   # commit the .mo file too
uv run python manage.py generate_vapid_keys         # Web Push key pair (with DEBUG=1)
uv run python manage.py send_reminders [--loop] [--heartbeat FILE]  # due reminders + top-up
uv run python manage.py run_assistant [--loop] [--heartbeat FILE]   # queued AI requests
uv run python manage.py assistant_eval --backend NAME  # real requests: slow or costs money
docker compose up --build                 # API + reminder worker + Postgres on :8000
```
`uv` may live in `~/.local/bin`. Run the suite against Postgres with
`DATABASE_URL=postgres://librete:librete@localhost:5432/librete uv run pytest` (start
`docker compose up db` first). Search ranking tests only run there (skipped on SQLite).

## Layout
```
librete/
  settings.py          all config from env vars (django-environ); .env.example lists them
  settings_test.py     test overrides (MD5 hasher, locmem email)
  urls.py              router + /api/users/me/, /api/stats/, /api/sync/, /api/search/,
                       /api/users/me/ics/, /api/events/import/, /api/actions/<token>/, /api/push/vapid-key/,
                       /api/health/, /api/schema/, /api/docs/, /ics/<token>.ics,
                       /_allauth/ (allauth headless), admin at ADMIN_URL (default /admin/)
  templates/account/email/   branded allauth email templates
  utils/               TimestampModel, OwnedModel (author FK, client_id, version,
                       lock_owner), OwnedModelViewSet (idempotent create, If-Match/409,
                       ETag), OwnedModelSerializer, EditablePrimaryKeyRelatedField,
                       DateRangeValidationMixin, SessionTokenAuthentication (+ its
                       drf-spectacular extension),
                       StandardPagination, recurrence.py (RRULE validation/expansion,
                       shared by events and tasks)
  contrib/
    users/             custom User (email login, optional `username` for sharing, `language`, `time_zone`,
                       `default_reminders`, `default_task_reminders`), MeView (a time zone
                       change refreshes series reminders), AccountDeleteView, SignupForm
    categories/        Category, DefaultCategory (parler), services.create_default_categories,
                       signals (allauth user_signed_up), seed data migration 0003
    events/ notes/ tasks/   models, serializers, viewsets (+ tests/test_api.py each);
                       events/recurrence.py (occurrence expansion, exdates),
                       tests read ../contracts/rrule_vectors.json (shared with the client),
                       tasks/services.py (next instance of a repeating task,
                       subtasks finished / reopened with their parent)
    stats/             StatsView (totals + monthly counts, ?year=&tz=)
    reminders/         event + task reminders: validators + RemindersField (shared by
                       Event, Task and User), ScheduledReminder + services (sync_event_ /
                       sync_task_reminders via signals, series window, top-up),
                       PushSubscription + views (Web Push, ActionView), sender.py (payload +
                       delivery), actions.py (signed action tokens), UsedActionToken,
                       WorkerRun, commands generate_vapid_keys / send_reminders
    sync/              offline sync: Change (per-user change log), signals that record
                       it, resources.py (type → model/serializer/queryset), SyncView
    assistant/         AI assistant: backends.py (services from ASSISTANT_* and who may use
                       them), services.py (start_run, limits, stale runs), context.py
                       (Snapshot + prompt), agent.py (Pydantic AI: instructions, tools, answer
                       structure), proposals.py (suggestion → checked API payload), runner.py
                       (claim, ask, save), weather.py (Open-Meteo), nudges.py (Web Push,
                       tokens for Android), evaluation.py (scenarios), commands run_assistant /
                       assistant_eval
    sharing/           CategoryShare, access.py (who sees and changes what), services.py (accept,
                       remove, moves between owners), views (shares, invitations), emails.py
    search/            SearchView (/api/search/); migration 0001 = pg_trgm + GIN trigram
                       indexes (PostgreSQL only, no-op elsewhere)
    ics/               calendar feed: feed.py (build_feed, iCalendar via `icalendar`),
                       views.py (FeedSettingsView, FeedView); no models or app config
                       (the token lives on User); import: import_views.py, reader.py,
                       importer.py
  tests/               factories, cross-cutting tests (ownership, pagination, i18n, misc)
conftest.py            fixtures: api_client, user, other_user, auth_client, client_for
locale/bg/             Bulgarian catalogue
deploy/                production compose (Postgres, API, workers, optional Ollama, Caddy), Caddyfile,
                       backup.sh, README
```

## Calendar feed (ICS)
- `/api/users/me/ics/`: GET `{"url": str | null, "include_tasks": bool}`; POST creates or
  rotates the secret `User.ics_token` (old URL dies at once); PATCH changes `include_tasks`
  only; DELETE revokes (204).
- `GET /ics/<token>.ics` (no login; 404 for unknown/revoked tokens or inactive users):
  `text/calendar` from `build_feed`. Times in the author's `time_zone` (TZID + VTIMEZONE,
  `Z` for UTC users); series with their RRULE as stored, EXDATEs, overrides as VEVENTs with
  RECURRENCE-ID; a VALARM per reminder; 00:00–23:59 local events as all-day; with
  `include_tasks`, dated tasks as VEVENTs. UID = `Event.ics_uid` or
  `librete-event-<id>@<PUBLIC_DOMAIN>` (`librete-task-<id>@…`) — keep `PUBLIC_DOMAIN`
  stable. Cached 5 min per user (ETag = body hash, `If-None-Match` → 304); throttled per
  token (`THROTTLE_ICS_FEED`). `Event.ics_uid` is set by the import.

## Calendar import (ICS)
`POST /api/events/import/` (contract in the root `AGENTS.md`): `ics/import_views.py`,
`reader.py` (the needed parts of the file; not `Calendar.from_ical`, which caches a file's
VTIMEZONEs for the whole process), `importer.py` (`plan_import` decides, `mark_existing`
compares UIDs, `save_items` stores through `Event.save()`).
- The file is untrusted: 2 MiB, 2000 VEVENTs, `THROTTLE_ICS_IMPORT` per user, and given up
  after `MAX_SECONDS` (below gunicorn's 30 s timeout). Check rules with `_never_occurs` before
  expanding them: dateutil searches an impossible one until the year 9999.
- A series is stored in the user's zone: BYDAY moves when the local day differs, EXDATE,
  RECURRENCE-ID and UNTIL are mapped to Librete's occurrences; skipped if the days can't be kept.
- What can't be represented (RDATE, EXRULE, THISANDFUTURE, …) is skipped, never approximated.

## Search
`GET /api/search/?q=&types=&category=&limit=` → `{"query", "results": [{"type", "id",
"score", "item"}], "counts": {<requested type>: n}}`. `q` ≥ 2 chars after trimming; `limit`
per type (default 10, capped at 50); `category` limits events/notes/tasks. PostgreSQL: score =
greatest `similarity`/`word_similarity` over the fields (events name/location/description,
notes name/text, tasks name/description, categories name/description); match when ≥ 0.3 or
icontains (score ≥ 0.5). SQLite: icontains only (ASCII-only case folding), score 1.0. Sorted
by score, then `updated_at`, descending. `item` is exactly the detail payload.

## Assistant
- Backends come only from the environment (`deploy/assistant.env.example`), never from users:
  the server sends requests to these URLs. Nothing switches a user to another backend.
- Order of trust: `usable_backend` (enabled, access, consent for the operator) is checked when a
  run starts and again before anything is sent. `load_snapshot` drops excluded categories
  first; whatever the model sees or proposes goes through the `Snapshot`.
- **Tools must not use the ORM**: Pydantic AI runs them in other threads, i.e. on other
  database connections. They read the `Snapshot`.
- The model never writes. Its suggestions are checked with the normal serializers, sent back
  once when invalid, then dropped, and stored as `Proposal`s the app applies.
- Never log prompts, answers or exception messages of a run (they quote both), and don't
  register messages, proposals, facts or results in the admin.
- `agent.py` and `runner.py` import the AI libraries, which takes seconds; the web process must
  not import them at start (only `ASSISTANT_INLINE` does, lazily).
- No transaction or row lock is held while a model answers. A run is saved only while it is
  still `running` with the same `started_at` (it may have been given up or requeued).
- `run_assistant` also queues the reviews due at users' `review_hour` (`schedule_reviews`).
- Weather: only the rounded position goes to Open-Meteo; never log it (request errors quote the
  URL). `ASSISTANT_WEATHER` is off by default because the free service is non-commercial.
- Tests use the `model` fixture (`FakeModel` steps); real requests are blocked. `test_http.py`
  runs the real client against a local server. After changing instructions, tools or the
  answer structure run `assistant_eval` against every backend in use.

## Conventions and rules
- **Every user-owned model extends `OwnedModel`**; viewsets extend `OwnedModelViewSet`
  (queryset filtered with `sharing.access.visible`, writes checked with `can_edit`, author = the
  category's owner). Never filter owned models by `author=request.user` unless shared items must
  stay out (the assistant). Related fields to other
  owned objects must use `EditablePrimaryKeyRelatedField` — never a plain queryset (that was
  an IDOR in the legacy code). `tests/test_ownership.py` covers every resource; add new
  resources to it.
- **Every write to an owned model must record a `Change`** — go through `save()` /
  `delete()` (signals do it). Never use queryset `.update()`, `bulk_create()` or
  `bulk_update()` on categories, events, notes or tasks; if you must, record the changes
  with `sync.services.record_change` after `lock_owner`, in the same transaction. New
  synced resources: extend `OwnedModel` + `OwnedModelSerializer` (list `client_id` and
  `version` in `fields`), add them to `Change.Type` and `sync/resources.py`.
- Reverse accessors: `user.categories`, `user.events`, `user.notes`, `user.tasks`
  (`related_name="%(app_label)s"`).
- Serializers use integer IDs, explicit `fields` tuples (no `__all__`).
- Auth: clients send `X-Session-Token`. Missing/invalid token → **401** (custom
  `SessionTokenAuthentication`). allauth endpoints live under `/_allauth/app/v1/`; email
  verification is mandatory and both verification and password reset use **codes**
  (`ABCD-EFGH`), not links. allauth returns 401 with `meta.session_token` for pending flows.
- allauth hides whether an email exists (signup with a known email returns the same pending
  response and emails the owner).
- User-facing strings: wrap in `gettext_lazy`, add the Bulgarian translation, compile.
  Responses and emails follow `Accept-Language`.
- Tests: pytest functions with fixtures from `conftest.py` and factories from
  `librete/tests/factories.py`; assert behaviour (status codes, JSON) and isolation between
  users. Keep the suite fast (a few seconds). Tests with `transaction=True` must also set
  `serialized_rollback=True`, or later tests lose the seed data / content types.
  `tests/test_misc.py` runs `spectacular --validate --fail-on-warn`: annotate new views
  so the OpenAPI schema stays warning-free (the app generates its client from it).
- Settings changes need an env var with a safe default, an entry in `.env.example` and,
  if production-relevant, in `deploy/compose.yaml`.
- No live data existed when the API was rebuilt (2026-11); from now on add migrations
  normally — don't edit applied ones.

## Gotchas
- `django-environ` URLs: absolute paths need four slashes (`sqlite:////abs/db.sqlite3`,
  `filemail:////abs/dir`); three slashes are relative.
- WhiteNoise warns if `staticfiles/` is missing; it is kept with a `.gitkeep`.
- DRF throttling, allauth rate limits, django-parler and the ICS feed use the cache
  (`CACHE_URL`; locmem by default, i.e. per process). Docker uses
  `dbcache://django_cache`, created by the entrypoint *before* `migrate` (the category
  seed migration already writes to the cache). Tests clear it (autouse fixture).
- `docker compose` may be missing locally; run Postgres for tests with `docker run --rm -d
  -e POSTGRES_DB=librete -e POSTGRES_USER=librete -e POSTGRES_PASSWORD=librete -p
  5432:5432 postgres:17`.
