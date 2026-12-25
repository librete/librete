"""
Django settings for the Librete API.

All deployment-specific values come from environment variables (or a `.env` file in the
project root). See `.env.example` for the full list.
"""

import os
from pathlib import Path
from urllib.parse import urlsplit

import environ

BASE_DIR = Path(__file__).resolve().parent.parent

env = environ.Env()
environ.Env.read_env(BASE_DIR / ".env", overwrite=False)

DEBUG = env.bool("DEBUG", default=False)

SECRET_KEY = env(
    "SECRET_KEY",
    default="django-insecure-dev-only-key" if DEBUG else environ.Env.NOTSET,
)

ALLOWED_HOSTS = env.list("ALLOWED_HOSTS", default=[])
# The container health check calls the API on 127.0.0.1 (only reachable from inside the
# container; Caddy forwards requests with the public domain as Host).
ALLOWED_HOSTS += [host for host in ("localhost", "127.0.0.1") if host not in ALLOWED_HOSTS]

# URL of the web app (PWA). Used in emails sent to users.
FRONTEND_URL = env("FRONTEND_URL", default="http://localhost:8100").rstrip("/")
# Public base URL of the API (calendar feed and data export links). In production the API is
# served from the same origin as the web app.
PUBLIC_URL = env("PUBLIC_URL", default=FRONTEND_URL).rstrip("/")
# Domain part of the UIDs in calendar feeds (`librete-event-<id>@<domain>`). Calendar apps
# identify events by UID, so don't change it once feeds are in use.
PUBLIC_DOMAIN = env("PUBLIC_DOMAIN", default=urlsplit(PUBLIC_URL).hostname or "localhost")
# Path of the Django admin; a less guessable one keeps it out of automated login attempts.
ADMIN_URL = env("ADMIN_URL", default="admin/").strip("/") + "/"


# Application definition

INSTALLED_APPS = [
    # Django apps
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    # Third party apps
    "corsheaders",
    "rest_framework",
    "django_filters",
    "drf_spectacular",
    "parler",
    "allauth",
    "allauth.account",
    "allauth.headless",
    # Project apps
    "librete.contrib.users.apps.UsersConfig",
    "librete.contrib.categories.apps.CategoriesConfig",
    "librete.contrib.events.apps.EventsConfig",
    "librete.contrib.notes.apps.NotesConfig",
    "librete.contrib.tasks.apps.TasksConfig",
    "librete.contrib.sharing.apps.SharingConfig",
    "librete.contrib.reminders.apps.RemindersConfig",
    "librete.contrib.sync.apps.SyncConfig",
    "librete.contrib.search.apps.SearchConfig",
    "librete.contrib.assistant.apps.AssistantConfig",
]

if DEBUG:
    try:
        import django_extensions  # noqa: F401
    except ImportError:
        pass
    else:
        INSTALLED_APPS.append("django_extensions")

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.locale.LocaleMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "allauth.account.middleware.AccountMiddleware",
]

ROOT_URLCONF = "librete.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "librete" / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "librete.wsgi.application"


# Database

DATABASES = {
    "default": env.db("DATABASE_URL", default=f"sqlite:///{BASE_DIR / 'db.sqlite3'}"),
}
DATABASES["default"]["CONN_MAX_AGE"] = env.int("CONN_MAX_AGE", default=60)
if DATABASES["default"]["ENGINE"] == "django.db.backends.sqlite3":
    # SELECT ... FOR UPDATE (lock_owner) is a no-op on SQLite: two deferred transactions that
    # both upgrade to writes fail at once with "database is locked" under the threaded dev
    # server. IMMEDIATE takes the write lock up front, so the busy timeout applies.
    DATABASES["default"].setdefault("OPTIONS", {}).update(
        {"transaction_mode": "IMMEDIATE", "timeout": 20}
    )

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"


# Cache (used by throttling and allauth rate limits)

CACHES = {"default": env.cache("CACHE_URL", default="locmemcache://")}


# Authentication

AUTH_USER_MODEL = "users.User"

AUTHENTICATION_BACKENDS = [
    "django.contrib.auth.backends.ModelBackend",
    "allauth.account.auth_backends.AuthenticationBackend",
]

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

