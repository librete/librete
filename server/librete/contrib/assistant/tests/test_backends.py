import pytest
from django.core.exceptions import ImproperlyConfigured

from librete.contrib.assistant.backends import all_backends, available_backends
from librete.contrib.assistant.models import AssistantAccess

from .conftest import BACKEND


@pytest.mark.django_db
def test_selected_backends_need_access(user, other_user, backends):
    AssistantAccess.objects.create(user=other_user, backend="cloud")
    assert list(available_backends(user)) == ["fake"]
    assert list(available_backends(other_user)) == ["fake", "cloud"]


def test_operator_follows_the_provider_unless_configured(settings):
    settings.ASSISTANT_BACKENDS = {
        "gemini": BACKEND | {"model": "google:gemini", "hosted_by": ""},
        "ours": BACKEND | {"model": "ollama:qwen3.5:9b", "hosted_by": "", "label": ""},
        "rented": BACKEND | {"model": "ollama:qwen3.5:9b", "hosted_by": "Example GPU Ltd"},
    }
    result = all_backends()
    assert result["gemini"].operator == "Google"
    assert result["ours"].operator == "self"
    assert result["rented"].operator == "Example GPU Ltd"
    # The model name may contain colons.
    assert result["ours"].model_name == result["ours"].label == "qwen3.5:9b"


def test_the_key_is_not_in_the_representation(backends):
    assert "secret-key" not in repr(all_backends())


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"model": "gemini"}, "ASSISTANT_BAD_MODEL"),
        ({"model": "unknown:model"}, "ASSISTANT_BAD_MODEL"),
        ({"base_url": ""}, "ASSISTANT_BAD_BASE_URL"),
        ({"hosted_by": ""}, "ASSISTANT_BAD_HOSTED_BY"),
        ({"access": "everyone"}, "ASSISTANT_BAD_ACCESS"),
        ({"context": 4000}, "ASSISTANT_BAD_CONTEXT"),
    ],
)
def test_configuration_errors_name_the_variable(settings, change, message):
    settings.ASSISTANT_BACKENDS = {"bad": BACKEND | change}
    with pytest.raises(ImproperlyConfigured, match=message):
        all_backends()


@pytest.mark.parametrize(
    ("model", "hosted_by"),
    [
        ("google:gemini-2.5-flash", ""),
        ("anthropic:some-model", ""),
        ("openai:some-model", ""),
        ("ollama:qwen3.5:9b", ""),
        ("compatible:some-model", "self"),
    ],
)
def test_every_provider_builds_a_model(settings, model, hosted_by):
    settings.ASSISTANT_BACKENDS = {"x": BACKEND | {"model": model, "hosted_by": hosted_by}}
    backend = all_backends()["x"]
    assert backend.build_model().model_name == model.partition(":")[2]
