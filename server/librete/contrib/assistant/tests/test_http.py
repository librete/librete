"""Runs against a local server that speaks the OpenAI-compatible API like Ollama or vLLM."""

import json
import threading
import time
from contextlib import suppress
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from pydantic_ai import models

from librete.contrib.assistant.backends import all_backends
from librete.contrib.assistant.models import Run
from librete.contrib.assistant.runner import run_next
from librete.contrib.assistant.services import start_run

pytestmark = pytest.mark.django_db


def completion(name, arguments):
    call = {"name": name, "arguments": json.dumps(arguments)}
    message = {
        "role": "assistant",
        "content": None,
        "tool_calls": [{"id": "1", "type": "function", "function": call}],
    }
    return {
        "id": "1",
        "object": "chat.completion",
        "created": 1,
        "model": "fake",
        "choices": [{"index": 0, "finish_reason": "tool_calls", "message": message}],
        "usage": {"prompt_tokens": 100, "completion_tokens": 20, "total_tokens": 120},
    }


@pytest.fixture
def ai_server(backends, enabled, monkeypatch):
    monkeypatch.setattr(models, "ALLOW_MODEL_REQUESTS", True)

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            server.requests.append((self.path, self.headers, json.loads(body)))
            time.sleep(server.delay)
            data = json.dumps(server.body).encode()
            self.send_response(server.status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            with suppress(BrokenPipeError, ConnectionResetError):
                self.wfile.write(data)

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    server.requests, server.status, server.body, server.delay = [], 200, {}, 0
    threading.Thread(target=server.serve_forever, daemon=True).start()
    backends["fake"] = backends["fake"] | {"base_url": f"http://127.0.0.1:{server.server_port}/v1"}
    yield server
    server.shutdown()
    server.server_close()


def ask(user):
    run = start_run(user, Run.Kind.CHAT, "Hi")
    run_next(all_backends()["fake"])
    run.refresh_from_db()
    return run


@pytest.mark.parametrize("model", ["compatible:fake", "ollama:fake"])
def test_an_answer(ai_server, backends, user, model):
    backends["fake"] = backends["fake"] | {"model": model}
    ai_server.body = completion("final_result", {"reply": "Hello"})
    run = ask(user)
    assert (run.status, run.error) == ("done", "")
    assert run.messages.last().text == "Hello"
    assert (run.input_tokens, run.output_tokens) == (100, 20)
    [(path, headers, body)] = ai_server.requests
    assert path == "/v1/chat/completions"
    assert headers["Authorization"] == "Bearer secret-key"
    assert body["model"] == "fake"
    assert {tool["function"]["name"] for tool in body["tools"]} == {
        "search_items",
        "read_item",
        "final_result",
    }
    assert user.email not in json.dumps(body)


@pytest.mark.parametrize(
    ("status", "code"),
    [
        (400, "configuration"),
        (401, "configuration"),
        (404, "configuration"),
        (429, "quota"),
        (500, "unavailable"),
        (503, "unavailable"),
    ],
)
def test_http_errors(ai_server, user, status, code):
    ai_server.status = status
    ai_server.body = {"error": {"message": "No", "type": "error", "code": None}}
    assert ask(user).error == code


def test_unreachable(ai_server, backends, user):
    backends["fake"] = backends["fake"] | {"base_url": "http://127.0.0.1:9/v1"}
    assert ask(user).error == "unavailable"


def test_a_slow_answer_times_out(ai_server, backends, user):
    backends["fake"] = backends["fake"] | {"timeout": 1}
    ai_server.delay = 2
    ai_server.body = completion("final_result", {"reply": "Too late"})
    assert ask(user).error == "timeout"
