"""Joining and leaving shared categories, and items that move between owners."""

from allauth.account.models import EmailAddress
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from librete.contrib.categories.models import Category
from librete.contrib.sync.models import Change
from librete.contrib.sync.resources import RESOURCES
from librete.contrib.sync.services import record_change
from librete.utils.models import lock_owners

from .access import can_edit, member_ids
from .models import CategoryShare


def verified_emails(user):
    """Only a verified address proves that an invitation sent to it is meant for this user."""
    addresses = EmailAddress.objects.filter(user=user, verified=True)
    return {email.lower() for email in addresses.values_list("email", flat=True)}


def invitations_for(user):
    return CategoryShare.objects.filter(accepted_at__isnull=True).filter(
        Q(user=user) | Q(user__isnull=True, email__in=verified_emails(user))
    )


def _record_all(user_ids, category_id, op):
    """Record a change of the category and everything in it."""
    for type, resource in RESOURCES.items():
        if resource.model is not Category:
            items = resource.model.objects.filter(category=category_id)
            record_change(user_ids, type, list(items.values_list("pk", flat=True)), op)
    # Last: its counts are right only once the app has the items (it counts them as they come).
    record_change(user_ids, Change.Type.CATEGORIES, [category_id], op)


def record_category(category, user_ids=None):
    """What the category looks like changed (who has access, a role), not the category itself."""
    if user_ids is None:
        user_ids = {category.author_id, *member_ids(category.pk)}
    record_change(user_ids, Change.Type.CATEGORIES, [category.pk], Change.Op.UPSERT)


def accept(share, user):
    """Give `user` access; returns False when the invitation was withdrawn meanwhile."""
    category = share.category
    with transaction.atomic():
        lock_owners({category.author_id, user.pk})
        share = invitations_for(user).filter(pk=share.pk).first()
        if share is None:
            return False
        # Invited both by username and by email: the invitation accepted last counts.
        category.shares.filter(user=user).exclude(pk=share.pk).delete()
        share.user = user
        share.accepted_at = timezone.now()
        share.save()
        _record_all({user.pk}, category.pk, Change.Op.UPSERT)
        record_category(category)
    return True


def decline(share, user):
    """Returns False when there is nothing to decline any more."""
    with transaction.atomic():
        lock_owners({share.category.author_id})
        # Accepted meanwhile (on another device)? Then it is a membership: leaving ends that.
        return bool(invitations_for(user).filter(pk=share.pk).delete()[0])


def remove(share):
    """Withdraw an invitation, remove a member, or leave."""
    category = share.category
    with transaction.atomic():
        lock_owners({category.author_id})
        # Accepted meanwhile? Then there is access to take away.
        share = CategoryShare.objects.filter(pk=share.pk).first()
        if share is None:
            return
        share.delete()
        if share.accepted_at:
            _record_all({share.user_id}, category.pk, Change.Op.DELETE)
            record_category(category)


def announce_owner(owner):
    """The owner's name or time zone changed, which members get with the category."""
    with transaction.atomic():
        lock_owners({owner.pk})
        for category in Category.objects.filter(author=owner, shares__accepted_at__isnull=False):
            record_category(category, member_ids(category.pk))


def user_deleted(user, deleted_ids):
    """Before an account is deleted: tell the people it shared with."""
    memberships = list(
        CategoryShare.objects.filter(user=user, accepted_at__isnull=False).select_related(
            "category"
        )
    )
    lock_owners({user.pk, *(share.category.author_id for share in memberships)})
    for category in Category.objects.filter(author=user):
        if members := member_ids(category.pk) - deleted_ids:
            _record_all(members, category.pk, Change.Op.DELETE)
    for share in memberships:
        category = share.category
        others = {category.author_id, *member_ids(category.pk)} - deleted_ids
        if category.author_id not in deleted_ids:
            record_category(category, others)


# Items


def change_owner(item, owner):
    """Make the (unsaved) item one of `owner`'s, before it moves to one of their categories."""
    item.author = owner
    theirs = type(item).objects.filter(author=owner)
    if item.client_id and theirs.filter(client_id=item.client_id).exists():
        item.client_id = None
    if getattr(item, "ics_uid", None):  # they may have imported the same calendar event
        same = theirs.filter(ics_uid=item.ics_uid, original_start=item.original_start)
        if same.exists():
            item.ics_uid = None


def move_dependents(item, source):
    """After `item` moved from category `source` to another owner's: its subtasks or overrides
    in the same category follow, others stay behind as items of their own."""
    if not item.dependents:
        return
    for dependent in getattr(item, item.dependents).all():
        if dependent.category_id == source:
            change_owner(dependent, item.author)
            dependent.category = item.category
            dependent.save()
            move_dependents(dependent, source)
        else:
            dependent.detach()
            dependent.save()


def detach_uneditable(item, user):
    """Before `user` deletes someone else's item: keep what they may not delete with it."""
    if not item.dependents:
        return
    for dependent in getattr(item, item.dependents).all():
        if can_edit(user, dependent):
            detach_uneditable(dependent, user)
        else:
            dependent.detach()
            dependent.save()
