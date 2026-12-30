import re

from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from librete.utils.serializers import OwnedModelSerializer

from .models import Category

# The user's own role: CategoryShare.Role, or the owner.
ROLES = ("owner", "editor", "viewer")
COLOR_RE = re.compile(r"#[0-9a-fA-F]{6}")


class CategoryOwnerSerializer(serializers.Serializer):
    name = serializers.CharField(source="display_name")
    time_zone = serializers.CharField()


class CategorySerializer(OwnedModelSerializer):
    color = serializers.CharField(
        required=False,
        allow_null=True,
        max_length=7,
        help_text="`#RRGGBB` (any case on input, returned in lower case) or null.",
    )
    events_count = serializers.IntegerField(read_only=True)
    notes_count = serializers.IntegerField(read_only=True)
    tasks_count = serializers.IntegerField(read_only=True)
    role = serializers.SerializerMethodField(
        help_text="`editor` and `viewer`: shared with the user, who may (not) change its items."
    )
    owner = serializers.SerializerMethodField(
        help_text="Null for the user's own categories. Repetitions of its items are expanded "
        "in the owner's `time_zone`."
    )
    shared = serializers.SerializerMethodField(help_text="Someone besides the owner has access.")
    muted = serializers.SerializerMethodField(
        help_text="The user turned off the reminders of this (shared) category."
    )

    class Meta:
        model = Category
        fields = (
            "id",
            "client_id",
            "name",
            "description",
            "color",
            "delete_finished_after",
            "events_count",
            "notes_count",
            "tasks_count",
            "role",
            "owner",
            "shared",
            "muted",
            "created_at",
            "updated_at",
            "version",
        )

    def _membership(self, category):
        """The user's share of a category of someone else."""
        user = self.context["request"].user
        return next((s for s in category.shares.all() if s.user_id == user.pk), None)

    @extend_schema_field(serializers.ChoiceField(choices=ROLES))
    def get_role(self, category):
        membership = self._membership(category)
        return membership.role if membership else "owner"

    @extend_schema_field(CategoryOwnerSerializer(allow_null=True))
    def get_owner(self, category):
        if category.author_id == self.context["request"].user.pk:
            return None
        return CategoryOwnerSerializer(category.author).data

    def get_shared(self, category) -> bool:
        return any(share.accepted_at for share in category.shares.all())

    def get_muted(self, category) -> bool:
        membership = self._membership(category)
        return bool(membership and membership.muted)

    def validate_color(self, value):
        if value is None:
            return None
        if not COLOR_RE.fullmatch(value):
            raise serializers.ValidationError(_("Enter a color in the #RRGGBB format."))
        return value.lower()
