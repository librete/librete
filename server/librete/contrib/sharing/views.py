from django.db import transaction
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils.translation import gettext_lazy as _
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_view
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle

from librete.contrib.categories.models import Category
from librete.utils.models import lock_owners

from .access import visible
from .emails import send_invitation
from .models import CategoryShare
from .serializers import (
    InvitationSerializer,
    InviteSerializer,
    ShareSerializer,
    ShareUpdateSerializer,
)
from .services import accept, decline, invitations_for, record_category, remove


class InvitationThrottle(UserRateThrottle):
    scope = "invitations"


@extend_schema(parameters=[OpenApiParameter("category_pk", OpenApiTypes.INT, "path")])
@extend_schema_view(
    create=extend_schema(request=InviteSerializer, responses={201: ShareSerializer}),
    partial_update=extend_schema(request=ShareUpdateSerializer, responses=ShareSerializer),
)
class ShareViewSet(
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    mixins.DestroyModelMixin,
    viewsets.GenericViewSet,
):
    """The people a category is shared with, and (for its owner) the waiting invitations.

    The owner invites someone by email address or username, changes roles and removes people.
    A member can mute the category (`muted`) and leave it (DELETE of their own share). Inviting
    an email address gives the same answer whether or not it has an account.
    """

    serializer_class = ShareSerializer
    http_method_names = ("get", "post", "patch", "delete", "head", "options")
    pagination_class = None
    filter_backends = ()

    def get_throttles(self):
        throttles = super().get_throttles()
        return [*throttles, InvitationThrottle()] if self.action == "create" else throttles

    def _category(self):
        categories = visible(Category.objects.select_related("author"), self.request.user)
        return get_object_or_404(categories, pk=self.kwargs["category_pk"])

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):  # OpenAPI schema generation
            return CategoryShare.objects.none()
        category = self._category()
        shares = category.shares.select_related("user", "category__author")
        if category.author_id != self.request.user.pk:
            shares = shares.filter(accepted_at__isnull=False)
        return shares

    def _check_owner(self, category):
        if category.author_id != self.request.user.pk:
            raise PermissionDenied(_("Only the owner of the category can do this."))

    def create(self, request, *args, **kwargs):
        category = self._category()
        self._check_owner(category)
        with transaction.atomic():
            lock_owners({category.author_id})
            serializer = InviteSerializer(
                data=request.data, context={"request": request, "category": category}
            )
            serializer.is_valid(raise_exception=True)
            share = category.shares.create(
                role=serializer.validated_data["role"], **serializer.validated_data["recipient"]
            )
            transaction.on_commit(lambda: send_invitation(share))
        return Response(self.get_serializer(share).data, status=status.HTTP_201_CREATED)

    def partial_update(self, request, *args, **kwargs):
        with transaction.atomic():
            lock_owners({self._category().author_id})
            share = self.get_object()
            serializer = ShareUpdateSerializer(share, data=request.data, partial=True)
            serializer.is_valid(raise_exception=True)
            if "role" in serializer.validated_data:
                self._check_owner(share.category)
            if "muted" in serializer.validated_data and share.user_id != request.user.pk:
                raise PermissionDenied(_("Only the member can do this."))
            serializer.save()
            if share.accepted_at:
                record_category(share.category, {share.user_id})
        return Response(self.get_serializer(share).data)

    def perform_destroy(self, share):
        if share.user_id != self.request.user.pk:
            self._check_owner(share.category)
        remove(share)


class InvitationViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    """Invitations to other people's categories, by the user's username or verified email
    addresses. Accepting one adds the category and its items to the user's data (`/api/sync/`).
    """

    serializer_class = InvitationSerializer
    pagination_class = None
    filter_backends = ()

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):  # OpenAPI schema generation
            return CategoryShare.objects.none()
        return invitations_for(self.request.user).select_related("category__author")

    @extend_schema(request=None, responses={204: None})
    @action(detail=True, methods=["post"])
    def accept(self, request, pk=None):
        if not accept(self.get_object(), request.user):
            raise Http404
        return Response(status=status.HTTP_204_NO_CONTENT)

    @extend_schema(request=None, responses={204: None})
    @action(detail=True, methods=["post"])
    def decline(self, request, pk=None):
        if not decline(self.get_object(), request.user):
            raise Http404
        return Response(status=status.HTTP_204_NO_CONTENT)
