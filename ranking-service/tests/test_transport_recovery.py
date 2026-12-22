"""A failed model call must not leave anything behind that blocks later calls.

Live, after one judge call ran into the read timeout, every later call in the
same process failed at once without sending a request. These tests drive the
real network path (httpx.HTTPTransport, a real socket) against a local fake NIM
that can hang, then check that the calls after it still go out and answer.
"""

import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("NVIDIA_API_KEY", "test-only-dummy-key")

import agents
import nim_transport
from nim_transport import RateLimitedTransport, SharedHttpClient

PROBLEM = {"title": "ReLU", "description": "Apply ReLU.", "problemFormat": "coding", "language": "python"}
SUBMISSION = {"id": "s", "language": "python", "code": "print(1)", "testResults": [{"passed": True, "hidden": False}]}


class FakeNim:
    """A local chat-completions endpoint. `hang` holds the next n requests for `hang_seconds`."""

    def __init__(self):
        self.received = 0
        self.hang = 0
        self.hang_seconds = 3.0
        self.lock = threading.Lock()
        fake = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"  # keep-alive, as NIM does

            def log_message(self, *args):
                pass

            def do_POST(self):
                self.rfile.read(int(self.headers.get("content-length", 0)))
                with fake.lock:
                    fake.received += 1
                    count = fake.received
                    hang = fake.hang > 0
                    if hang:
                        fake.hang -= 1
                if hang:
                    time.sleep(fake.hang_seconds)
                body = json.loads(self.body_for(count))
                data = json.dumps(body).encode()
                try:
                    self.send_response(200)
                    self.send_header("content-type", "application/json")
                    self.send_header("content-length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                except OSError:
                    pass

            def body_for(self, count):
                content = "TECHNICAL_SCORE: 70" if count % 2 else json.dumps({"finalScore": 70, "rationale": "r", "flags": []})
                return json.dumps({"id": "x", "object": "chat.completion", "created": 0, "model": "m",
                                   "choices": [{"index": 0, "finish_reason": "stop",
                                                "message": {"role": "assistant", "content": content}}],
                                   "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}})

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}/v1"

    def close(self):
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def nim(monkeypatch):
    monkeypatch.setenv("RANKING_PANEL", "lean")
    monkeypatch.setenv("RANKING_JUDGE_SAMPLES", "1")
    fake = FakeNim()
    monkeypatch.setattr(agents, "NVIDIA_BASE_URL", fake.url)
    monkeypatch.setattr(agents, "_NIM_TRANSPORT", None)
    monkeypatch.setattr(agents, "_NIM_CLIENT", None)
    monkeypatch.setattr(nim_transport, "DEFAULT_TIMEOUT_SECONDS", 1.0)
    yield fake
    fake.close()


def chat(client):
    return client.post(agents.NVIDIA_BASE_URL + "/chat/completions",
                       json={"model": "m", "messages": [{"role": "user", "content": "hi"}]})


def test_calls_after_a_read_timeout_still_go_out_and_answer(nim):
    client = agents.nim_shared_client()
    client.timeout = httpx.Timeout(1.0)
    nim.hang = 1
    with pytest.raises(httpx.ReadTimeout):
        chat(client)
    before = nim.received
    for _ in range(3):
        assert chat(agents.nim_shared_client()).status_code == 200
    assert nim.received == before + 3


def test_scoring_after_a_timed_out_judge_call_still_works(nim):
    agents.nim_shared_client().timeout = httpx.Timeout(1.0)
    nim.hang = 1
    nim.received = 1  # the hung request is the judge's (even count)
    first = agents.score_submission(PROBLEM, SUBMISSION, [])
    assert "TimeoutError" in first["failures"]
    for _ in range(3):
        result = agents.score_submission(PROBLEM, SUBMISSION, [])
        assert result["status"] == "scored" and result["failures"] == []


def test_a_worker_abandoned_mid_call_gives_its_slot_back_when_its_call_times_out(nim):
    # A thread given up on while its call hangs keeps its concurrency slot only
    # until that call's own read timeout; then every slot is free again.
    client = agents.nim_shared_client()
    client.timeout = httpx.Timeout(2.0)
    transport = agents.nim_shared_transport()
    nim.hang, nim.hang_seconds = 6, 8.0
    abandoned = [threading.Thread(target=lambda: pytest.raises(httpx.ReadTimeout, chat, client), daemon=True)
                 for _ in range(6)]  # as many as the concurrency limit
    for thread in abandoned:
        thread.start()
    time.sleep(0.5)
    started = time.monotonic()
    assert chat(agents.nim_shared_client()).status_code == 200
    assert time.monotonic() - started < 2.0 + 1.5, "waits for a timed-out slot, not for the hung reply"
    for thread in abandoned:
        thread.join(5)
    held = [transport._semaphore.acquire(blocking=False) for _ in range(6)]
    assert all(held), "no slot is left held after the abandoned calls ended"
    for _ in held:
        transport._semaphore.release()


# ------------------------------------------- a failed client or pool is replaced

class FlakyNetwork(httpx.BaseTransport):
    """A network transport that raises its scripted error once, then answers."""

    built = []

    def __init__(self, error=None):
        self.error = error
        self.closed = False
        FlakyNetwork.built.append(self)

    def handle_request(self, request):
        if self.error is not None:
            error, self.error = self.error, None
            raise error
        return httpx.Response(200, json={"ok": True})

    def close(self):
        self.closed = True


@pytest.mark.parametrize("error", [httpx.ReadTimeout("slow"), httpx.ConnectError("refused"),
                                   httpx.RemoteProtocolError("dropped")])
def test_a_pool_that_raised_a_timeout_or_connection_error_is_replaced_for_the_next_call(error):
    FlakyNetwork.built = []
    errors = [error]
    network = nim_transport.FreshPoolOnError(lambda: FlakyNetwork(errors.pop() if errors else None))
    client = SharedHttpClient(transport=RateLimitedTransport(network, per_minute=1000, max_retries=0))
    with pytest.raises(type(error)):
        client.get("http://nim.test/v1/models")
    assert client.get("http://nim.test/v1/models").status_code == 200
    assert len(FlakyNetwork.built) == 2, "the next call went out on a fresh pool"
    assert network.replaced == 1


def test_a_pool_is_kept_when_the_call_answered_even_with_an_error_status():
    FlakyNetwork.built = []
    network = nim_transport.FreshPoolOnError(FlakyNetwork)
    client = SharedHttpClient(transport=RateLimitedTransport(network, per_minute=1000, max_retries=0))
    for _ in range(3):
        client.get("http://nim.test/v1/models")
    assert len(FlakyNetwork.built) == 1 and network.replaced == 0


def test_the_service_transport_replaces_its_pool_after_a_real_read_timeout(nim):
    client = agents.nim_shared_client()
    client.timeout = httpx.Timeout(1.0)
    network = agents.nim_shared_transport()._inner
    assert isinstance(network, nim_transport.FreshPoolOnError)
    nim.hang = 1
    with pytest.raises(httpx.ReadTimeout):
        chat(client)
    assert network.replaced == 1
    assert chat(client).status_code == 200


def test_a_closed_shared_client_is_discarded_and_a_fresh_one_built(nim):
    first = agents.nim_shared_client()
    first.close()
    second = agents.nim_shared_client()
    assert second is not first and not second.is_closed
    assert chat(second).status_code == 200


def test_the_next_attempt_uses_a_fresh_client_when_the_last_one_was_closed(nim, monkeypatch):
    # Whatever closed it, a closed client must not fail every later attempt at
    # once without sending a request (the live failure's shape).
    original = agents._judge_once
    calls = {"n": 0}

    def judge_once(*args, config, **kwargs):
        calls["n"] += 1
        if calls["n"] == 1:
            config["config_list"][0]["http_client"].close()
            raise RuntimeError("Cannot send a request, as the client has been closed.")
        return original(*args, config=config, **kwargs)

    monkeypatch.setattr(agents, "_judge_once", judge_once)
    result = agents.score_submission(PROBLEM, SUBMISSION, [])
    assert result["status"] == "scored"
    assert result["failures"] == ["RuntimeError"]


# ------------------------------------------------ a 5xx is a counted transient error

class Statuses(httpx.BaseTransport):
    def __init__(self, statuses):
        self.statuses = list(statuses)

    def handle_request(self, request):
        return httpx.Response(self.statuses.pop(0), json={"error": "upstream"})


def test_a_5xx_answer_is_counted_and_logged_as_a_transient_error(capsys):
    transport = RateLimitedTransport(Statuses([502, 200, 503]), per_minute=1000, max_retries=0)
    client = SharedHttpClient(transport=transport)
    codes = [client.get("http://nim.test/v1/models").status_code for _ in range(3)]
    assert codes == [502, 200, 503], "a 5xx is handed back, not retried blindly"
    assert transport.server_errors == 2
    log = capsys.readouterr().out
    assert log.count("[nim] the model answered 5") == 2 and "transient" in log


class StreamBreaksNetwork(httpx.BaseTransport):
    """Answers a streamed chat call, then fails while the reply is being read."""

    built = []

    def __init__(self):
        StreamBreaksNetwork.built.append(self)
        self.calls = 0

    def handle_request(self, request):
        self.calls += 1
        if len(StreamBreaksNetwork.built) == 1:
            def broken():
                yield b'data: {"choices": [{"delta": {"reasoning_content": "thinking"}}]}\n\n'
                raise httpx.ReadTimeout("stalled mid-reply")
            return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=broken())
        return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}, "finish_reason": "stop"}]})


def test_a_pool_whose_streamed_reply_failed_mid_read_is_replaced_for_the_next_call():
    StreamBreaksNetwork.built = []
    network = nim_transport.FreshPoolOnError(StreamBreaksNetwork)
    client = SharedHttpClient(transport=RateLimitedTransport(network, per_minute=1000, max_retries=0, repeat_guard=True))
    body = {"model": "m", "messages": [{"role": "user", "content": "x"}]}
    with pytest.raises(httpx.ReadTimeout):
        client.post("http://nim.test/v1/chat/completions", json=body)
    assert client.post("http://nim.test/v1/chat/completions", json=body).status_code == 200
    assert len(StreamBreaksNetwork.built) == 2, "the next call went out on a fresh pool"
    assert network.replaced == 1
