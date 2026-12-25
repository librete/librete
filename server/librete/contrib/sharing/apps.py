from django.apps import AppConfig
from django.utils.translation import gettext_lazy as _


class SharingConfig(AppConfig):
    name = "librete.contrib.sharing"
    verbose_name = _("Sharing")

    def ready(self):
        from . import signals  # noqa: F401
