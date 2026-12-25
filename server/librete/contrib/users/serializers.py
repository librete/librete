from django.contrib.auth import get_user_model
from django.utils.translation import gettext_lazy as _
from rest_framework import serializers
from rest_framework.validators import UniqueValidator

from librete.contrib.reminders.fields import RemindersField

from .validators import validate_username

User = get_user_model()


class UsernameField(serializers.CharField):
    """Lower-cased before it is validated; an empty value means no username."""

    def run_validation(self, data=serializers.empty):
        if isinstance(data, str):
            data = data.strip().lower() or None
        return super().run_validation(data)


class UserSerializer(serializers.ModelSerializer):
    username = UsernameField(
        required=False,
        allow_null=True,
        max_length=30,
        validators=[
            validate_username,
            UniqueValidator(User.objects.all(), _("This username is taken.")),
        ],
        help_text="Optional; others can share categories with it instead of the email address. "
        "3 to 30 of `a-z 0-9 _ .`, returned in lower case.",
    )
    default_reminders = RemindersField(
        required=False,
        help_text="Minutes before the start used for new events (0..40320, at most 5).",
    )
    default_task_reminders = RemindersField(
        required=False,
        help_text="Minutes before the due date used for new tasks (0..40320, at most 5). "
        "Default `[]`.",
    )

    class Meta:
        model = User
        fields = (
            "id",
            "email",
            "username",
            "first_name",
            "last_name",
            "language",
            "time_zone",
            "default_reminders",
            "default_task_reminders",
            "date_joined",
        )
        read_only_fields = ("id", "email", "date_joined")


class AccountDeleteSerializer(serializers.Serializer):
    password = serializers.CharField(write_only=True, trim_whitespace=False)

    def validate_password(self, value):
        if not self.context["request"].user.check_password(value):
            raise serializers.ValidationError(_("Invalid password."))
        return value
