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
* **Bounds concurrency** (`NIM_MAX_CONCURRENCY`, default 4), so a large batch
  cannot open dozens of sockets at once.
* **Retries a 429** with exponential backoff, honouring `Retry-After` when the
  service sends one. Retries are bounded and capped; when they run out the 429
  is *returned*, not raised, so the caller decides what to do and nothing is
  lost. Only a 429 is retried — a 500 is a different problem and retrying it
  blindly would hide it.

`sleep` and `monotonic` are injectable so a test can drive a hundred requests
through a virtual clock in milliseconds.
"""

from __future__ import annotations

import os
import threading
import time
from collections import deque
from typing import Callable, Deque, Optional

import httpx

DEFAULT_PER_MINUTE = 40
DEFAULT_MAX_CONCURRENCY = 4
DEFAULT_MAX_RETRIES = 5
DEFAULT_BASE_BACKOFF_SECONDS = 2.0
DEFAULT_MAX_BACKOFF_SECONDS = 60.0
WINDOW_SECONDS = 60.0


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

    # ── what happened, for the service log and for a measurement run ──────────
    @property
    def calls_made(self) -> int:
        """Requests actually sent to the model, retries included."""
        return self._calls_made

    @property
    def rate_limited(self) -> int:
        """How many of them came back 429."""
        return self._rate_limited

    def reset_counters(self) -> None:
        with self._counter_lock:
            self._calls_made = 0
            self._rate_limited = 0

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
        attempt = 0
        while True:
            with self._semaphore:
                self._wait_for_slot()
                response = self._inner.handle_request(request)
                with self._counter_lock:
                    self._calls_made += 1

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

            self._sleep(self._backoff_for(attempt, response))
            attempt += 1

    def close(self) -> None:
        self._inner.close()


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
    timeout: float = 120.0,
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
