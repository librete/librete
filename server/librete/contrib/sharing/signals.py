from django.contrib.auth import get_user_model
from django.db.models import QuerySet
from django.db.models.signals import pre_delete
from django.dispatch import receiver

from .services import user_deleted


@receiver(pre_delete, sender=get_user_model())
def tell_people_shared_with(sender, instance, origin=None, **kwargs):
    # The admin deletes several users at once; don't record changes for any of them.
    several = isinstance(origin, QuerySet) and issubclass(origin.model, sender)
    deleted = set(origin.values_list("pk", flat=True)) if several else {instance.pk}
    user_deleted(instance, deleted)
