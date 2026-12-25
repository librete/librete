from allauth.account.models import EmailAddress
from django.contrib.auth import get_user_model
from django.core.validators import validate_email
from django.utils.translation import gettext_lazy as _
from rest_framework import serializers

from .models import CategoryShare

MAX_SHARES = 20


class ShareSerializer(serializers.ModelSerializer):
    name = serializers.SerializerMethodField(
        help_text="Name or username; empty when the person has neither, or hasn't accepted yet "
        "an invitation sent to an email address."
    )
    email = serializers.SerializerMethodField(
        help_text="The address the owner invited; empty for other members."
    )
    accepted = serializers.SerializerMethodField(
        help_text="False: an invitation that is still waiting."
    )
    is_me = serializers.SerializerMethodField()

    class Meta:
        model = CategoryShare
        fields = ("id", "name", "email", "role", "accepted", "is_me", "created_at")

    def _user(self):
        return self.context["request"].user

    def get_name(self, share) -> str:
        if share.user is None:
            return ""
        if not share.accepted_at:
            return share.user.handle
        return share.user.get_full_name() or share.user.handle

    def get_email(self, share) -> str:
        is_owner = share.category.author_id == self._user().pk
        return share.email if is_owner else ""

    def get_accepted(self, share) -> bool:
        return share.accepted_at is not None

    def get_is_me(self, share) -> bool:
        return share.user_id == self._user().pk


class ShareUpdateSerializer(serializers.ModelSerializer):
    class Meta:
        model = CategoryShare
        fields = ("role", "muted")
        extra_kwargs = {
            "role": {"help_text": "Changed by the owner."},
            "muted": {"help_text": "Changed by the member: no reminders of this category."},
        }


class InviteSerializer(serializers.Serializer):
    recipient = serializers.CharField(max_length=254, help_text="Email address or username.")
    role = serializers.ChoiceField(
        choices=CategoryShare.Role.choices, default=CategoryShare.Role.VIEWER
    )

    def validate_recipient(self, value):
        """The new share's `email` or `user`. Never says whether an address has an account."""
        category = self.context["category"]
        owner = category.author
        already = _("This person has already been invited.")
        value = value.lower()
        if "@" in value.removeprefix("@"):
            validate_email(value)
            own = EmailAddress.objects.filter(user=owner, email__iexact=value)
            if value == owner.email.lower() or own.exists():
                raise serializers.ValidationError(_("This is your own address."))
            if category.shares.filter(email=value).exists():
                raise serializers.ValidationError(already)
            return {"email": value}
        user = (
            get_user_model()
            .objects.filter(username=value.removeprefix("@"), is_active=True)
            .first()
        )
        if user is None:
            raise serializers.ValidationError(_("There is no user with this username."))
        if user == owner:
            raise serializers.ValidationError(_("This is your own username."))
        if category.shares.filter(user=user).exists():
            raise serializers.ValidationError(already)
        return {"user": user}

    def validate(self, attrs):
        if self.context["category"].shares.count() >= MAX_SHARES:
            raise serializers.ValidationError(
                _("A category can be shared with at most %(max)s people.") % {"max": MAX_SHARES}
            )
        return attrs


class InviterSerializer(serializers.Serializer):
    name = serializers.CharField(source="display_name")
    email = serializers.EmailField()


class InvitationSerializer(serializers.ModelSerializer):
    category_name = serializers.CharField(source="category.name")
    invited_by = InviterSerializer(source="category.author")

    class Meta:
        model = CategoryShare
        fields = ("id", "category_name", "invited_by", "role", "created_at")
