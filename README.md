# Librete

**Librete** is a personal organizer for events, notes and tasks grouped into categories,
with reminders, repeating events and tasks, offline sync, search and a calendar feed you can
subscribe to from other calendar apps. It runs as an Android app and an installable PWA.

| Directory | What it is |
|-----------|------------|
| [`server/`](server/) | Django 5.2 LTS project: REST API, data model and migrations, reminder worker, admin, calendar feed, Docker image and [production deployment](server/deploy/README.md) |
| [`client/`](client/) | Angular + Ionic app: Android (Capacitor) and PWA from one code base |
| [`contracts/`](contracts/) | Test data shared by both test suites |

## Quick start

Requires [uv](https://docs.astral.sh/uv/) and Node.js (see `client/.nvmrc`).

```bash
cd server
cp .env.example .env
uv sync
uv run python manage.py migrate
uv run python manage.py runserver     # http://localhost:8000

cd client                             # in a second terminal
npm install
npm start                             # http://localhost:4200
```

See [`server/README.md`](server/README.md) and [`client/README.md`](client/README.md) for
tests, Docker, Android builds and more.

## License

[GPL-3.0](LICENSE)
