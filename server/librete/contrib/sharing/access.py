"""Who may see and change what.

Items belong to the owner of their category (`item.author == item.category.author`), whoever
created them. A member of a shared category sees its items; an editor may also change them.
The category itself only its owner may change.
"""

from django.db.models import Q

from librete.contrib.categories.models import Category

from .models import CategoryShare


def _shared_with(user, roles):
    return CategoryShare.objects.filter(
        user=user, accepted_at__isnull=False, role__in=roles
    ).values("category")


def _accessible(queryset, user, roles):
    field = "pk" if queryset.model is Category else "category"
    return queryset.filter(Q(author=user) | Q(**{f"{field}__in": _shared_with(user, roles)}))


def visible(queryset, user):
    """The categories or items in `queryset` the user may see."""
    return _accessible(queryset, user, CategoryShare.Role.values)


def editable(queryset, user):
    """The items the user may change; of categories, the ones they may change items in."""
    return _accessible(queryset, user, [CategoryShare.Role.EDITOR])


def can_edit(user, obj):
    if obj.author_id == user.pk:
        return True
    if isinstance(obj, Category):
        return False
    return editable(type(obj)._base_manager.filter(pk=obj.pk), user).exists()


def member_ids(category_id, using=None):
    """Everyone but the owner who has access to the category."""
    shares = CategoryShare.objects.using(using).filter(
        category=category_id, accepted_at__isnull=False
    )
    return set(shares.values_list("user", flat=True))


def circle(owner_ids, using=None):
    """The owners and everyone who has access to any of their categories."""
    shares = CategoryShare.objects.using(using).filter(
        category__author__in=owner_ids, accepted_at__isnull=False
    )
    return {*owner_ids, *shares.values_list("user", flat=True)}
