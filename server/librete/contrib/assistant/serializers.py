from django.conf import settings
from django.utils import timezone
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from librete.contrib.categories.models import Category
from librete.utils.recurrence import zone
from librete.utils.serializers import OwnedPrimaryKeyRelatedField

from .backends import available_backends
from .models import AssistantSettings, Fact, Message, Proposal, Run
from .services import usable_backend
from .weather import PRECISION

MESSAGE_MAX_LENGTH = 4000


class BackendSerializer(serializers.Serializer):
    name = serializers.CharField()
    label = serializers.CharField()
    operator = serializers.CharField(
        help_text="Who receives the data: a company's name, or `self` for the server's operator."
    )


class PlaceSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=200)
    latitude = serializers.FloatField(min_value=-90, max_value=90)
    longitude = serializers.FloatField(min_value=-180, max_value=180)

    def validate_latitude(self, value):
        return round(value, PRECISION)

    validate_longitude = validate_latitude


class NudgeSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    title = serializers.CharField()
    body = serializers.CharField()


class CurrentNudgeSerializer(serializers.Serializer):
    nudge = NudgeSerializer(allow_null=True)


class AssistantSettingsSerializer(serializers.ModelSerializer):
    excluded_categories = OwnedPrimaryKeyRelatedField(
        queryset=Category.objects.all(), many=True, required=False
    )
    consent_operator = serializers.CharField(
        required=False,
        allow_blank=True,
        max_length=64,
        help_text="The `operator` of the chosen backend, sent when the user agrees to share "
        "their data with it. Needed to turn the assistant on.",
    )
    home = PlaceSerializer(
        required=False, allow_null=True, help_text="For the weather forecast; rounded to 0.1°."
    )
    weather = serializers.SerializerMethodField(
        help_text="Whether the server uses a weather service, i.e. `home` has an effect."
    )
    active = serializers.SerializerMethodField(
        help_text="Whether requests are possible now: enabled, and the chosen backend is "
        "still offered and covered by the consent."
    )
    backends = serializers.SerializerMethodField(
        help_text="What the user may choose from; the feature is hidden when it is empty."
    )

    class Meta:
        model = AssistantSettings
        fields = (
            "enabled",
            "backend",
            "consent_operator",
            "consent_at",
            "excluded_categories",
            "daily_review",
            "review_hour",
            "home",
            "weather",
            "active",
            "backends",
        )
        read_only_fields = ("consent_at",)
        extra_kwargs = {
            "review_hour": {
                "help_text": "Local hour (0-23) at which the server makes the day's review by "
                "itself and may send a nudge; null: never."
            }
        }

    def get_weather(self, instance) -> bool:
        return settings.ASSISTANT_WEATHER

    def get_active(self, instance) -> bool:
        return usable_backend(instance) is not None

    @extend_schema_field(BackendSerializer(many=True))
    def get_backends(self, instance):
        backends = available_backends(instance.user).values()
        return BackendSerializer(backends, many=True).data

    def validate(self, attrs):
        def value(name):
            return attrs.get(name, getattr(self.instance, name))

        backend = available_backends(self.instance.user).get(value("backend"))
        if value("backend") and backend is None and {"backend", "enabled"} & set(attrs):
            raise serializers.ValidationError({"backend": _("Choose one of the AI services.")})
        if attrs.get("consent_operator") and (
            backend is None or attrs["consent_operator"] != backend.operator
        ):
            raise serializers.ValidationError(
                {"consent_operator": _("This isn't who runs the chosen AI service.")}
            )
        if attrs.get("enabled"):
            if backend is None:
                raise serializers.ValidationError({"backend": _("Choose one of the AI services.")})
            if value("consent_operator") != backend.operator:
                raise serializers.ValidationError(
                    {"consent_operator": _("Agree to share your data with this service first.")}
                )
        return attrs

    def update(self, instance, validated_data):
        consent = validated_data.get("consent_operator")
        if consent is not None and consent != instance.consent_operator:
            validated_data["consent_at"] = timezone.now() if consent else None
        return super().update(instance, validated_data)


class ProposalSerializer(serializers.ModelSerializer):
    class Meta:
        model = Proposal
        fields = (
            "id",
            "action",
            "payload",
            "reason",
            "target_id",
            "target_version",
            "client_id",
            "status",
        )
        read_only_fields = tuple(name for name in fields if name != "status")
        extra_kwargs = {
            "payload": {
                "help_text": "Body of the request that carries it out: POST for `create_*` "
                "(with `client_id`), PATCH on the task `target_id` otherwise (with "
                "`If-Match: <target_version>`)."
            },
            "status": {"help_text": "Set by the app after it applied or dismissed the change."},
        }


class FactSerializer(serializers.ModelSerializer):
    class Meta:
        model = Fact
        fields = ("id", "text", "as_of", "created_at")
        extra_kwargs = {"as_of": {"required": False}}

    def create(self, validated_data):
        today = timezone.localdate(timezone=zone(validated_data["user"].time_zone))
        validated_data.setdefault("as_of", today)
        return super().create(validated_data)


class ReviewItemSerializer(serializers.Serializer):
    text = serializers.CharField()
    when = serializers.ChoiceField(choices=["today", "week", "later"])
    type = serializers.ChoiceField(choices=["task", "event", "note"], allow_null=True)
    id = serializers.IntegerField(allow_null=True)


class ReviewSerializer(serializers.Serializer):
    summary = serializers.CharField()
    items = ReviewItemSerializer(many=True)


class RunSerializer(serializers.ModelSerializer):
    result = ReviewSerializer(read_only=True, allow_null=True)

    class Meta:
        model = Run
        fields = ("id", "kind", "status", "error", "result", "created_at", "finished_at")
        read_only_fields = fields


class RunDetailSerializer(RunSerializer):
    proposals = ProposalSerializer(many=True, read_only=True)

    class Meta(RunSerializer.Meta):
        fields = (*RunSerializer.Meta.fields, "proposals")
        read_only_fields = fields


class TodaysReviewSerializer(serializers.Serializer):
    review = RunDetailSerializer(allow_null=True)


class RunInputSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=Run.Kind.choices)
    text = serializers.CharField(
        required=False,
        max_length=MESSAGE_MAX_LENGTH,
        help_text="The user's message. Required for `chat`, not used for `review`.",
    )

    def validate(self, attrs):
        if attrs["kind"] == Run.Kind.CHAT and not attrs.get("text"):
            raise serializers.ValidationError({"text": _("Write a message.")})
        return attrs


class MessageSerializer(serializers.ModelSerializer):
    run = RunSerializer(read_only=True)
    proposals = serializers.SerializerMethodField()
    facts = serializers.SerializerMethodField(
        help_text="What was remembered from the user's message (undo: DELETE with `restore=1`)."
    )

    class Meta:
        model = Message
        fields = ("id", "role", "text", "created_at", "run", "proposals", "facts")

    def _of_answer(self, message, related, serializer_class):
        if message.role != Message.Role.ASSISTANT:
            return []
        return serializer_class(getattr(message.run, related).all(), many=True).data

    @extend_schema_field(ProposalSerializer(many=True))
    def get_proposals(self, message):
        return self._of_answer(message, "proposals", ProposalSerializer)

    @extend_schema_field(FactSerializer(many=True))
    def get_facts(self, message):
        return self._of_answer(message, "facts", FactSerializer)
