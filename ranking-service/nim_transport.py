"""Rate limiting, concurrency and 429 backoff for every call to NVIDIA NIM.

The limit is on the whole service, not on one request, so it has to sit under
everything that talks to the model. AutoGen makes several model calls inside one
`initiate_chat` and never hands them to us individually, so wrapping the entry
points would not bound anything. The HTTP transport is the one place every call
really passes through, so that is where this sits: the OpenAI client is built
with an httpx client whose transport is this one.

Three things it does:

* **Paces** calls to a configured number per minute (`NIM_RATE_LIMIT_PER_MINUTE`,
  default 40, the free tier's documented ceiling). A token bucket over a sliding
  60-second window, so a burst cannot borrow from the next minute.
* **Bounds concurrency** (`NIM_MAX_CONCURRENCY`, default 6), so a large batch
  cannot open dozens of sockets at once.
* **Retries a 429** with exponential backoff, honouring `Retry-After` when the
  service sends one. Retries are bounded and capped; when they run out the 429
  is *returned*, not raised, so the caller decides what to do and nothing is
  lost. Only a 429 is retried — a 500 is a different problem and retrying it
  blindly would hide it.

Inside a ranking scope (`ranking_calls`, opened per submission by
agents.score_submission) two more rules apply, on that thread only:

* **A cut-off or empty reply is retried once.** NIM's reasoning model can loop
  until its token cap cuts it off (`finish_reason: "length"`, empty content).
  The retry is a fresh attempt: sampling is not repeatable on NIM even at
  temperature 0. A second unusable reply is handed back and the scope is
  marked `exhausted`, so the caller can report the submission as judge failed.
* **No call runs past the scope's deadline.** Each call's timeouts are cut to
  the time left, and a call or retry that cannot start in time raises
  `DeadlineReached` (and marks the scope), so a ranking job cannot overrun.

`sleep` and `monotonic` are injectable so a test can drive a hundred requests
through a virtual clock in milliseconds.
"""

from __future__ import annotations

import os
import threading
import time
from collections import deque
from contextlib import contextmanager
from typing import Callable, Deque, Iterator, Optional

import httpx

DEFAULT_PER_MINUTE = 40
DEFAULT_MAX_CONCURRENCY = 6
DEFAULT_MAX_RETRIES = 5
DEFAULT_BASE_BACKOFF_SECONDS = 2.0
DEFAULT_MAX_BACKOFF_SECONDS = 60.0
WINDOW_SECONDS = 60.0
# Read timeout for every model call. A capped reply (agents.RANKING_MAX_TOKENS)
# at the slowest rate measured live, 59 tokens/s, ends in about 139 s, so a
# looping call is stopped by the token cap rather than by this timeout.
DEFAULT_TIMEOUT_SECONDS = 150.0
# A call with less time than this left before the scope's deadline is not sent.
MIN_CALL_SECONDS = 5.0


class DeadlineReached(Exception):
    """A ranking call could not start, or be retried, before the scope's deadline."""


class RankingCallScope:
    """What the ranking calls on one thread did: unusable replies and the deadline."""

    def __init__(self, deadline: Optional[float], clock: Callable[[], float]) -> None:
        self.deadline = deadline
        self.clock = clock
        self.unusable_replies = 0  # cut off (finish_reason "length") or empty
        self.exhausted = False  # a retried call was unusable again
        self.deadline_reached = False
        self.deadline_remaining: Optional[float] = None  # seconds left when it was reached

    def mark_deadline_reached(self, remaining: Optional[float]) -> None:
        self.deadline_reached = True
        self.deadline_remaining = remaining

    def remaining(self) -> Optional[float]:
        return None if self.deadline is None else self.deadline - self.clock()


_SCOPE = threading.local()


@contextmanager
def ranking_calls(deadline: Optional[float] = None, clock: Callable[[], float] = time.monotonic) -> Iterator[RankingCallScope]:
    """Apply the ranking rules to every model call made on this thread inside the block."""
    previous = getattr(_SCOPE, "current", None)
    scope = RankingCallScope(deadline, clock)
    _SCOPE.current = scope
    try:
        yield scope
    finally:
        _SCOPE.current = previous


def current_ranking_scope() -> Optional[RankingCallScope]:
    """The ranking scope open on this thread, if any."""
    return getattr(_SCOPE, "current", None)


