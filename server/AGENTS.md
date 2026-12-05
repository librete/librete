# AGENTS.md — server

Django project for Librete: REST API, data model and migrations, reminder worker, admin,
calendar feed and deployment. The client (`../client`) is an Android app + PWA. The
reminders, recurrence and offline sync contracts are in the root `AGENTS.md`.

## Stack
- Python 3.13 (`.python-version`), **uv** (`pyproject.toml`, `uv.lock`)
- Django **5.2 LTS**, Django REST framework, django-filter, drf-spectacular (OpenAPI),
  python-dateutil (RRULE expansion)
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
                       /api/users/me/ics/, /api/actions/<token>/, /api/push/vapid-key/,
                       /api/health/, /api/schema/, /api/docs/, /ics/<token>.ics,
                       /_allauth/ (allauth headless), admin at ADMIN_URL (default /admin/)
  templates/account/email/   branded allauth email templates
  utils/               TimestampModel, OwnedModel (author FK, client_id, version,
                       lock_owner), OwnedModelViewSet (idempotent create, If-Match/409,
                       ETag), OwnedModelSerializer, OwnedPrimaryKeyRelatedField,
                       DateRangeValidationMixin, SessionTokenAuthentication (+ its
                       drf-spectacular extension),
                       StandardPagination, recurrence.py (RRULE validation/expansion,
                       shared by events and tasks)
  contrib/
    users/             custom User (email login, no username, `language`, `time_zone`,
                       `default_reminders`, `default_task_reminders`), MeView (a time zone
                       change refreshes series reminders), AccountDeleteView, SignupForm
    categories/        Category, DefaultCategory (parler), services.create_default_categories,
                       signals (allauth user_signed_up), seed data migration 0003
    events/ notes/ tasks/   models, serializers, viewsets (+ tests/test_api.py each);
                       events/recurrence.py (occurrence expansion, exdates),
                       tests read ../contracts/rrule_vectors.json (shared with the client),
                       tasks/services.py (next instance of a repeating task)
    stats/             StatsView (totals + monthly counts, ?year=&tz=)
    reminders/         event + task reminders: validators + RemindersField (shared by
                       Event, Task and User), ScheduledReminder + services (sync_event_ /
                       sync_task_reminders via signals, series window, top-up),
                       PushSubscription + views (Web Push, ActionView), sender.py (payload +
                       delivery), actions.py (signed action tokens), UsedActionToken,
                       WorkerRun, commands generate_vapid_keys / send_reminders
    sync/              offline sync: Change (per-user change log), signals that record
                       it, resources.py (type → model/serializer/queryset), SyncView
    search/            SearchView (/api/search/); migration 0001 = pg_trgm + GIN trigram
                       indexes (PostgreSQL only, no-op elsewhere)
    ics/               calendar feed: feed.py (build_feed, iCalendar via `icalendar`),
                       views.py (FeedSettingsView, FeedView); no models or app config
                       (the token lives on User)
  tests/               factories, cross-cutting tests (ownership, pagination, i18n, misc)
conftest.py            fixtures: api_client, user, other_user, auth_client, client_for
locale/bg/             Bulgarian catalogue
deploy/                production compose (Postgres, API, reminder worker, Caddy), Caddyfile,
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
  token (`THROTTLE_ICS_FEED`). `Event.ics_uid` and `THROTTLE_ICS_IMPORT` prepare the
  upcoming ICS import / data export (`PUBLIC_URL`).

## Search
`GET /api/search/?q=&types=&category=&limit=` → `{"query", "results": [{"type", "id",
"score", "item"}], "counts": {<requested type>: n}}`. `q` ≥ 2 chars after trimming; `limit`
per type (default 10, capped at 50); `category` limits events/notes/tasks. PostgreSQL: score =
greatest `similarity`/`word_similarity` over the fields (events name/location/description,
notes name/text, tasks name/description, categories name/description); match when ≥ 0.3 or
icontains (score ≥ 0.5). SQLite: icontains only (ASCII-only case folding), score 1.0. Sorted
by score, then `updated_at`, descending. `item` is exactly the detail payload.

## Conventions and rules
- **Every user-owned model extends `OwnedModel`**; viewsets extend `OwnedModelViewSet`
  (queryset filtered to `request.user`, author set on create). Related fields to other
  owned objects must use `OwnedPrimaryKeyRelatedField` — never a plain queryset (that was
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
