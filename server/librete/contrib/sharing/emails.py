import logging

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.mail import send_mail
from django.template.loader import render_to_string
from django.utils import translation

logger = logging.getLogger(__name__)


def send_invitation(share):
    """Tell someone about an invitation.

    It quotes only the owner's (verified) address, not their name or the category's: anyone can
    be invited, so free text would let people send their own messages through this server.
    """
    owner = share.category.author
    address = share.email or share.user.email
    recipient = share.user or get_user_model().objects.filter(email__iexact=address).first()
    context = {"owner": owner.email, "url": f"{settings.FRONTEND_URL}/categories"}
    with translation.override((recipient or owner).language):
        subject = render_to_string("sharing/invitation_subject.txt", context).strip()
        message = render_to_string("sharing/invitation_message.txt", context)
    try:
        send_mail(f"{settings.ACCOUNT_EMAIL_SUBJECT_PREFIX}{subject}", message, None, [address])
    except Exception:
        # The invitation is in the app anyway.
        logger.exception("The email about invitation %s could not be sent", share.pk)
