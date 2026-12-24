from django.conf import settings
from django.utils.translation import gettext as _
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import (
    OpenApiParameter,
    OpenApiResponse,
    extend_schema,
    extend_schema_view,
    inline_serializer,
)
from rest_framework import mixins, serializers, status, viewsets
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import AssistantSettings, Fact, Message, Proposal, Run
from .nudges import create_token, current_nudge, find_token
from .serializers import (
    AssistantSettingsSerializer,
    CurrentNudgeSerializer,
    FactSerializer,
    MessageSerializer,
    PlaceSerializer,
    ProposalSerializer,
    RunDetailSerializer,
    RunInputSerializer,
    TodaysReviewSerializer,
)
from .services import RunRefused, fail_stale_runs, mark_seen, start_run, todays_review
from .weather import WeatherUnavailable, find_places

MESSAGES_SHOWN = 100
NUDGE_HEADER = "X-Nudge-Token"
NUDGE_PARAMETER = OpenApiParameter(
    NUDGE_HEADER, str, OpenApiParameter.HEADER, required=True, description="From `nudge-tokens/`."
)
REFUSED = inline_serializer(
    "AssistantRefused",
    {
        "detail": serializers.CharField(),
        "code": serializers.ChoiceField(
            choices=["disabled", "active", "user_limit", "backend_limit"]
        ),
    },
)


class AssistantSettingsView(APIView):
    """The user's assistant settings and the AI services they can choose from."""

    def _settings(self):
        return AssistantSettings.objects.get_or_create(user=self.request.user)[0]

    def _response(self, instance):
        return Response(AssistantSettingsSerializer(instance).data)

    @extend_schema(responses=AssistantSettingsSerializer)
    def get(self, request):
        response = self._response(self._settings())
        mark_seen(request.user)
        return response

    @extend_schema(request=AssistantSettingsSerializer, responses=AssistantSettingsSerializer)
    def patch(self, request):
        serializer = AssistantSettingsSerializer(
            self._settings(), data=request.data, partial=True, context={"request": request}
        )
        serializer.is_valid(raise_exception=True)
        return self._response(serializer.save())


class MessagesView(APIView):
    """The user's conversation: the latest messages, oldest first. DELETE clears it."""

    @extend_schema(responses=MessageSerializer(many=True))
    def get(self, request):
        messages = (
            Message.objects.filter(user=request.user)
            .select_related("run")
            .prefetch_related("run__proposals", "run__facts")
            .order_by("-created_at", "-pk")[:MESSAGES_SHOWN]
        )
        return Response(MessageSerializer(reversed(messages), many=True).data)

    @extend_schema(responses={204: None})
    def delete(self, request):
        # The runs stay without their content: they count towards the daily limits.
        Message.objects.filter(user=request.user).delete()
        Proposal.objects.filter(user=request.user, run__kind=Run.Kind.CHAT).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class TodaysReviewView(APIView):
    """The user's latest review of today, or null: the app then starts one."""

    @extend_schema(responses=TodaysReviewSerializer)
    def get(self, request):
        fail_stale_runs()
        mark_seen(request.user)
        return Response(TodaysReviewSerializer({"review": todays_review(request.user)}).data)


class PlacesView(APIView):
    """Towns by name, to choose `home` from (Open-Meteo, asked by this server)."""

    @extend_schema(
        parameters=[OpenApiParameter("q", str, required=True, description="At least 2 letters.")],
        responses={
            200: PlaceSerializer(many=True),
            503: OpenApiResponse(description="No answer."),
        },
    )
    def get(self, request):
        query = request.query_params.get("q", "").strip()[:100]
        if not settings.ASSISTANT_WEATHER or len(query) < 2:
            return Response([])
        try:
            places = find_places(query, request.user.language)
        except WeatherUnavailable:
            return Response(
                {"detail": _("The weather service can't be reached.")},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        return Response(PlaceSerializer(places, many=True).data)


class NudgeTokensView(APIView):
    """Creates a token with which one Android device can ask for nudges while it is closed."""

    @extend_schema(
        request=None,
        responses={201: inline_serializer("NudgeToken", {"token": serializers.CharField()})},
    )
    def post(self, request):
        return Response({"token": create_token(request.user)}, status=status.HTTP_201_CREATED)


class NudgeView(APIView):
    """The current nudge of the token's user (no login). DELETE revokes the token."""

    authentication_classes = []
    permission_classes = []

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        self.token = find_token(request.headers.get(NUDGE_HEADER, ""))
        if self.token is None:
            raise PermissionDenied

    @extend_schema(parameters=[NUDGE_PARAMETER], responses=CurrentNudgeSerializer)
    def get(self, request):
        return Response(CurrentNudgeSerializer({"nudge": current_nudge(self.token.user)}).data)

    @extend_schema(parameters=[NUDGE_PARAMETER], responses={204: None})
    def delete(self, request):
        self.token.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class OwnRowsMixin:
    """Limits a viewset to the requesting user's rows (these models aren't `OwnedModel`s)."""

    model = None

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):  # OpenAPI schema generation
            return self.model.objects.none()
        return self.model.objects.filter(user=self.request.user)


class RunViewSet(OwnRowsMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    """Requests to the assistant.

    POST queues one (202); poll it until `status` is `done` or `failed`. The answer to a
    `chat` is then in the messages, a `review` in `result`.
    """

    model = Run
    serializer_class = RunDetailSerializer

    @extend_schema(
        request=RunInputSerializer,
        responses={
            202: RunDetailSerializer,
            403: OpenApiResponse(REFUSED, description="Not turned on (`disabled`)."),
            409: OpenApiResponse(REFUSED, description="Still answering (`active`)."),
            429: OpenApiResponse(REFUSED, description="`user_limit` or `backend_limit`."),
        },
    )
    def create(self, request, *args, **kwargs):
        serializer = RunInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:
            run = start_run(request.user, data["kind"], data.get("text", ""))
        except RunRefused as refused:
            return Response(
                {"detail": refused.message, "code": refused.code}, status=refused.status
            )
        return Response(RunDetailSerializer(run).data, status=status.HTTP_202_ACCEPTED)


class ProposalViewSet(OwnRowsMixin, mixins.UpdateModelMixin, viewsets.GenericViewSet):
    """Suggested changes. The app applies one through the normal API, then sets its status."""

    model = Proposal
    serializer_class = ProposalSerializer
    http_method_names = ["patch", "head", "options"]


@extend_schema_view(
    destroy=extend_schema(
        parameters=[
            OpenApiParameter(
                "restore",
                OpenApiTypes.BOOL,
                description="`1`: bring back the fact this one replaced (undo). Otherwise the "
                "earlier versions are deleted too.",
            )
        ]
    )
)
class FactViewSet(OwnRowsMixin, viewsets.ModelViewSet):
    """What the assistant remembers for the user (without versions replaced since)."""

    model = Fact
    serializer_class = FactSerializer

    def get_queryset(self):
        return super().get_queryset().filter(replaced_by=None)

    def perform_create(self, serializer):
        serializer.save(user=self.request.user)

    def perform_destroy(self, instance):
        if self.request.query_params.get("restore", "").lower() not in ("1", "true"):
            earlier = list(instance.replaces.all())
            while earlier:
                fact = earlier.pop()
                earlier += fact.replaces.all()
                fact.delete()
        instance.delete()
