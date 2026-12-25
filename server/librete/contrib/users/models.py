from django.conf import settings
from django.contrib.auth.models import AbstractUser, BaseUserManager
from django.db import models
from django.utils.translation import gettext_lazy as _

from librete.contrib.reminders.validators import default_reminders, validate_reminders

from .validators import validate_time_zone, validate_username


class UserManager(BaseUserManager):
    use_in_migrations = True

    def _create_user(self, email, password, **extra_fields):
        if not email:
            raise ValueError("The email must be set")
        user = self.model(email=self.normalize_email(email), **extra_fields)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_user(self, email, password=None, **extra_fields):
        extra_fields.setdefault("is_staff", False)
        extra_fields.setdefault("is_superuser", False)
        return self._create_user(email, password, **extra_fields)

    def create_superuser(self, email, password=None, **extra_fields):
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        if not extra_fields["is_staff"] or not extra_fields["is_superuser"]:
            raise ValueError("Superuser must have is_staff=True and is_superuser=True.")
        return self._create_user(email, password, **extra_fields)


class User(AbstractUser):
    """A user who logs in with their email address.

    The username is optional: it only lets others share categories with this user without
    knowing the email address.
    """

    username = models.CharField(
        _("Username"),
        max_length=30,
        unique=True,
        null=True,
        blank=True,
        validators=[validate_username],
        help_text=_("Lets others share categories with you without knowing your email address."),
    )
    email = models.EmailField(_("Email address"), unique=True)
    language = models.CharField(
        _("Language"),
        max_length=10,
        choices=settings.LANGUAGES,
        default=settings.LANGUAGE_CODE,
    )
    time_zone = models.CharField(
        _("Time zone"),
        max_length=64,
        default="UTC",
        validators=[validate_time_zone],
        help_text=_("IANA time zone name, e.g. Europe/Sofia. Used in reminders."),
    )
    default_reminders = models.JSONField(
        _("Default reminders"),
        default=default_reminders,
        blank=True,
        validators=[validate_reminders],
        help_text=_("Minutes before the start, used for new events."),
    )
    default_task_reminders = models.JSONField(
        _("Default task reminders"),
        default=list,
        blank=True,
        validators=[validate_reminders],
        help_text=_("Minutes before the due date, used for new tasks."),
    )
    # The secret of the calendar feed URL (`/ics/<token>.ics`); null = no feed.
    ics_token = models.CharField(
        _("Calendar feed token"),
        max_length=64,
        unique=True,
        null=True,
        blank=True,
        editable=False,
    )
    ics_include_tasks = models.BooleanField(
        _("Tasks in the calendar feed"),
        default=False,
        help_text=_("Include tasks with a date in the calendar feed."),
    )

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = []

    objects = UserManager()

    class Meta:
        ordering = ["date_joined"]
        verbose_name = _("User")
        verbose_name_plural = _("Users")

    def __str__(self):
        return self.email

    @property
    def handle(self):
        return f"@{self.username}" if self.username else ""

    @property
    def display_name(self):
        """What the people this user shares categories with see."""
        return self.get_full_name() or self.handle or self.email