def _unusable(response: httpx.Response) -> bool:
    """A 200 whose reply was cut off by the token cap or has no content."""
    if response.status_code != 200:
        return False
    try:
        response.read()
        choice = (response.json().get("choices") or [{}])[0]
    except (ValueError, AttributeError, IndexError):
        return False
    message = choice.get("message") or {}
    return choice.get("finish_reason") == "length" or not str(message.get("content") or "").strip()


def _positive_int(name: str, fallback: int) -> int:
    raw = (os.environ.get(name) or "").strip()
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return fallback
    return value if value > 0 else fallback


def rate_limit_settings() -> dict:
    """The configured limits. A missing or unusable value falls back to the free
    tier's ceiling rather than to no limit at all."""
    return {
        "per_minute": _positive_int("NIM_RATE_LIMIT_PER_MINUTE", DEFAULT_PER_MINUTE),
        "max_concurrency": _positive_int("NIM_MAX_CONCURRENCY", DEFAULT_MAX_CONCURRENCY),
        "max_retries": _positive_int("NIM_MAX_RETRIES", DEFAULT_MAX_RETRIES),
    }


class RateLimitedTransport(httpx.BaseTransport):
    def __init__(
        self,
        inner: httpx.BaseTransport,
        per_minute: int = DEFAULT_PER_MINUTE,
        max_concurrency: int = DEFAULT_MAX_CONCURRENCY,
        max_retries: int = DEFAULT_MAX_RETRIES,
        base_backoff_seconds: float = DEFAULT_BASE_BACKOFF_SECONDS,
        max_backoff_seconds: float = DEFAULT_MAX_BACKOFF_SECONDS,
        sleep: Callable[[float], None] = time.sleep,
        monotonic: Callable[[], float] = time.monotonic,
    ) -> None:
        self._inner = inner
        self._per_minute = max(1, per_minute)
        self._max_retries = max(0, max_retries)
        self._base_backoff = max(0.0, base_backoff_seconds)
        self._max_backoff = max(self._base_backoff, max_backoff_seconds)
        self._sleep = sleep
        self._monotonic = monotonic

        self._semaphore = threading.BoundedSemaphore(max(1, max_concurrency))
        self._window_lock = threading.Lock()
        # `+=` on an int attribute is a load, an add and a store, so concurrent
        # requests would lose counts. The counters are what a cost measurement
        # reads, so they are locked.
        self._counter_lock = threading.Lock()
        self._sent: Deque[float] = deque()
        self._calls_made = 0
        self._rate_limited = 0
        self._server_errors = 0

    # ── what happened, for the service log and for a measurement run ──────────
    @property
    def calls_made(self) -> int:
        """Requests actually sent to the model, retries included."""
        return self._calls_made

    @property
    def server_errors(self) -> int:
        """How many came back 5xx: a transient model-side error, handed back to the caller."""
        return self._server_errors

    @property
    def rate_limited(self) -> int:
        """How many of them came back 429."""
        return self._rate_limited

    def reset_counters(self) -> None:
        with self._counter_lock:
            self._calls_made = 0
            self._rate_limited = 0
            self._server_errors = 0

    # ── pacing ────────────────────────────────────────────────────────────────
    def _wait_for_slot(self) -> None:
        """Block until sending one more request keeps the window inside the limit."""
        while True:
            with self._window_lock:
                now = self._monotonic()
                while self._sent and now - self._sent[0] >= WINDOW_SECONDS:
                    self._sent.popleft()
                if len(self._sent) < self._per_minute:
                    self._sent.append(now)
                    return
                # The oldest request in the window decides when a slot frees up.
                wait = WINDOW_SECONDS - (now - self._sent[0])
            self._sleep(max(wait, 0.0))

    def _backoff_for(self, attempt: int, response: httpx.Response) -> float:
        retry_after = response.headers.get("Retry-After") if response is not None else None
        if retry_after:
            try:
                return min(float(retry_after), self._max_backoff)
            except (TypeError, ValueError):
                pass
        return min(self._base_backoff * (2 ** attempt), self._max_backoff)

    # ── httpx entry point ─────────────────────────────────────────────────────
    def handle_request(self, request: httpx.Request) -> httpx.Response:
        scope = getattr(_SCOPE, "current", None)
        if scope is None:
            return self._send(request, None)
        response = self._send(request, scope)
        if not _unusable(response):
            return response
        scope.unusable_replies += 1
        response.close()
        retry = self._send(request, scope)  # once; raises if there is no time left
        if _unusable(retry):
            scope.unusable_replies += 1
            scope.exhausted = True
        return retry

    def _limit_to_deadline(self, request: httpx.Request, scope: Optional[RankingCallScope]) -> bool:
        """Cut the call's timeouts to the time left. True when that shortened them."""
        remaining = scope.remaining() if scope else None
        if remaining is None:
            return False
        if remaining < MIN_CALL_SECONDS:
            scope.mark_deadline_reached(remaining)
            raise DeadlineReached("No time left before the ranking job's deadline.")
        timeout = dict(request.extensions.get("timeout") or {})
        clamped = False
        for key in ("connect", "read", "write", "pool"):
            current = timeout.get(key)
            clamped = clamped or current is None or remaining < current
            timeout[key] = remaining if current is None else min(current, remaining)
        request.extensions = {**request.extensions, "timeout": timeout}
        return clamped

    def _send(self, request: httpx.Request, scope: Optional[RankingCallScope]) -> httpx.Response:
        attempt = 0
        while True:
            with self._semaphore:
                self._wait_for_slot()
                clamped = self._limit_to_deadline(request, scope)
                try:
                    response = self._inner.handle_request(request)
                except httpx.TimeoutException:
                    if clamped:
                        # It ran out of the job's time, not the model's.
                        scope.mark_deadline_reached(scope.remaining())
                    raise
                with self._counter_lock:
                    self._calls_made += 1

            if response.status_code >= 500:
                with self._counter_lock:
                    self._server_errors += 1
                print(f"[nim] the model answered {response.status_code}; counted as a transient error", flush=True)
            if response.status_code != 429:
                return response

            with self._counter_lock:
                self._rate_limited += 1
            if attempt >= self._max_retries:
                # Out of retries: hand the 429 back rather than raising, so the
                # caller can requeue the work instead of losing it.
                return response

            # Read the body before sleeping, or the connection may be held open.
            try:
                response.read()
                response.close()
            except Exception:
                pass

            wait = self._backoff_for(attempt, response)
            remaining = scope.remaining() if scope else None
            if remaining is not None and wait > remaining - MIN_CALL_SECONDS:
                # The back-off would end past the deadline: hand the 429 back now.
                scope.mark_deadline_reached(remaining)
                raise DeadlineReached("A 429 back-off would run past the ranking job's deadline.")
            self._sleep(wait)
            attempt += 1

    def close(self) -> None:
        self._inner.close()


