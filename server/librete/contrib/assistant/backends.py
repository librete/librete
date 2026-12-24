"""The AI backends the admin configured (`ASSISTANT_BACKENDS`) and who may use them.

A backend is a named model on some server: `ASSISTANT_QWEN_MODEL=ollama:qwen3.5:9b` with
`ASSISTANT_QWEN_BASE_URL=...` is the backend `qwen`. Users only ever see its name, label and
who operates it.
"""

from dataclasses import dataclass, field

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured

SELF = "self"
ALL, SELECTED = "all", "selected"
# Who receives the data, unless `HOSTED_BY` says otherwise. An OpenAI-compatible server can
# be anyone's, so there it has to be configured.
OPERATORS = {"google": "Google", "anthropic": "Anthropic", "openai": "OpenAI", "ollama": SELF}
# Less leaves no room for the user's items next to the instructions and the answer.
MIN_CONTEXT = 8000
PROVIDERS = {*OPERATORS, "compatible"}


@dataclass(frozen=True)
class Backend:
    name: str
    model: str
    operator: str
    label: str
    access: str = SELECTED
    # Never shown when a backend is printed or logged.
    api_key: str = field(default="", repr=False)
    base_url: str = ""
    context: int = 16_000
    concurrency: int = 1
    timeout: int = 300
    daily_runs: int = 0

    @property
    def provider(self):
        return self.model.partition(":")[0]

    @property
    def model_name(self):
        return self.model.partition(":")[2]

    def build_model(self):
        # Imported here: the provider SDKs are slow to load and only the worker needs them.
        key, url = self.api_key or None, self.base_url or None
        if self.provider == "google":
            from pydantic_ai.models.google import GoogleModel
            from pydantic_ai.providers.google import GoogleProvider

            return GoogleModel(self.model_name, provider=GoogleProvider(api_key=key))
        if self.provider == "anthropic":
            from pydantic_ai.models.anthropic import AnthropicModel
            from pydantic_ai.providers.anthropic import AnthropicProvider

            return AnthropicModel(self.model_name, provider=AnthropicProvider(api_key=key))
        if self.provider == "openai":
            from pydantic_ai.models.openai import OpenAIChatModel
            from pydantic_ai.providers.openai import OpenAIProvider

            return OpenAIChatModel(self.model_name, provider=OpenAIProvider(api_key=key))
        if self.provider == "ollama":
            from pydantic_ai.models.ollama import OllamaModel
            from pydantic_ai.providers.ollama import OllamaProvider

            provider = OllamaProvider(base_url=url, api_key=key)
            return OllamaModel(self.model_name, provider=provider)
        from pydantic_ai.models.openai import OpenAIChatModel
        from pydantic_ai.providers.openai_compatible import OpenAICompatibleProvider

        # The SDK insists on a key; servers without authentication ignore it.
        provider = OpenAICompatibleProvider(self.name, base_url=url, api_key=key or "none")
        return OpenAIChatModel(self.model_name, provider=provider)


def _backend(name, config):
    def fail(message):
        raise ImproperlyConfigured(f"ASSISTANT_{name.upper()}_{message}")

    config = dict(config)
    provider, _, model_name = config["model"].partition(":")
    if provider not in PROVIDERS or not model_name:
        fail(f"MODEL must be <provider>:<model>, with one of {', '.join(sorted(PROVIDERS))}.")
    if provider in ("ollama", "compatible") and not config["base_url"]:
        fail(f"BASE_URL is required for {provider}: models.")
    operator = config.pop("hosted_by") or OPERATORS.get(provider)
    if not operator:
        fail('HOSTED_BY is required for compatible: models: "self" or the company\'s name.')
    if config["access"] not in (ALL, SELECTED):
        fail(f"ACCESS must be {ALL} or {SELECTED}.")
    if config["context"] < MIN_CONTEXT:
        fail(f"CONTEXT must be at least {MIN_CONTEXT} tokens.")
    label = config.pop("label") or model_name
    return Backend(name=name, operator=operator, label=label, **config)


def all_backends():
    """{name: Backend} in the configured order."""
    return {name: _backend(name, cfg) for name, cfg in settings.ASSISTANT_BACKENDS.items()}


def available_backends(user):
    """The backends this user may choose, in the configured order."""
    from .models import AssistantAccess

    backends = all_backends()
    if not backends:
        return {}
    granted = set(AssistantAccess.objects.filter(user=user).values_list("backend", flat=True))
    return {
        name: backend
        for name, backend in backends.items()
        if backend.access == ALL or name in granted
    }
