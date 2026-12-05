#!/bin/sh
set -e

if [ "${RUN_MIGRATIONS:-1}" = "1" ]; then
    # Before migrate: data migrations write to the cache (django-parler). No-op unless
    # CACHE_URL is a dbcache:// URL whose table is missing.
    python manage.py createcachetable
    python manage.py migrate --noinput
fi

exec "$@"
