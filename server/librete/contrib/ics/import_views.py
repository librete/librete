from io import BytesIO

from django.db import transaction
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.parsers import JSONParser
from rest_framework.renderers import JSONRenderer
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from librete.contrib.categories.models import Category
from librete.utils.models import lock_owner
from librete.utils.serializers import OwnedPrimaryKeyRelatedField

from .importer import (
    EXISTING,
    MAX_EVENTS,
    NEW,
    SKIPPED,
    Deadline,
    ImportTooSlow,
    mark_existing,
    plan_import,
    save_items,
)
from .reader import InvalidFile, TooManyEvents

MAX_FILE_BYTES = 2 * 1024 * 1024
# The same text as JSON, where characters may be escaped.
MAX_BODY_BYTES = 4 * MAX_FILE_BYTES
MAX_ROWS = 200

TOO_LARGE = _("The file is too large (at most %(max)s MB).")
TOO_MANY = _("The file has more than %(max)s events.")
TOO_SLOW = _("The file takes too long to import. Try a file with fewer events.")
INVALID = _("This is not a valid calendar (.ics) file.")
CATEGORY_REQUIRED = _("Choose a category for the events.")


def _too_large():
    return TOO_LARGE % {"max": MAX_FILE_BYTES // (1024 * 1024)}


class EventImportSerializer(serializers.Serializer):
    ics = serializers.CharField(
        trim_whitespace=False,
        help_text=f"The text of the file: at most 2 MiB (UTF-8) and {MAX_EVENTS} VEVENTs.",
    )
    category = OwnedPrimaryKeyRelatedField(
        queryset=Category.objects.all(),
        required=False,
        allow_null=True,
        default=None,
        help_text="The category of the new events; required unless `dry_run`.",
    )
    dry_run = serializers.BooleanField(
        default=False, help_text="Change nothing, only answer what an import would do."
    )

    def validate_ics(self, value):
        if len(value.encode()) > MAX_FILE_BYTES:
            raise serializers.ValidationError(_too_large())
        return value

    def validate(self, attrs):
        if attrs["category"] is None and not attrs["dry_run"]:
            raise serializers.ValidationError({"category": CATEGORY_REQUIRED})
        return attrs


class ImportedEventSerializer(serializers.Serializer):
    name = serializers.CharField(source="event.name")
    start_date = serializers.DateTimeField(source="event.start_date", allow_null=True)
    end_date = serializers.DateTimeField(source="event.end_date", allow_null=True)
    location = serializers.CharField(source="event.location")
    recurrence = serializers.CharField(source="event.recurrence", allow_null=True)
    status = serializers.ChoiceField(
        choices=[NEW, EXISTING, SKIPPED],
        help_text="`existing`: the user already has this event, it is left unchanged. "
        "`skipped`: it can't be represented (no start, cancelled, unsupported recurrence).",
    )


class EventImportResultSerializer(serializers.Serializer):
    events = ImportedEventSerializer(
        many=True, help_text=f"The first {MAX_ROWS} events, ordered by start."
    )
    new = serializers.IntegerField()
    existing = serializers.IntegerField()
    skipped = serializers.IntegerField()


class IcsImportThrottle(UserRateThrottle):
    """Limits imports and previews per user (`THROTTLE_ICS_IMPORT`)."""

    scope = "ics_import"


class EventImportView(APIView):
    """Import the events of an iCalendar (.ics) file, all or nothing.

    Events the user already has (recognised by their UID) are left unchanged, so importing a
    file twice creates nothing new. Changed occurrences of a series are imported with it and
    not listed or counted.
    """

    parser_classes = [JSONParser]
    # The browsable API would read the request body a second time.
    renderer_classes = [JSONRenderer]
    throttle_classes = [UserRateThrottle, IcsImportThrottle]

    @extend_schema(request=EventImportSerializer, responses=EventImportResultSerializer)
    def post(self, request):
        serializer = EventImportSerializer(data=self._data(request), context={"request": request})
        serializer.is_valid(raise_exception=True)
        try:
            items = self._import(request.user, **serializer.validated_data)
        except InvalidFile as exc:
            raise serializers.ValidationError({"ics": [INVALID]}) from exc
        except TooManyEvents as exc:
            raise serializers.ValidationError({"ics": [TOO_MANY % {"max": MAX_EVENTS}]}) from exc
        except ImportTooSlow as exc:
            raise serializers.ValidationError({"ics": [TOO_SLOW]}) from exc

        statuses = [item.status for item in items]
        result = {"events": items[:MAX_ROWS]}
        result |= {status: statuses.count(status) for status in (NEW, EXISTING, SKIPPED)}
        return Response(EventImportResultSerializer(result).data)

    def _data(self, request):
        # Not `request.data`: Django refuses bodies over DATA_UPLOAD_MAX_MEMORY_SIZE (2.5 MB,
        # right for all other requests), which a file of the allowed size can exceed.
        body = request.read(MAX_BODY_BYTES + 1)
        if len(body) > MAX_BODY_BYTES:
            raise serializers.ValidationError({"ics": [_too_large()]})
        return JSONParser().parse(BytesIO(body))

    def _import(self, user, ics, category, dry_run):
        deadline = Deadline()
        items = plan_import(user, ics, deadline)
        if dry_run:
            mark_existing(user, items)
            return items
        with transaction.atomic():
            lock_owner(user.pk)
            # It may have been deleted while the file was read.
            if not Category.objects.filter(pk=category.pk, author=user).exists():
                raise serializers.ValidationError({"category": [CATEGORY_REQUIRED]})
            mark_existing(user, items)
            save_items(user, category, items, deadline)
        return items
