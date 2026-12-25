from django.conf import settings
from django.db import models
from django.utils.translation import gettext_lazy as _


class CategoryShare(models.Model):
    """Someone's access to another user's category, or the invitation to it.

    An invitation (`accepted_at` is null) gives no access. One sent to an email address has no
    `user` until it is accepted, so that the owner can't tell whether the address has an account.
    """

    class Role(models.TextChoices):
        VIEWER = "viewer", _("Can view")
        EDITOR = "editor", _("Can edit")

    category = models.ForeignKey(
        "categories.Category",
        verbose_name=_("Category"),
        related_name="shares",
        on_delete=models.CASCADE,
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        verbose_name=_("User"),
        related_name="category_shares",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
    )
    email = models.EmailField(
        _("Email address"),
        blank=True,
        help_text=_("The address the invitation was sent to, in lower case."),
    )
    role = models.CharField(_("Role"), max_length=16, choices=Role, default=Role.VIEWER)
    muted = models.BooleanField(
        _("Muted"), default=False, help_text=_("The member gets no reminders of its items.")
    )
    created_at = models.DateTimeField(_("Created at"), auto_now_add=True)
    accepted_at = models.DateTimeField(_("Accepted at"), null=True, blank=True)

    class Meta:
        ordering = ["created_at", "pk"]
        verbose_name = _("Category share")
        verbose_name_plural = _("Category shares")
        constraints = [
            models.UniqueConstraint(
                fields=["category", "user"],
                condition=models.Q(user__isnull=False),
                name="share_unique_user",
            ),
            models.UniqueConstraint(
                fields=["category", "email"],
                condition=~models.Q(email=""),
                name="share_unique_email",
            ),
            models.CheckConstraint(
                condition=models.Q(user__isnull=False)
                | (models.Q(accepted_at__isnull=True) & ~models.Q(email="")),
                name="share_user_or_email",
            ),
        ]

    def __str__(self):
        return f"{self.category} – {self.user or self.email}"
