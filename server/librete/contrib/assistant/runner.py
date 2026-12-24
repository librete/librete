"""Carrying out queued runs: ask the model, check its answer, save it."""

import asyncio
import logging
import time
import traceback

from django.db import connection, transaction
from django.utils import timezone
from pydantic_ai import exceptions as ai
from pydantic_ai.usage import RunUsage, UsageLimits

from .agent import REVIEW, ChatAnswer, ReviewAnswer, agent
from .context import build_prompt, load_snapshot, output_tokens
from .models import AssistantSettings, Fact, Message, Proposal, Run
from .nudges import push_nudge
from .proposals import check_all
from .services import usable_backend

logger = logging.getLogger(__name__)

# Per run, including the corrections; a normal answer takes one to three requests.
LIMITS = UsageLimits(request_limit=10, tool_calls_limit=15)
MAX_NEW_FACTS = 5
MAX_FACTS = 100
MAX_REVIEW_ITEMS = 6
MAX_NUDGE_LENGTH = 200
# Not worth starting a correction with less time left than this (seconds).
MIN_CORRECTION_TIME = 10


class NotAllowed(Exception):
    """The user turned the assistant off, or changed the backend, while the run waited."""


# The first match counts, so subclasses come before their bases.
ERRORS = (
    ((ai.ModelRateLimitError, ai.ModelQuotaExceededError), Run.Error.QUOTA),
    ((ai.ModelAuthenticationError, ai.ModelNotFoundError), Run.Error.CONFIGURATION),
    ((ai.RunTimedOut, ai.ModelTimeoutError, TimeoutError), Run.Error.TIMEOUT),
    (
        (
            ai.ModelConnectionError,
            ai.ModelUnavailableError,
            ai.ModelOverloadedError,
            ai.ModelServerError,
            NotAllowed,
        ),
        Run.Error.UNAVAILABLE,
    ),
    ((ai.ModelAPIError, ai.UserError), Run.Error.CONFIGURATION),
    ((ai.AgentRunError,), Run.Error.ANSWER),
)


def claim(backend, pk=None):
    """Take the next queued run of the backend: chats first, somebody is waiting for them."""
    only = {} if pk is None else {"pk": pk}
    with transaction.atomic():
        run = (
            Run.objects.select_for_update(
                skip_locked=connection.features.has_select_for_update_skip_locked
            )
            .filter(status=Run.Status.QUEUED, backend=backend.name, **only)
            .order_by("kind", "created_at")  # "chat" < "review"
            .first()
        )
        if run is not None:
            run.status = Run.Status.RUNNING
            run.started_at = timezone.now()
            run.save(update_fields=["status", "started_at"])
        return run


def run_next(backend, pk=None, on_claim=None):
    """Carry out the next queued run (or the given one). Returns None if there is none."""
    run = claim(backend, pk)
    if run is None:
        return None
    if on_claim:
        on_claim(run)
    usage = RunUsage()
    try:
        save = _answer(run, backend, usage)
    except Exception as error:
        code = next((code for types, code in ERRORS if isinstance(error, types)), None)
        _log_failure(run, error, expected=code is not None)
        code = code or Run.Error.UNAVAILABLE
        save, status = None, Run.Status.FAILED
    else:
        code, status = "", Run.Status.DONE
    saved = _finish(run, status, code, usage, save)
    if saved and saved.scheduled and saved.result and saved.result["nudge"]:
        push_nudge(saved)
    return run


def requeue(run):
    """Put back a run that a stopping worker couldn't finish."""
    Run.objects.filter(pk=run.pk, status=Run.Status.RUNNING, started_at=run.started_at).update(
        status=Run.Status.QUEUED, started_at=None
    )


def _log_failure(run, error, expected):
    # Never the message or the exception chain: they can quote prompts and answers.
    status = getattr(error, "status_code", None)
    logger.error("Assistant run %s failed: %s %s", run.pk, type(error).__name__, status or "")
    if not expected:
        logger.error("".join(traceback.format_tb(error.__traceback__)))


def _finish(run, status, error, usage, save):
    """The saved run, or None if it isn't ours any more."""
    with transaction.atomic():
        current = (
            Run.objects.select_for_update()
            .filter(pk=run.pk, status=Run.Status.RUNNING, started_at=run.started_at)
            .first()
        )
        if current is None:  # given up as stale, requeued, or the account was deleted
            return None
        current.status = status
        current.error = error
        current.input_tokens = usage.input_tokens or 0
        current.output_tokens = usage.output_tokens or 0
        current.finished_at = timezone.now()
        if save:
            save(current)
        current.save()
        return current