class FreshPoolOnError(httpx.BaseTransport):
    """The network transport, replaced by a fresh one after any failed call.

    A call that raised a timeout or a connection error (any httpx.TransportError)
    may leave its connection pool in a state no later call can use. The next
    call therefore goes out on a new pool built by `factory`. A call that got an
    answer, whatever its status, keeps the pool. The old pool is not closed
    here: other threads may still be reading replies from it, and its sockets
    close when it is collected. A pool closed with the client is rebuilt too.
    """

    def __init__(self, factory: Callable[[], httpx.BaseTransport]) -> None:
        self._factory = factory
        self._lock = threading.Lock()
        self._current = factory()
        self._closed = False
        self.replaced = 0  # how many pools were dropped after a failed call

    def _pool(self) -> httpx.BaseTransport:
        with self._lock:
            if self._closed:
                self._current, self._closed = self._factory(), False
            return self._current

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        pool = self._pool()
        try:
            return pool.handle_request(request)
        except httpx.TransportError:
            with self._lock:
                if self._current is pool:
                    self._current = self._factory()
                    self.replaced += 1
            raise

    def close(self) -> None:
        with self._lock:
            self._current.close()
            self._closed = True


class SharedHttpClient(httpx.Client):
    """An httpx client that survives a deepcopy by staying itself.

    AutoGen deepcopies llm_config when it builds each agent, and a plain
    httpx.Client cannot be deepcopied — it raises, so every agent fails to
    build. Copying it would also be wrong: the whole point is that one client,
    and therefore one rate limiter, is shared by every agent in the service.
    """

    def __deepcopy__(self, memo):
        memo[id(self)] = self
        return self

    def __copy__(self):
        return self


def nim_http_client(
    transport: Optional[RateLimitedTransport] = None,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
) -> httpx.Client:
    """An httpx client whose every request is paced, bounded and 429-aware. Pass
    it to the OpenAI client, and to AutoGen through `http_client` in its config."""
    settings = rate_limit_settings()
    limited = transport or RateLimitedTransport(
        httpx.HTTPTransport(),
        per_minute=settings["per_minute"],
        max_concurrency=settings["max_concurrency"],
        max_retries=settings["max_retries"],
    )
    return SharedHttpClient(transport=limited, timeout=timeout)
