from django.conf import settings
from django.contrib import admin
from django.db import connection
from django.http import JsonResponse
from django.urls import include, path, re_path
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView
from rest_framework.routers import DefaultRouter

from .contrib.assistant.views import (
    AssistantSettingsView,
    FactViewSet,
    MessagesView,
    NudgeTokensView,
    NudgeView,
    PlacesView,
    ProposalViewSet,
    RunViewSet,
    TodaysReviewView,
)
from .contrib.categories.views import CategoryViewSet
from .contrib.events.views import EventViewSet
from .contrib.ics.import_views import EventImportView
from .contrib.ics.views import FeedSettingsView, FeedView
from .contrib.notes.views import NoteViewSet
from .contrib.reminders.views import ActionView, PushSubscriptionViewSet, VapidKeyView
from .contrib.search.views import SearchView
from .contrib.sharing.views import InvitationViewSet, ShareViewSet
from .contrib.stats.views import StatsView
from .contrib.sync.views import SyncView
from .contrib.tasks.views import TaskViewSet
from .contrib.users.views import AccountDeleteView, MeView

router = DefaultRouter()
router.register("categories", CategoryViewSet, basename="category")
router.register(r"categories/(?P<category_pk>\d+)/shares", ShareViewSet, basename="category-share")
router.register("invitations", InvitationViewSet, basename="invitation")
router.register("events", EventViewSet, basename="event")
router.register("notes", NoteViewSet, basename="note")
router.register("tasks", TaskViewSet, basename="task")
router.register("push/subscriptions", PushSubscriptionViewSet, basename="push-subscription")

router.register("assistant/runs", RunViewSet, basename="assistant-run")
router.register("assistant/proposals", ProposalViewSet, basename="assistant-proposal")
router.register("assistant/facts", FactViewSet, basename="assistant-fact")


def health(request):
    with connection.cursor() as cursor:
        cursor.execute("SELECT 1")
    return JsonResponse({"status": "ok"})


urlpatterns = [
    path("api/push/vapid-key/", VapidKeyView.as_view(), name="push-vapid-key"),
    # Before the router, whose events/<pk>/ would match it.
    path("api/events/import/", EventImportView.as_view(), name="event-import"),
    path("api/", include(router.urls)),
    path("api/users/me/", MeView.as_view(), name="user-me"),
    path("api/users/me/delete/", AccountDeleteView.as_view(), name="user-delete"),
    path("api/users/me/ics/", FeedSettingsView.as_view(), name="user-ics"),
    path("api/assistant/settings/", AssistantSettingsView.as_view(), name="assistant-settings"),
    path("api/assistant/places/", PlacesView.as_view(), name="assistant-places"),
    path("api/assistant/nudge/", NudgeView.as_view(), name="assistant-nudge"),
    path("api/assistant/nudge-tokens/", NudgeTokensView.as_view(), name="assistant-nudge-tokens"),
    path("api/assistant/review/", TodaysReviewView.as_view(), name="assistant-review"),
    path("api/assistant/messages/", MessagesView.as_view(), name="assistant-messages"),
    path("api/stats/", StatsView.as_view(), name="stats"),
    path("api/sync/", SyncView.as_view(), name="sync"),
    path("api/search/", SearchView.as_view(), name="search"),
    path("api/actions/<str:token>/", ActionView.as_view(), name="action"),
    path("api/health/", health, name="health"),
    path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema"), name="docs"),
    re_path(r"^ics/(?P<token>[A-Za-z0-9_-]{16,128})\.ics$", FeedView.as_view(), name="ics-feed"),
    path("_allauth/", include("allauth.headless.urls")),
    path(settings.ADMIN_URL, admin.site.urls),
]
