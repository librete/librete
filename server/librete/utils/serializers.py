from django.utils.translation import gettext_lazy as _
from rest_framework import serializers


class OwnedPrimaryKeyRelatedField(serializers.PrimaryKeyRelatedField):
    """A primary key field that only accepts objects owned by the requesting user."""

    def get_queryset(self):
        request = self.context.get("request")
        queryset = super().get_queryset()
        if request is None or not request.user.is_authenticated:
            return queryset.none()
        return queryset.filter(author=request.user)


class EditablePrimaryKeyRelatedField(serializers.PrimaryKeyRelatedField):
    """A primary key field for a category the user may change items in, or for such an item."""

    def get_queryset(self):
        from librete.contrib.sharing.access import editable

        request = self.context.get("request")
        queryset = super().get_queryset()
        if request is None or not request.user.is_authenticated:
            return queryset.none()
        return editable(queryset, request.user)


class DateRangeValidationMixin:
    """Validates that `end_date` is not before `start_date` (also on partial updates)."""

    def validate(self, attrs):
        attrs = super().validate(attrs)
        start = attrs.get("start_date", getattr(self.instance, "start_date", None))
        end = attrs.get("end_date", getattr(self.instance, "end_date", None))
        if start and end and end < start:
            raise serializers.ValidationError(
                {"end_date": _("End date cannot be before start date.")}
            )
        return attrs


class OwnedModelSerializer(serializers.ModelSerializer):
    """Base serializer for `OwnedModel` resources.

    `client_id` can only be set on create; it is ignored on updates. `version` is
    read-only. Include both in the subclass's `fields`.
    """

    client_id = serializers.UUIDField(
        required=False,
        allow_null=True,
        help_text="Client-generated UUID that makes the create idempotent: a POST with a "
        "`client_id` already used for this resource returns the existing item (200). "
        "Ignored on updates.",
    )
    version = serializers.IntegerField(
        read_only=True,
        help_text="Incremented on every change. Send it in `If-Match` with PATCH, PUT and "
        "DELETE to get 409 instead of overwriting a newer version.",
    )

    def _owner(self, attrs):
        """Whose item this is or becomes: the owner of its category."""
        if attrs.get("category") is not None:
            return attrs["category"].author
        if self.instance is not None:
            return self.instance.author
        return self.context["request"].user

    def update(self, instance, validated_data):
        validated_data.pop("client_id", None)
        category = validated_data.get("category")
        if category is None or category.author_id == instance.author_id:
            return super().update(instance, validated_data)

        from librete.contrib.sharing.services import change_owner, move_dependents

        source = instance.category_id
        change_owner(instance, category.author)
        instance = super().update(instance, validated_data)
        move_dependents(instance, source)
        return instance
