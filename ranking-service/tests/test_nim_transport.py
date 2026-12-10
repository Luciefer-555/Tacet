import os
import sys
if os.environ.get("NODE_ENV") != "test":
    raise RuntimeError("Ranking test fixtures are available only when NODE_ENV=test.")
import threading
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from nim_transport import RateLimitedTransport, nim_http_client, rate_limit_settings

REQUEST = httpx.Request("POST", "https://integrate.api.nvidia.com/v1/chat/completions")


class VirtualClock:
    """A clock the test advances itself, so pacing 100 requests takes no real time."""

    def __init__(self):
        self.now = 1000.0
        self.slept = []

    def monotonic(self):
        return self.now

    def sleep(self, seconds):
        assert seconds >= 0
        self.slept.append(seconds)
        self.now += seconds


def ok_handler(_request):
    return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}}]})


def counting_handler(counter):
    def handle(request):
        counter.append(request)
        return ok_handler(request)
    return handle


def test_a_hundred_requests_never_exceed_the_rate_limit_in_any_minute():
    clock = VirtualClock()
    sent = []

    def handle(request):
        sent.append(clock.now)
        return ok_handler(request)

    transport = RateLimitedTransport(
        httpx.MockTransport(handle),
        per_minute=40,
        max_concurrency=4,
        sleep=clock.sleep,
        monotonic=clock.monotonic,
    )

    for _ in range(100):
        response = transport.handle_request(REQUEST)
        assert response.status_code == 200

    assert len(sent) == 100, "every request must go out; none may be dropped"

    # No 60-second window may hold more than the limit.
    for index, start in enumerate(sent):
        in_window = [moment for moment in sent[index:] if moment < start + 60]
        assert len(in_window) <= 40, f"{len(in_window)} requests in the minute from {start}"

    # And it must not be slower than it has to be: 100 at 40/minute is ~1.5 minutes.
    assert sent[-1] - sent[0] < 180, "pacing is far slower than the limit requires"


def test_a_hundred_queued_submissions_drain_within_the_limit():
    """The real unit of work is a submission, and one costs several model calls
    (four with today's panel, measured in tools/measure_model_calls.py). A class
    of 100 submissions must drain without ever breaking the minute limit."""
    clock = VirtualClock()
    sent = []
    calls_per_submission = 4

    transport = RateLimitedTransport(
        httpx.MockTransport(lambda request: (sent.append(clock.now), ok_handler(request))[1]),
        per_minute=40,
        max_concurrency=4,
        sleep=clock.sleep,
        monotonic=clock.monotonic,
    )

    for _ in range(100):
        for _ in range(calls_per_submission):
            assert transport.handle_request(REQUEST).status_code == 200

    assert len(sent) == 400, "all 100 submissions were ranked; none was dropped"
    assert transport.calls_made == 400

    for index, start in enumerate(sent):
        in_window = [moment for moment in sent[index:] if moment < start + 60]
        assert len(in_window) <= 40, f"{len(in_window)} requests in the minute from {start}"

    # 400 calls at 40 a minute is ten minutes of pacing, not more.
    assert (sent[-1] - sent[0]) / 60 < 12


def test_the_limit_is_configurable_from_the_environment(monkeypatch):
    monkeypatch.setenv("NIM_RATE_LIMIT_PER_MINUTE", "12")
    monkeypatch.setenv("NIM_MAX_CONCURRENCY", "3")
    settings = rate_limit_settings()
    assert settings["per_minute"] == 12
    assert settings["max_concurrency"] == 3

    monkeypatch.setenv("NIM_RATE_LIMIT_PER_MINUTE", "nonsense")
    monkeypatch.delenv("NIM_MAX_CONCURRENCY", raising=False)
    fallback = rate_limit_settings()
    assert fallback["per_minute"] == 40, "a bad value falls back to the free tier's limit"
    assert fallback["max_concurrency"] >= 1


def test_no_more_than_the_concurrency_limit_are_in_flight_at_once():
    live = {"now": 0, "peak": 0}
    guard = threading.Lock()
    release = threading.Event()

    def handle(request):
        with guard:
            live["now"] += 1
            live["peak"] = max(live["peak"], live["now"])
        release.wait(2)
        with guard:
            live["now"] -= 1
        return ok_handler(request)

    transport = RateLimitedTransport(
        httpx.MockTransport(handle),
        per_minute=600,
        max_concurrency=3,
    )

    threads = [threading.Thread(target=lambda: transport.handle_request(REQUEST)) for _ in range(12)]
    for thread in threads:
        thread.start()
    # Let them pile up against the semaphore before any may finish.
    threading.Event().wait(0.3)
    release.set()
    for thread in threads:
        thread.join(5)

    assert live["peak"] <= 3, f"{live['peak']} requests were in flight at once"


