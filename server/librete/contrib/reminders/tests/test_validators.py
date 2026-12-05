import pytest
from django.core.exceptions import ValidationError

from librete.contrib.reminders.validators import normalize_reminders
from librete.tests.factories import EventFactory


def test_normalize_reminders_deduplicates_and_sorts_descending():
    assert normalize_reminders([15, 60, 15, 0]) == [60, 15, 0]
    assert normalize_reminders([]) == []


@pytest.mark.parametrize(
    ("value", "code"),
    [
        (15, "invalid"),
        ({"minutes": 15}, "invalid"),
        (["15"], "invalid"),
        ([1.5], "invalid"),
        ([True], "invalid"),
        ([-1], "out_of_range"),
        ([40321], "out_of_range"),
        ([1, 2, 3, 4, 5, 6], "too_many"),
    ],
)
def test_normalize_reminders_rejects(value, code):
    with pytest.raises(ValidationError) as excinfo:
        normalize_reminders(value)
    assert excinfo.value.code == code


def test_normalize_reminders_counts_distinct_values():
    assert normalize_reminders([5, 5, 4, 3, 2, 1]) == [5, 4, 3, 2, 1]


@pytest.mark.django_db
def test_model_validation_uses_the_same_rules():
    # The admin validates through the model field, not the API serializer.
    event = EventFactory()
    event.reminders = ["soon"]
    with pytest.raises(ValidationError) as excinfo:
        event.full_clean()
    assert "reminders" in excinfo.value.message_dict
