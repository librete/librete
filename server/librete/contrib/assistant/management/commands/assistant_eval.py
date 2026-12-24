import time
import uuid

from django.core.management.base import BaseCommand, CommandError
from pydantic_ai.exceptions import AgentRunError
from pydantic_ai.usage import RunUsage

from librete.contrib.assistant.agent import REVIEW, ChatAnswer, ReviewAnswer
from librete.contrib.assistant.backends import all_backends
from librete.contrib.assistant.context import load_snapshot
from librete.contrib.assistant.evaluation import (
    NOW,
    SCENARIOS,
    TIME_ZONE,
    Outcome,
    create_items,
    in_language,
)
from librete.contrib.assistant.models import AssistantSettings
from librete.contrib.assistant.runner import ask
from librete.contrib.users.models import User


class Command(BaseCommand):
    help = (
        "Try a backend's model on invented data and print its answers. Sends real requests, "
        "which can be slow or cost money. Creates temporary users and deletes them."
    )

    def add_arguments(self, parser):
        parser.add_argument("--backend", required=True, help="A name from ASSISTANT_BACKENDS.")
        parser.add_argument("--language", choices=["en", "bg"], help="Default: both.")
        parser.add_argument("--scenario", help="Only this one.")

    def handle(self, *args, backend, language=None, scenario=None, **options):
        backends = all_backends()
        if backend not in backends:
            raise CommandError(f"Unknown backend. Configured: {', '.join(backends) or 'none'}.")
        scenarios = [s for s in SCENARIOS if scenario in (None, s.name)]
        if not scenarios:
            raise CommandError(f"Unknown scenario. Choose from: {_names()}.")
        languages = [language] if language else ["en", "bg"]
        failed = total = 0
        for lang in languages:
            for item in scenarios:
                total += 1
                failed += not self._run(backends[backend], item, lang)
        self.stdout.write(f"\n{total - failed} of {total} passed.")
        if failed:
            raise CommandError(f"{failed} failed.")

    def _run(self, backend, scenario, language):
        self.stdout.write(self.style.MIGRATE_HEADING(f"\n{scenario.name} ({language})"))
        user = User.objects.create(
            email=f"assistant-eval-{uuid.uuid4()}@example.invalid",
            language=language,
            time_zone=TIME_ZONE,
        )
        try:
            return self._judge(backend, scenario, language, user)
        finally:
            user.delete()

    def _judge(self, backend, scenario, language, user):
        tasks = create_items(scenario, user, language)
        snapshot = load_snapshot(user, AssistantSettings.objects.create(user=user), now=NOW)
        question = scenario.message[language] if scenario.message else REVIEW
        answer_type = ChatAnswer if scenario.message else ReviewAnswer
        usage, started = RunUsage(), time.monotonic()
        try:
            answer, proposals = ask(backend, user, snapshot, question, answer_type, usage)
        except AgentRunError as error:
            # Only invented data here, so the message may be shown.
            self.stdout.write(self.style.ERROR(f"  {type(error).__name__}: {error}"))
            return False
        if scenario.message:
            text, facts = answer.reply, [fact.text for fact in answer.facts]
        else:
            text, facts = "\n".join([answer.summary, *(i.text for i in answer.items)]), []
        self.stdout.write(f"  {text}".replace("\n", "\n  "))
        for proposal in proposals:
            target = f" (task {proposal.target_id})" if proposal.target_id else ""
            self.stdout.write(f"  > {proposal.action}{target}: {proposal.payload}")
        for fact in facts:
            self.stdout.write(f"  > remember: {fact}")
        self.stdout.write(
            f"  {time.monotonic() - started:.1f} s, {usage.requests} requests, "
            f"{usage.input_tokens} + {usage.output_tokens} tokens"
        )
        outcome = Outcome(text, proposals, facts, tasks)
        results = {name: check(outcome) for name, check in scenario.checks.items()}
        results["answers in the right language"] = in_language(text, language)
        for name, passed in results.items():
            style = self.style.SUCCESS if passed else self.style.ERROR
            self.stdout.write(style(f"  {'ok  ' if passed else 'FAIL'} {name}"))
        return all(results.values())


def _names():
    return ", ".join(scenario.name for scenario in SCENARIOS)
