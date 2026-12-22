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

With `RANKING_REPEAT_GUARD=on` (D-66; off by default) every chat call is also
**streamed under a repetition guard**. The reasoning model's loop repeats itself, so a
reply that has said the same line REPEAT_GUARD_LINE_LIMIT times is closed there
and handed back as a cut-off (`finish_reason: "length"`, empty content): the
cut-off retry above then runs at once instead of after the token cap. A reply
that finishes is assembled into the one completion the caller asked for, so
nothing above this transport knows it was streamed.

`sleep` and `monotonic` are injectable so a test can drive a hundred requests
through a virtual clock in milliseconds.
"""

from __future__ import annotations

import json
import os
import threading
import time
from collections import Counter, deque
from contextlib import contextmanager
from typing import Callable, Deque, Iterable, Iterator, Optional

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
# The repetition guard (D-66): this many copies of one line end the reply.
REPEAT_GUARD_LINE_LIMIT = 3
# Shorter lines ("}", "---", "return x") repeat in sound answers, so they are not counted.
REPEAT_GUARD_MIN_LINE_CHARS = 24


def repeat_guard_enabled() -> bool:
    """Off unless RANKING_REPEAT_GUARD is "on" (or 1/true/yes): D-66 keeps it a
    switch until it is shown not to leave more submissions needing a retry."""
    return (os.environ.get("RANKING_REPEAT_GUARD") or "").strip().lower() in ("on", "1", "true", "yes")


class RepetitionGuard:
    """Counts the complete lines of a streamed reply. `feed` returns True once
    one line, stripped, has been seen REPEAT_GUARD_LINE_LIMIT times.

    Lines of `ignore` (the request's own text) never count: a model reading a
    submission quotes its lines again and again without looping, and live that
    was most of what the guard cut."""

    def __init__(self, ignore: Iterable[str] = ()) -> None:
        self._ignored = {line.strip() for text in ignore for line in text.split("\n") if line.strip()}
        self._partial = ""
        self._seen: Counter = Counter()
        self.tripped_line: Optional[str] = None

    def feed(self, text: str) -> bool:
        if self.tripped_line is not None:
            return True
        *complete, self._partial = (self._partial + text).split("\n")
        for raw in complete:
            line = raw.strip()
            if len(line) < REPEAT_GUARD_MIN_LINE_CHARS or line in self._ignored:
                continue
            self._seen[line] += 1
            if self._seen[line] >= REPEAT_GUARD_LINE_LIMIT:
                self.tripped_line = line
                return True
        return False


def _streamable_chat(request: httpx.Request) -> Optional[dict]:
    """The JSON body of a non-streamed chat completion request, else None."""
    if request.method != "POST" or not request.url.path.endswith("/chat/completions"):
        return None
    try:
        body = json.loads(request.content or b"")
    except (ValueError, httpx.RequestNotRead):
        return None
    if not isinstance(body, dict) or body.get("stream"):
        return None
    return body


def _request_texts(body: dict) -> list:
    """Every text of the request's messages: plain strings and text parts."""
    texts = []
    for message in body.get("messages") or []:
        content = message.get("content") if isinstance(message, dict) else None
        if isinstance(content, str):
            texts.append(content)
        elif isinstance(content, list):
            texts.extend(part.get("text") for part in content if isinstance(part, dict) and isinstance(part.get("text"), str))
    return texts


def _cut_off_completion(model: Optional[str]) -> dict:
    """What a tripped reply is handed back as: exactly what the token cap gives."""
    return {
        "id": "repeat-guard", "object": "chat.completion", "created": int(time.time()), "model": model or "",
        "choices": [{"index": 0, "message": {"role": "assistant", "content": ""}, "finish_reason": "length"}],
    }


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
        repeat_guard: Optional[bool] = None,
    ) -> None:
        self._inner = inner
        self._repeat_guard = repeat_guard_enabled() if repeat_guard is None else repeat_guard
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
        self._repeat_trip_seconds: list = []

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

    @property
    def repeat_trips(self) -> int:
        """Replies the repetition guard cut."""
        return len(self._repeat_trip_seconds)

    @property
    def repeat_trip_seconds(self) -> list:
        """For each cut reply, how long it had streamed when it was cut."""
        return list(self._repeat_trip_seconds)

    def reset_counters(self) -> None:
        with self._counter_lock:
            self._calls_made = 0
            self._rate_limited = 0
            self._server_errors = 0
            self._repeat_trip_seconds = []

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
                    response = self._exchange(request)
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

    # ── the repetition guard ──────────────────────────────────────────────────
    def _exchange(self, request: httpx.Request) -> httpx.Response:
        """One request to the model: a chat call streamed under the guard, else as it came."""
        body = _streamable_chat(request) if self._repeat_guard else None
        if body is None:
            return self._inner.handle_request(request)
        streamed = httpx.Request(
            request.method, request.url,
            headers=[(k, v) for k, v in request.headers.raw if k.lower() != b"content-length"],
            content=json.dumps({**body, "stream": True, "stream_options": {"include_usage": True}}).encode(),
            extensions=request.extensions,
        )
        response = self._inner.handle_request(streamed)
        # An error, or a server that ignored `stream` and answered whole: as it came.
        if response.status_code != 200 or not response.headers.get("content-type", "").startswith("text/event-stream"):
            return response
        # An unstreamed call's read timeout bounded the whole reply, because
        # nothing arrived until it was done. A stream sends bytes all along, so
        # the same limit is kept here as a limit on the whole reply.
        limit = (request.extensions.get("timeout") or {}).get("read")
        started = self._monotonic()
        guard = RepetitionGuard(ignore=_request_texts(body))
        parts = {"content": [], "reasoning_content": [], "reasoning": []}
        meta: dict = {}
        finish = None
        buffer = b""
        try:
            for chunk in response.iter_bytes():
                if limit is not None and self._monotonic() - started > limit:
                    raise httpx.ReadTimeout("The streamed reply outlasted the read timeout.", request=request)
                buffer += chunk
                *events, buffer = buffer.split(b"\n")
                for event in events:
                    event = event.strip()
                    if not event.startswith(b"data:"):
                        continue
                    data = event[5:].strip()
                    if data == b"[DONE]":
                        continue
                    try:
                        piece = json.loads(data)
                    except ValueError:
                        continue
                    for key in ("id", "created", "model"):
                        meta.setdefault(key, piece.get(key))
                    if piece.get("usage"):
                        meta["usage"] = piece["usage"]
                    for choice in piece.get("choices") or []:
                        delta = choice.get("delta") or {}
                        for key in parts:
                            text = delta.get(key)
                            if text:
                                parts[key].append(text)
                                if guard.feed(text):
                                    return self._tripped(request, guard, started, meta.get("model") or body.get("model"))
                        finish = choice.get("finish_reason") or finish
        finally:
            response.close()
        message = {"role": "assistant", "content": "".join(parts["content"])}
        # NIM names the trace reasoning_content; some servers name it reasoning.
        reasoning = "".join(parts["reasoning_content"] + parts["reasoning"])
        if reasoning:
            message["reasoning_content"] = reasoning
        completion = {
            "id": meta.get("id") or "", "object": "chat.completion", "created": meta.get("created") or int(time.time()),
            "model": meta.get("model") or body.get("model") or "",
            "choices": [{"index": 0, "message": message, "finish_reason": finish}],
        }
        if meta.get("usage"):
            completion["usage"] = meta["usage"]
        return httpx.Response(200, json=completion, request=request)

    def _tripped(self, request: httpx.Request, guard: RepetitionGuard, started: float, model: Optional[str]) -> httpx.Response:
        seconds = self._monotonic() - started
        with self._counter_lock:
            self._repeat_trip_seconds.append(seconds)
        print(f"[nim] repeat guard cut a reply after {seconds:.1f} s: a line came {REPEAT_GUARD_LINE_LIMIT} times "
              f"({guard.tripped_line[:60]!r})", flush=True)
        return httpx.Response(200, json=_cut_off_completion(model), request=request)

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

    def _replace(self, pool: httpx.BaseTransport) -> None:
        with self._lock:
            if self._current is pool:
                self._current = self._factory()
                self.replaced += 1

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        pool = self._pool()
        try:
            response = pool.handle_request(request)
        except httpx.TransportError:
            self._replace(pool)
            raise
        if not response.headers.get("content-type", "").startswith("text/event-stream"):
            return response
        # A streamed reply (the repetition guard) can fail while it is read,
        # after this call has returned; that failure replaces the pool too.
        return httpx.Response(response.status_code, headers=response.headers, request=request,
                              stream=_PoolWatchedStream(self, pool, response.stream))

    def close(self) -> None:
        with self._lock:
            self._current.close()
            self._closed = True


class _PoolWatchedStream(httpx.SyncByteStream):
    """A streamed reply's raw bytes, passed on; a transport error while reading them replaces the pool."""

    def __init__(self, owner: "FreshPoolOnError", pool: httpx.BaseTransport, stream) -> None:
        self._owner, self._pool, self._stream = owner, pool, stream

    def __iter__(self):
        try:
            yield from self._stream
        except httpx.TransportError:
            self._owner._replace(self._pool)
            raise

    def close(self) -> None:
        close = getattr(self._stream, "close", None)
        if close:
            close()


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
