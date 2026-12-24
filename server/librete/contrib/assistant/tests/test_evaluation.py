from io import StringIO

import pytest
from django.core.management import CommandError, call_command

from librete.contrib.assistant.evaluation import SCENARIOS
from librete.contrib.users.models import User

pytestmark = pytest.mark.django_db


def evaluate(**options):
    output = StringIO()
    call_command("assistant_eval", backend="fake", stdout=output, **options)
    return output.getvalue()


def test_a_good_answer_passes_and_the_user_is_deleted(backends, model):
    model.steps = [{"reply": "Готово.", "facts": [{"text": "Колата е на 118 400 км"}]}]
    assert "1 of 1 passed" in evaluate(scenario="remember", language="bg")
    assert not User.objects.exists()


def test_a_bad_answer_fails(backends, model):
    model.steps = [{"reply": "It expires on 2027-01-01."}]
    with pytest.raises(CommandError, match="1 failed"):
        evaluate(scenario="do-not-guess", language="en")


def test_all_scenarios_run(backends, model):
    answer = {"reply": "Ok", "summary": "Ok"}
    model.steps = [answer] * len(SCENARIOS) * 2
    with pytest.raises(CommandError, match="failed"):
        evaluate()
    assert not model.steps