def test_a_429_is_retried_with_growing_backoff_and_then_succeeds():
    clock = VirtualClock()
    attempts = []

    def handle(request):
        attempts.append(clock.now)
        if len(attempts) <= 3:
            return httpx.Response(429, json={"detail": "Too many requests"})
        return ok_handler(request)

    transport = RateLimitedTransport(
        httpx.MockTransport(handle),
        per_minute=600,
        max_concurrency=4,
        base_backoff_seconds=1,
        sleep=clock.sleep,
        monotonic=clock.monotonic,
    )

    response = transport.handle_request(REQUEST)
    assert response.status_code == 200
    assert len(attempts) == 4

    backoffs = clock.slept
    assert len(backoffs) >= 3
    assert backoffs[1] > backoffs[0], "the wait must grow between attempts"
    assert backoffs[2] > backoffs[1]


def test_a_retry_after_header_is_honoured():
    clock = VirtualClock()
    attempts = []

    def handle(request):
        attempts.append(1)
        if len(attempts) == 1:
            return httpx.Response(429, headers={"Retry-After": "7"})
        return ok_handler(request)

    transport = RateLimitedTransport(
        httpx.MockTransport(handle),
        per_minute=600,
        max_concurrency=4,
        base_backoff_seconds=1,
        sleep=clock.sleep,
        monotonic=clock.monotonic,
    )

    assert transport.handle_request(REQUEST).status_code == 200
    assert 7 in clock.slept, f"waited {clock.slept} instead of the 7 seconds asked for"


def test_retries_are_bounded_and_the_429_is_returned_rather_than_raised():
    clock = VirtualClock()
    attempts = []

    def handle(request):
        attempts.append(1)
        return httpx.Response(429)

    transport = RateLimitedTransport(
        httpx.MockTransport(handle),
        per_minute=600,
        max_concurrency=4,
        max_retries=3,
        base_backoff_seconds=1,
        sleep=clock.sleep,
        monotonic=clock.monotonic,
    )

    response = transport.handle_request(REQUEST)
    assert response.status_code == 429, "the caller is told, rather than left with an exception"
    assert len(attempts) == 4, "one attempt plus three retries"


def test_the_backoff_is_capped_so_a_long_outage_does_not_wait_for_ever():
    clock = VirtualClock()

    transport = RateLimitedTransport(
        httpx.MockTransport(lambda request: httpx.Response(429)),
        per_minute=600,
        max_concurrency=4,
        max_retries=8,
        base_backoff_seconds=1,
        max_backoff_seconds=20,
        sleep=clock.sleep,
        monotonic=clock.monotonic,
    )

    transport.handle_request(REQUEST)
    assert max(clock.slept) <= 20


def test_a_500_is_not_retried_as_though_it_were_a_rate_limit():
    clock = VirtualClock()
    attempts = []

    def handle(request):
        attempts.append(1)
        return httpx.Response(500)

    transport = RateLimitedTransport(
        httpx.MockTransport(handle),
        per_minute=600,
        max_concurrency=4,
        sleep=clock.sleep,
        monotonic=clock.monotonic,
    )

    assert transport.handle_request(REQUEST).status_code == 500
    assert len(attempts) == 1, "only a 429 is a rate limit"


def test_it_counts_the_model_calls_that_pass_through_it():
    calls = []
    transport = RateLimitedTransport(
        httpx.MockTransport(counting_handler(calls)),
        per_minute=600,
        max_concurrency=4,
    )
    for _ in range(5):
        transport.handle_request(REQUEST)
    assert transport.calls_made == 5
    assert len(calls) == 5


def test_the_client_survives_the_deepcopy_autogen_does_on_every_agent():
    """AutoGen deepcopies llm_config per agent. A plain httpx.Client raises
    there, and a copy would be a second rate limiter, which is worse."""
    import copy

    client = nim_http_client(transport=RateLimitedTransport(httpx.MockTransport(ok_handler)))
    assert copy.deepcopy({"http_client": client})["http_client"] is client
    assert copy.copy(client) is client