# django-allauth (headless, token-based "app" client used by the mobile app and the PWA)
ACCOUNT_USER_MODEL_USERNAME_FIELD = None
ACCOUNT_LOGIN_METHODS = {"email"}
ACCOUNT_SIGNUP_FIELDS = ["email*", "password1*"]
ACCOUNT_SIGNUP_FORM_CLASS = "librete.contrib.users.forms.SignupForm"
ACCOUNT_UNIQUE_EMAIL = True
ACCOUNT_EMAIL_VERIFICATION = env("ACCOUNT_EMAIL_VERIFICATION", default="mandatory")
ACCOUNT_EMAIL_VERIFICATION_BY_CODE_ENABLED = True
ACCOUNT_PASSWORD_RESET_BY_CODE_ENABLED = True
ACCOUNT_LOGIN_ON_EMAIL_CONFIRMATION = True
ACCOUNT_EMAIL_SUBJECT_PREFIX = "[Librete] "

HEADLESS_ONLY = True
HEADLESS_CLIENTS = ("app",)
HEADLESS_SERVE_SPECIFICATION = True
HEADLESS_FRONTEND_URLS = {
    "account_signup": f"{FRONTEND_URL}/sign-up",
    "account_reset_password": f"{FRONTEND_URL}/reset-password",
}


# Django REST framework

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ("librete.utils.authentication.SessionTokenAuthentication",),
    "DEFAULT_PERMISSION_CLASSES": ("rest_framework.permissions.IsAuthenticated",),
    "DEFAULT_PAGINATION_CLASS": "librete.utils.pagination.StandardPagination",
    "PAGE_SIZE": 25,
    "DEFAULT_FILTER_BACKENDS": (
        "django_filters.rest_framework.DjangoFilterBackend",
        "rest_framework.filters.SearchFilter",
        "rest_framework.filters.OrderingFilter",
    ),
    "DEFAULT_THROTTLE_CLASSES": (
        "rest_framework.throttling.AnonRateThrottle",
        "rest_framework.throttling.UserRateThrottle",
    ),
    "DEFAULT_THROTTLE_RATES": {
        "anon": env("THROTTLE_ANON", default="60/minute"),
        "user": env("THROTTLE_USER", default="600/minute"),
        # Per calendar feed token (calendar apps poll; responses are cached for 5 minutes).
        "ics_feed": env("THROTTLE_ICS_FEED", default="60/hour"),
        # Invitations to shared categories per user (each sends an email).
        "invitations": env("THROTTLE_INVITATIONS", default="30/day"),
        "ics_import": env("THROTTLE_ICS_IMPORT", default="30/hour"),
    },
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "TEST_REQUEST_DEFAULT_FORMAT": "json",
}

SPECTACULAR_SETTINGS = {
    "TITLE": "Librete API",
    "DESCRIPTION": (
        "Personal organizer API: categories, events, notes and tasks. "
        "Authentication endpoints are served by django-allauth under `/_allauth/app/v1/`; "
        "see `/_allauth/openapi.html`. Send the session token in the `X-Session-Token` header."
        "\n\nOffline sync: send a client-generated `client_id` (UUID) with every create; "
        "repeating a POST with the same `client_id` returns the existing item (200). Every "
        "item has a `version`; send it as `If-Match` with PUT, PATCH and DELETE to get 409 "
        "(with the `current` item) instead of overwriting a newer version. "
        "`GET /api/sync/?since=<cursor>` lists what changed since a cursor."
    ),
    "VERSION": "1.0.0",
    "SERVE_INCLUDE_SCHEMA": False,
    "COMPONENT_SPLIT_REQUEST": True,
    "ENUM_NAME_OVERRIDES": {
        "SyncTypeEnum": "librete.contrib.sync.models.Change.Type",
        "SyncOpEnum": "librete.contrib.sync.models.Change.Op",
        "TaskStatusEnum": "librete.contrib.tasks.models.Task.Status",
        "AssistantRunStatusEnum": "librete.contrib.assistant.models.Run.Status",
        "ShareRoleEnum": "librete.contrib.sharing.models.CategoryShare.Role",
        "MessageRoleEnum": "librete.contrib.assistant.models.Message.Role",
        "CategoryRoleEnum": "librete.contrib.categories.serializers.ROLES",
        "ProposalStatusEnum": "librete.contrib.assistant.models.Proposal.Status",
    },
}


# CORS: the PWA, `ionic serve` and Capacitor webviews call the API cross-origin.

