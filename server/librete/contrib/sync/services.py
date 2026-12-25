from .models import Change


def record_change(user_ids, type, object_ids, op):
    """Make these objects each user's latest changes: drop the old rows, add new ones.

    Must run inside the transaction that changes the objects, after `lock_owner`, so ids are
    committed in order (see `librete.utils.models.lock_owners`).
    """
    Change.objects.filter(user__in=user_ids, type=type, object_id__in=object_ids).delete()
    Change.objects.bulk_create(
        [
            Change(user_id=user_id, type=type, object_id=object_id, op=op)
            for user_id in sorted(user_ids)
            for object_id in object_ids
        ],
        batch_size=1000,
    )
