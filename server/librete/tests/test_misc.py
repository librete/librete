from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from threading import Barrier, BrokenBarrierError

import pytest
from django.db import connections, transaction


@pytest.mark.django_db
def test_health(api_client):
    response = api_client.get("/api/health/")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


@pytest.mark.django_db
def test_health_check_from_inside_the_container(api_client, settings):
    # Production only allows the public domain plus the container-local names.
    assert "127.0.0.1" in settings.ALLOWED_HOSTS
    response = api_client.get("/api/health/", HTTP_HOST="127.0.0.1:8000")
    assert response.status_code == 200


@pytest.mark.django_db
def test_openapi_schema(api_client):
    response = api_client.get("/api/schema/?format=json")
    assert response.status_code == 200
    paths = response.json()["paths"]
    for path in (
        "/api/events/",
        "/api/tasks/{id}/",
        "/api/users/me/",
        "/api/users/me/ics/",
        "/api/stats/",
        "/api/sync/",
        "/api/search/",
        "/api/actions/{token}/",
        "/api/push/vapid-key/",
        "/api/push/subscriptions/",
        "/api/push/subscriptions/{id}/",
    ):
        assert path in paths


@pytest.mark.django_db
def test_cors_preflight_allows_app_origins(api_client):
    response = api_client.options(
        "/api/events/",
        HTTP_ORIGIN="capacitor://localhost",
        HTTP_ACCESS_CONTROL_REQUEST_METHOD="GET",
        HTTP_ACCESS_CONTROL_REQUEST_HEADERS="x-session-token",
    )
    assert response["access-control-allow-origin"] == "capacitor://localhost"
    assert "x-session-token" in response["access-control-allow-headers"]


@pytest.mark.django_db
def test_cors_rejects_unknown_origin(api_client):
    response = api_client.options(
        "/api/events/",
        HTTP_ORIGIN="https://evil.example",
        HTTP_ACCESS_CONTROL_REQUEST_METHOD="GET",
    )
    assert "access-control-allow-origin" not in response


@pytest.mark.django_db
def test_no_missing_migrations():
    from io import StringIO

    from django.core.management import call_command

    out = StringIO()
    call_command("makemigrations", "--check", "--dry-run", stdout=out)


@pytest.mark.django_db(transaction=True, serialized_rollback=True)
def test_database_cache_is_shared_between_processes(settings):
    # Production uses CACHE_URL=dbcache://django_cache so that every gunicorn worker sees
    # the same throttling and rate-limit counters; the entrypoint creates the table.
    from django.core.cache import caches
    from django.core.management import call_command

    settings.CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.db.DatabaseCache",
            "LOCATION": "django_cache",
        }
    }
    call_command("createcachetable")
    call_command("createcachetable")  # idempotent: runs on every container start

    one, other = caches.create_connection("default"), caches.create_connection("default")
    one.set("throttle_anon_127.0.0.1", [1, 2, 3])
    assert other.get("throttle_anon_127.0.0.1") == [1, 2, 3]


def test_openapi_schema_is_valid_and_complete(tmp_path):
    # The app's API client is generated from this schema: warnings mean missing types.
    from django.core.management import call_command

    target = tmp_path / "schema.yaml"
    call_command("spectacular", "--validate", "--fail-on-warn", "--file", str(target))
    schema = target.read_text()
    assert "X-Session-Token" in schema


@pytest.mark.django_db
def test_openapi_schema_types_ids_and_filters(api_client):
    schema = api_client.get("/api/schema/?format=json").json()
    parameters = {
        parameter["name"]: parameter["schema"]["type"]
        for parameter in schema["paths"]["/api/tasks/{id}/"]["get"]["parameters"]
    }
    assert parameters["id"] == "integer"
    listing = schema["paths"]["/api/tasks/"]["get"]["parameters"]
    assert {"category", "status", "end_date__gte"} <= {p["name"] for p in listing}


@pytest.fixture
def reload_urls():
    import importlib

    from django.urls import clear_url_caches

    import librete.urls

    def reload():
        clear_url_caches()
        importlib.reload(librete.urls)

    yield reload
    reload()


@pytest.mark.django_db
def test_admin_url_is_configurable(client, settings, reload_urls):
    settings.ADMIN_URL = "manage-x7/"
    reload_urls()
    assert client.get("/manage-x7/login/").status_code == 200
    assert client.get("/admin/login/").status_code == 404


def test_concurrent_sqlite_writes_wait_instead_of_failing(settings, tmp_path, django_db_blocker):
    # The threaded dev server (and the e2e tests) hit this: two transactions that read first
    # and then write must queue up on SQLite instead of failing with "database is locked".
    default = settings.DATABASES["default"]
    if default["ENGINE"] != "django.db.backends.sqlite3":
        pytest.skip("SQLite only")
    database = {**default, "NAME": str(tmp_path / "db.sqlite3")}
    aliases = ("first", "second")
    for alias in aliases:
        connections.settings[alias] = database
    both_read = Barrier(2, timeout=0.3)

    def increment(alias):
        try:
            with transaction.atomic(using=alias), connections[alias].cursor() as cursor:
                cursor.execute("SELECT value FROM counter")
                # Without IMMEDIATE both transactions read here and the second write fails;
                # with it, the second one is still waiting for the lock and the barrier
                # times out.
                with suppress(BrokenBarrierError):
                    both_read.wait()
                cursor.execute("UPDATE counter SET value = value + 1")
        finally:
            connections[alias].close()

    try:
        with django_db_blocker.unblock():
            with connections["first"].cursor() as cursor:
                cursor.execute("CREATE TABLE counter (value INTEGER)")
                cursor.execute("INSERT INTO counter VALUES (0)")
            connections["first"].close()
            with ThreadPoolExecutor(2) as pool:
                list(pool.map(increment, aliases))
            with connections["first"].cursor() as cursor:
                cursor.execute("SELECT value FROM counter")
                assert cursor.fetchone() == (2,)
            connections["first"].close()
    finally:
        for alias in aliases:
            del connections.settings[alias]
