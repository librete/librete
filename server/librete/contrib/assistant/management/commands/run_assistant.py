import logging
import os
import signal
import threading
import time
from pathlib import Path

from django.core.management.base import BaseCommand
from django.db import close_old_connections, connection

from librete.contrib.assistant.backends import all_backends
from librete.contrib.assistant.runner import requeue, run_next
from librete.contrib.assistant.services import fail_stale_runs, schedule_reviews

logger = logging.getLogger("librete.contrib.assistant")

HOUSEKEEPING_INTERVAL = 30
# Docker kills the container 10 s after SIGTERM; unfinished runs go back in the queue first.
STOP_TIMEOUT = 5


def work(backend, stop, interval, running):
    """One worker thread: carry out the backend's queued runs until `stop` is set."""
    thread = threading.get_ident()
    while not stop.is_set():
        close_old_connections()
        try:
            busy = run_next(backend, on_claim=lambda run: running.update({thread: run}))
        except Exception as error:
            # e.g. the database is restarting. The message could quote a user's data.
            logger.error("Assistant worker error: %s", type(error).__name__)
            busy = None
        finally:
            running.pop(thread, None)
        if busy is None:
            stop.wait(interval)
    connection.close()


def run_forever(stop, interval, heartbeat=None):
    """Work until `stop` is set. Returns whether runs had to be cut off (and requeued)."""
    running = {}
    threads = [
        threading.Thread(target=work, args=(backend, stop, interval, running), daemon=True)
        for backend in all_backends().values()
        for _ in range(backend.concurrency)
    ]
    for thread in threads:
        thread.start()
    while not stop.is_set():
        close_old_connections()
        try:
            fail_stale_runs()
            schedule_reviews()
        except Exception as error:
            logger.error("Assistant housekeeping failed: %s", type(error).__name__)
        else:
            if heartbeat:
                Path(heartbeat).touch()
        stop.wait(HOUSEKEEPING_INTERVAL)
    deadline = time.monotonic() + STOP_TIMEOUT
    for thread in threads:
        thread.join(max(0, deadline - time.monotonic()))
    unfinished = list(running.values())
    for run in unfinished:
        requeue(run)
    return bool(unfinished)


class Command(BaseCommand):
    help = (
        "Carry out queued assistant requests. Every backend gets its own threads "
        "(ASSISTANT_<NAME>_CONCURRENCY). Use --loop to keep running (worker)."
    )

    def add_arguments(self, parser):
        parser.add_argument("--loop", action="store_true", help="Run until stopped.")
        parser.add_argument(
            "--interval", type=float, default=1, help="Seconds between looks at an empty queue."
        )
        parser.add_argument(
            "--heartbeat", help="File touched while the worker is healthy, with --loop."
        )

    def handle(self, *args, loop=False, interval=1, heartbeat=None, **options):
        if not loop:
            fail_stale_runs()
            schedule_reviews()
            for backend in all_backends().values():
                while run_next(backend):
                    pass
            return
        stop = threading.Event()
        # The worker runs as PID 1 in Docker, which ignores SIGTERM without a handler.
        for signum in (signal.SIGTERM, signal.SIGINT):
            signal.signal(signum, lambda *_: stop.set())
        logger.info("Assistant worker started (%s)", ", ".join(all_backends()) or "no backends")
        unfinished = run_forever(stop, interval, heartbeat)
        logger.info("Assistant worker stopped")
        if unfinished:
            # A normal exit would wait for the open requests, longer than Docker does.
            logging.shutdown()
            os._exit(0)
