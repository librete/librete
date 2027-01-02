# Librete

**Librete** is a personal organizer for events, tasks and notes, grouped into categories. It
runs as an Android app and as an installable web app (PWA), keeps working offline, and can be
hosted on your own server.

- [Features](#features)
- [Repository](#repository)
- [Quick start](#quick-start)
- [Tests](#tests)
- [Deployment](#deployment)

## Features

### Events and calendar
- Events with start and end, location, description, category and reminders
- Month, week, day and agenda views, optionally with your dated tasks
- Tap an empty slot to add an event; drag or resize a one-time event to reschedule it
- Repeating events: presets or a custom rule (every N days, weeks, months or years, on chosen
  weekdays, "the last Friday"), ending never, after a number of times or on a date
- Import events from Google Calendar, Outlook, Apple Calendar and other apps (.ics files), with a
  preview; importing a file again adds only what is new
- Subscribe to your events, and optionally your tasks, from Google Calendar, Outlook, Apple
  Calendar and other apps, with a secret address you can replace or turn off

### Tasks
- Priority, start and due dates, description and subtasks
- Add many at once: on a category's or a task's page, type a name, press Enter and type the next,
  or paste a list
- Press and hold a task (or drag its handle) to reorder it, to the right to make it a subtask of
  the one above, to the left to move it a level up
- Finishing a task finishes its subtasks. Hide the subtasks of one task or of all of them; each
  device remembers it
- Sort them in your own order, or by due date, grouped into overdue, today, next 7 days, later and
  no due date
- Repeating tasks: finishing one creates the next, counted from the due date or from the day
  you finished it
- The completion date is recorded and can be corrected

### Notes
- Markdown with a formatting toolbar and preview
- Checklists you can tick while reading the note, with progress

### Categories
- Names, descriptions and colours, which show in the lists and the calendar
- New accounts start with Personal, Work and Home
- Delete completed tasks automatically after a number of days, set per category
- Share a category by email or username, to view or to edit. Its events, notes and tasks come with
  it, reminders reach everyone, and each person can mute them or leave

### Quick add
Type one line and check the preview before adding it. It works offline, in English and
Bulgarian:

| You type | You get |
|----------|---------|
| `Dentist tomorrow 15:00 @Clinic #Personal` | An event with a place and a category |
| `Pay rent by Friday !high` | A task with a due date and a priority |
| `Team meeting every Monday 10:00` | A repeating event |
| `Send cards every year on December 15`, `Send cards 15.12 every year` | An event that repeats every year on that date |
| `Pay rent by the 5th of every month` | A task due on that day each month |
| `note: Gift ideas` | A note |

### Reminders
- Up to 5 per event or task, from the start or due time to a week before, with defaults for new
  items in the settings
- Android schedules them on the device, so they work offline; browsers get them by Web Push
- Notification buttons: snooze, and "Mark done" for tasks

### Offline use and sync
- View, add, edit and delete without a connection; changes are sent when the server is
  reachable again
- All tasks and categories are kept on the device, with events from 30 days ago to 90 days ahead
  and recent notes
- Edits made on several devices are merged, line by line in longer texts. Where both changed the
  same thing, you choose the version on the Sync page or keep both
- The Sync page also lists changes waiting to be sent and can discard them

### Search and home page
- Search across events, tasks, notes and categories. It tolerates typos on PostgreSQL and
  falls back to the items on the device when offline
- The home page shows upcoming events, open tasks, totals and a chart of the year's activity

### Assistant (optional)
An AI assistant that knows your tasks, events and notes. It is hidden until the server's
administrator configures an AI service, and needs a connection.

- Chat about your plans, or ask for suggestions related to a task
- It never changes your items itself: it suggests new or changed ones, which you accept, edit
  or dismiss
- A review of the day on the home page, and optionally one at a chosen hour that notifies you
  only if something needs attention
- Remembers facts you tell it (such as the car's mileage), which you can edit or delete
- Can consider the weather forecast for your town, if the server allows it
- Private by choice: off until you agree to who receives your data, and you can exclude
  categories
- Works with Gemini, Claude, OpenAI, Ollama and OpenAI-compatible servers such as vLLM, so it can
  run entirely on your own hardware

### Account and app
- Registration with email confirmation, and password reset, both by code
- Change your profile and password, or delete the account with all its data
- English and Bulgarian, in the app, emails and notifications
- Light and dark theme: follows the system, or choose one in the settings
- Installed PWA: icon shortcuts for quick add and for a new task, event or note
- Share a link or text from another app to save it as a note, task or event (Android app and
  installed PWA)

### Available in the API only
The server supports this, but the app has no screen for it yet:

- **Changing one occurrence** of a repeating event, or skipping it. In the app, edits and
  deletions apply to the whole series

### For developers and administrators
- REST API with OpenAPI documentation at `/api/docs/`
- Django admin
- Docker Compose deployment with PostgreSQL, automatic HTTPS and a backup script

## Repository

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

Verification codes for new accounts are printed in the server's terminal. See
[`server/README.md`](server/README.md) and [`client/README.md`](client/README.md) for Docker,
Android builds and more.

## Tests

```bash
cd server && uv run pytest
cd client && npm run test:ci
cd client && npm run e2e              # starts the server and the app, runs Playwright
```

## Deployment

[`server/deploy/README.md`](server/deploy/README.md) describes how to run Librete on a single
server, including Web Push keys, the assistant, updates and backups.

## License

[GPL-3.0](LICENSE)