CORS_ALLOWED_ORIGINS = env.list(
    "CORS_ALLOWED_ORIGINS",
    default=[
        "http://localhost:4200",
        "http://localhost:8100",
        "capacitor://localhost",
        "https://localhost",
    ],
)
CORS_ALLOW_HEADERS = (
    "accept",
    "accept-language",
    "authorization",
    "content-type",
    "x-session-token",
    "if-match",
)
CORS_EXPOSE_HEADERS = ("etag",)
CORS_URLS_REGEX = r"^/(api|_allauth)/.*$"

CSRF_TRUSTED_ORIGINS = env.list("CSRF_TRUSTED_ORIGINS", default=[])


# Email

EMAIL_CONFIG = env.email("EMAIL_URL", default="consolemail://")
globals().update(EMAIL_CONFIG)
DEFAULT_FROM_EMAIL = env("DEFAULT_FROM_EMAIL", default="Librete <noreply@localhost>")
SERVER_EMAIL = DEFAULT_FROM_EMAIL


# Web Push (VAPID) for event reminders in the PWA. Generate a key pair with
# `python manage.py generate_vapid_keys`. Push is disabled while the keys are empty.

VAPID_PUBLIC_KEY = env("VAPID_PUBLIC_KEY", default="")
VAPID_PRIVATE_KEY = env("VAPID_PRIVATE_KEY", default="")
VAPID_SUBJECT = env("VAPID_SUBJECT", default="mailto:admin@localhost")


# No banner in the worker's log and no daily version check at a third party.
os.environ.setdefault("PYDANTIC_AI_NO_BANNER", "1")
os.environ.setdefault("PYDANTIC_AI_NO_VERSION_CHECK", "1")

# Assistant: the AI services users can choose from, by name (see contrib/assistant). The
# feature is hidden while the list is empty.


def _assistant_backend(name):
    prefix = f"ASSISTANT_{name.upper()}"
    return {
        "model": env(f"{prefix}_MODEL"),
        "api_key": env(f"{prefix}_API_KEY", default=""),
        "base_url": env(f"{prefix}_BASE_URL", default=""),
        "hosted_by": env(f"{prefix}_HOSTED_BY", default=""),
        "label": env(f"{prefix}_LABEL", default=""),
        "access": env(f"{prefix}_ACCESS", default="selected"),
        "context": env.int(f"{prefix}_CONTEXT", default=16_000),
        "concurrency": env.int(f"{prefix}_CONCURRENCY", default=1),
        "timeout": env.int(f"{prefix}_TIMEOUT", default=300),
        "daily_runs": env.int(f"{prefix}_DAILY_RUNS", default=0),
    }


ASSISTANT_BACKENDS = {
    name: _assistant_backend(name) for name in env.list("ASSISTANT_BACKENDS", default=[])
}
# Requests per user in 24 hours, over all backends.
ASSISTANT_USER_DAILY_RUNS = env.int("ASSISTANT_USER_DAILY_RUNS", default=50)
# Forecasts from Open-Meteo for users who enter their town. Off by default: the free service is
# for non-commercial use only.
ASSISTANT_WEATHER = env.bool("ASSISTANT_WEATHER", default=False)
# Run requests inside the web request instead of the worker (development and tests only).
ASSISTANT_INLINE = env.bool("ASSISTANT_INLINE", default=False)


# Internationalization

LANGUAGE_CODE = "en"

LANGUAGES = [
    ("en", "English"),
    ("bg", "Български"),
]

PARLER_LANGUAGES = {
    None: (
        {"code": "en"},
        {"code": "bg"},
    ),
    "default": {
        "fallbacks": ["en"],
        "hide_untranslated": False,
    },
}

LOCALE_PATHS = [BASE_DIR / "locale"]

TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True


# Static files (Django admin assets, served by WhiteNoise)

STATIC_URL = "/static/"
STATIC_ROOT = env("STATIC_ROOT", default=str(BASE_DIR / "staticfiles"))
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage"},
}


# Security (production)

if not DEBUG:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_CONTENT_TYPE_NOSNIFF = True


# Logging

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "simple": {"format": "{asctime} {levelname} {name}: {message}", "style": "{"},
    },
    "handlers": {
        "console": {"class": "logging.StreamHandler", "formatter": "simple"},
    },
    "root": {"handlers": ["console"], "level": env("LOG_LEVEL", default="INFO")},
    "loggers": {
        "django.db.backends": {"level": "WARNING"},
    },
}
