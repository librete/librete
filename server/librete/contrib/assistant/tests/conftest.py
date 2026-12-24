import pytest
from pydantic_ai import models
from pydantic_ai.messages import ModelResponse, ToolCallPart, UserPromptPart
from pydantic_ai.models.function import FunctionModel

from librete.contrib.assistant.backends import Backend
from librete.contrib.assistant.models import AssistantSettings

BACKEND = {
    "model": "compatible:fake",
    "api_key": "secret-key",
    "base_url": "http://ai.invalid/v1",
    "hosted_by": "self",
    "label": "Fake",
    "access": "all",
    "context": 16_000,
    "concurrency": 1,
    "timeout": 300,
    "daily_runs": 0,
}


@pytest.fixture(autouse=True)
def _no_real_requests(monkeypatch):
    monkeypatch.setattr(models, "ALLOW_MODEL_REQUESTS", False)


@pytest.fixture
def backends(settings):
    """Two services: `fake` for everybody (run by us), `cloud` for selected users."""
    settings.ASSISTANT_BACKENDS = {
        "fake": BACKEND,
        "cloud": BACKEND
        | {"model": "google:gemini", "hosted_by": "", "label": "Cloud", "access": "selected"},
    }
    return settings.ASSISTANT_BACKENDS


@pytest.fixture
def enabled(user, backends):
    return AssistantSettings.objects.create(
        user=user, enabled=True, backend="fake", consent_operator="self"
    )


class FakeModel:
    """Answers with the given steps in turn: a dict is the final answer, a (tool name,
    arguments) tuple a tool call, an exception is raised. Records what the model was sent."""

    def __init__(self):
        self.steps = []
        self.requests = []
        self.tools = []  # names of the tools offered with each request

    def __call__(self, messages, info):
        self.requests.append(messages)
        self.tools.append([tool.name for tool in info.function_tools])
        step = self.steps.pop(0)
        if isinstance(step, Exception):
            raise step
        if isinstance(step, dict):
            step = (info.output_tools[0].name, step)
        return ModelResponse(parts=[ToolCallPart(*step)])

    @property
    def prompt(self):
        parts = self.requests[0][0].parts
        return next(part.content for part in parts if isinstance(part, UserPromptPart))


@pytest.fixture
def model(monkeypatch):
    fake = FakeModel()
    monkeypatch.setattr(Backend, "build_model", lambda self: FunctionModel(fake))
    return fake