def _answer(run, backend, usage):
    """Ask the model. Returns a function that saves the answer inside `_finish`."""
    assistant_settings = AssistantSettings.objects.select_related("user").get(user=run.user_id)
    user = assistant_settings.user
    if usable_backend(assistant_settings) != backend:
        raise NotAllowed
    chat = run.kind == Run.Kind.CHAT
    question = _question(run) if chat else REVIEW
    snapshot = load_snapshot(user, assistant_settings, run)
    answer, proposals = ask(
        backend, user, snapshot, question, ChatAnswer if chat else ReviewAnswer, usage
    )

    def save(current):
        if chat:
            # Cleared while the model was answering: the user wants none of it kept.
            if not current.messages.exists():
                return
            Message.objects.create(
                user=user, run=current, role=Message.Role.ASSISTANT, text=answer.reply
            )
            _save_facts(current, answer.facts, snapshot)
        else:
            current.result = _review_result(answer, snapshot)
        for proposal in proposals:
            Proposal.objects.create(user=user, run=current, **vars(proposal))

    return save


def _question(run):
    message = run.messages.filter(role=Message.Role.USER).first()
    if message is None:  # cleared before the run started
        raise NotAllowed
    return message.text


def ask(backend, user, snapshot, question, answer_type, usage):
    """(answer, checked proposals). Invalid suggestions are sent back once, then dropped."""
    deadline = time.monotonic() + backend.timeout
    prompt = build_prompt(snapshot, question, backend.context)
    result = _request(backend, snapshot, answer_type, usage, deadline, prompt)
    answer = result.output
    proposals, errors = check_all(answer.suggestions, user, snapshot)
    if not errors or deadline - time.monotonic() < MIN_CORRECTION_TIME:
        return answer, proposals
    correction = (
        "Some suggestions are invalid:\n"
        + "\n".join(errors)
        + "\nGive the complete answer again with these corrected or left out."
    )
    try:
        result = _request(
            backend,
            snapshot,
            answer_type,
            usage,
            deadline,
            correction,
            message_history=result.all_messages(),
        )
    except ai.AgentRunError:
        return answer, proposals
    return result.output, check_all(result.output.suggestions, user, snapshot)[0]


def _request(backend, snapshot, answer_type, usage, deadline, prompt, **kwargs):
    async def run():
        # A new model each time: its HTTP client belongs to this event loop.
        async with backend.build_model() as model:
            return await agent.run(
                prompt,
                model=model,
                deps=snapshot,
                output_type=answer_type,
                usage=usage,
                usage_limits=LIMITS,
                model_settings={
                    "max_tokens": output_tokens(backend.context),
                    "timeout": backend.timeout,
                },
                timeout=max(1, deadline - time.monotonic()),
                **kwargs,
            )

    return asyncio.run(run())


def _review_result(answer, snapshot):
    items = []
    for item in answer.items[:MAX_REVIEW_ITEMS]:
        known = (item.type, item.id) in snapshot.items
        items.append(
            {
                "text": item.text,
                "when": item.when,
                "type": item.type if known else None,
                "id": item.id if known else None,
            }
        )
    nudge = (answer.nudge or "").strip()[:MAX_NUDGE_LENGTH]
    return {"summary": answer.summary, "items": items, "nudge": nudge}


def _save_facts(run, facts, snapshot):
    today = snapshot.now.date()
    room = MAX_FACTS - len(snapshot.facts)
    for new in facts[:MAX_NEW_FACTS]:
        replaced = None
        if new.replaces in snapshot.facts:
            replaced = Fact.objects.filter(
                user=run.user_id, pk=new.replaces, replaced_by=None
            ).first()
        text = new.text.strip()[: Fact._meta.get_field("text").max_length]
        if not text or (replaced is None and room <= 0):
            continue
        as_of = min(new.as_of or today, today)
        fact = Fact.objects.create(user=run.user, run=run, text=text, as_of=as_of)
        if replaced is None:
            room -= 1
        else:
            replaced.replaced_by = fact
            replaced.save(update_fields=["replaced_by"])
