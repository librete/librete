# Deploying Librete on a single server

This stack runs PostgreSQL, the API (gunicorn), a reminder `worker` (sends event reminders
to the PWA via Web Push every 60 s), an `assistant` worker (idle until an AI service is
configured) and [Caddy](https://caddyserver.com/), which serves the
PWA and proxies `/api/`, `/_allauth/`, the admin (`/admin/`, or `ADMIN_URL`), `/static/` and `/ics/` (calendar feeds) to
the API on the same domain, with automatic HTTPS.

Tested target: Ubuntu Server 26.04 with Docker Engine and the Compose plugin.

## 1. Server preparation

```bash
sudo apt install docker.io docker-compose-v2   # or Docker's own apt repository
sudo usermod -aG docker $USER                  # log out and back in
sudo ufw allow 80,443/tcp && sudo ufw allow 443/udp
```

Point the domain's DNS `A`/`AAAA` records at the server before the first start, so Caddy can
get a certificate.

## 2. Configure

```bash
git clone https://github.com/librete/librete.git
cd librete/server/deploy
cp .env.example .env    # set DOMAIN, SECRET_KEY, POSTGRES_PASSWORD, EMAIL_URL
```

Generate the VAPID key pair for Web Push reminders once and paste the two lines it prints
into `.env` (also set `VAPID_SUBJECT=mailto:<your address>`; push services use it to contact
you):

```bash
docker compose run --rm --no-deps -e RUN_MIGRATIONS=0 api python manage.py generate_vapid_keys
```

Keep the keys: replacing them invalidates every browser's push subscription (users have to
enable reminders again). Without keys the API and app work, but the PWA gets no reminders
(the Android app schedules its reminders locally either way).

## 3. Build the PWA into `deploy/web`

From `client/` (Node.js, see `client/.nvmrc`):

```bash
npm ci && npm run build
rsync -a --delete www/ ../server/deploy/web/
```

## 4. Start

```bash
docker compose up -d --build
docker compose exec api python manage.py createsuperuser
```

Migrations run automatically when the API container starts (it also creates the
`django_cache` table: throttling and login rate limits are kept in PostgreSQL so that all
gunicorn workers share them; set `CACHE_URL` to use Redis instead). Check the reminder worker with
`docker compose logs -f worker`.

Check the deployment from your workstation (in `client/`):

```bash
E2E_BASE_URL=https://librete.eu npm run e2e
```

## AI assistant (optional)

The assistant is hidden until at least one AI service is configured:

```bash
cp assistant.env.example assistant.env    # then edit
docker compose up -d
docker compose exec assistant python manage.py assistant_eval --backend qwen
```

`assistant_eval` asks the model about invented data in English and Bulgarian and prints the
answers. Open a service to everybody (`ACCESS=all`) only when you are happy with them; until
then, give single users access in the admin (Assistant access).

Users agree to share their data with the *operator* of a service before anything is sent. If
you move a service to another company's server, change `HOSTED_BY`: users are asked again.

**Gemini:** Google's terms require its paid tier for apps offered to people in the EEA,
Switzerland and the UK, and content sent on the free tier may be used and read by Google. Use
a free key only for your own account (`ACCESS=selected`).

**Qwen or another open model on this server** needs an NVIDIA GPU with the
[container toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/):

```bash
docker compose --profile ollama up -d
docker compose exec ollama ollama pull qwen3.5:9b
```

Keep `OLLAMA_CONTEXT_LENGTH` (in `.env`, default 16384) at least as large as the service's
`CONTEXT`, or Ollama silently drops part of the prompt.

**On another machine:** set `BASE_URL` to it. Ollama has no login, so connect the two through
WireGuard or Tailscale, or a proxy that uses HTTPS and checks a token (`API_KEY`), and set
`OLLAMA_CONTEXT_LENGTH` and `OLLAMA_NO_CLOUD=1` there. For many users at once vLLM is faster;
use it as `compatible:<model>` and start it with tool calling on (`--enable-auto-tool-choice`
and the `--tool-call-parser` for the model).

**Weather and notifications:** with `ASSISTANT_WEATHER=1` users can enter their town and the
assistant considers the forecast. It comes from [Open-Meteo](https://open-meteo.com/en/terms),
whose free service is for non-commercial use. Users can also choose an hour at which the
`assistant` worker reviews their day and notifies them if something needs attention: in
browsers through Web Push (needs the `VAPID_*` keys), in the Android app about every hour.

## Updating

```bash
git pull && docker compose up -d --build   # rebuild the PWA first if client/ changed
```

## Backups

`./backup.sh` writes a compressed `pg_dump` to `deploy/backups/`; schedule it with cron and
copy the folder off the server. Restore with:

```bash
gunzip -c backups/<file>.sql.gz | docker compose exec -T db psql -U librete librete
```
