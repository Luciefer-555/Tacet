"""The repetition guard (D-66): a model call is streamed, and a reply that has
said the same line three times is cut there and handed back as a cut-off, so
the existing cut-off retry runs at once instead of after the token cap."""
import json
import os
import sys
if os.environ.get("NODE_ENV") != "test":
    raise RuntimeError("Ranking test fixtures are available only when NODE_ENV=test.")
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from nim_transport import (
    REPEAT_GUARD_LINE_LIMIT,
    REPEAT_GUARD_MIN_LINE_CHARS,
    RateLimitedTransport,
    RepetitionGuard,
    ranking_calls,
)

URL = "https://integrate.api.nvidia.com/v1/chat/completions"
SSE = {"content-type": "text/event-stream; charset=utf-8"}
LOOP_LINE = "Wait, let me re-check the second test case against the expected output."


class Clock:
    def __init__(self):
        self.now = 1000.0

    def monotonic(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds


def chat_request(**extra):
    body = {"model": "m", "messages": [{"role": "user", "content": "score it"}], "max_tokens": 8192, **extra}
    return httpx.Request("POST", URL, json=body, extensions={"timeout": {"connect": 10.0, "read": 150.0, "write": 10.0, "pool": 10.0}})


def sse(*events):
    return b"".join(b"data: " + json.dumps(event).encode() + b"\n\n" for event in events) + b"data: [DONE]\n\n"


def delta(content=None, reasoning=None, finish=None):
    piece = {}
    if content is not None:
        piece["content"] = content
    if reasoning is not None:
        piece["reasoning_content"] = reasoning
    return {"id": "c1", "object": "chat.completion.chunk", "created": 1, "model": "m",
            "choices": [{"index": 0, "delta": piece, "finish_reason": finish}]}


def usage(prompt, completion):
    return {"id": "c1", "object": "chat.completion.chunk", "created": 1, "model": "m", "choices": [],
            "usage": {"prompt_tokens": prompt, "completion_tokens": completion, "total_tokens": prompt + completion}}


def transport_for(handler, clock=None, guard=True):
    clock = clock or Clock()
    return RateLimitedTransport(httpx.MockTransport(handler), sleep=clock.sleep, monotonic=clock.monotonic, repeat_guard=guard)


# ── the rule itself ──────────────────────────────────────────────────────────
def test_the_same_line_three_times_trips_the_guard():
    guard = RepetitionGuard()
    assert REPEAT_GUARD_LINE_LIMIT == 3
    assert not guard.feed(LOOP_LINE + "\n" + LOOP_LINE + "\n")
    assert guard.feed("Something new in between.\n" + LOOP_LINE + "\n")
    assert guard.tripped_line == LOOP_LINE


def test_a_line_split_across_chunks_counts_once_it_is_complete():
    guard = RepetitionGuard()
    text = (LOOP_LINE + "\n") * 3
    tripped = [guard.feed(text[i:i + 7]) for i in range(0, len(text), 7)]
    assert tripped.count(True) >= 1
    assert tripped.index(True) >= len(text) // 7 - 1, "not before the third line has ended"


def test_short_lines_and_whitespace_variants_do_not_trip_it():
    guard = RepetitionGuard()
    short = "x" * (REPEAT_GUARD_MIN_LINE_CHARS - 1)
    assert not guard.feed((short + "\n") * 10)
    assert not guard.feed("}\n" * 10 + "\n" * 10 + "---\n" * 10)
    # Indentation and trailing spaces are the same line.
    assert not guard.feed("  " + LOOP_LINE + "\n" + LOOP_LINE + "   \n")
    assert guard.feed("\t" + LOOP_LINE + "\n")


# ── through the transport ────────────────────────────────────────────────────
def test_a_chat_call_is_sent_streamed_and_handed_back_as_one_completion():
    sent = []

    def handle(request):
        sent.append(json.loads(request.content))
        return httpx.Response(200, headers=SSE, content=sse(
            delta(reasoning="Check the tests.\n"), delta(content="TECHNICAL_SCORE: "), delta(content="82"),
            delta(finish="stop"), usage(100, 20)))

    response = transport_for(handle).handle_request(chat_request())
    assert sent[0]["stream"] is True
    assert sent[0]["stream_options"] == {"include_usage": True}
    body = json.loads(response.read())
    choice = body["choices"][0]
    assert choice["message"]["content"] == "TECHNICAL_SCORE: 82"
    assert choice["message"]["role"] == "assistant"
    assert choice["finish_reason"] == "stop"
    assert body["usage"]["completion_tokens"] == 20
    assert body["object"] == "chat.completion"
    assert response.headers["content-type"] == "application/json"


def test_a_looping_reply_is_cut_and_retried_once_as_a_cut_off():
    clock = Clock()
    replies = []

    def looping():
        for _ in range(200):
            clock.now += 0.5  # half a second a line, as the model streams
            yield b"data: " + json.dumps(delta(reasoning=LOOP_LINE + "\n")).encode() + b"\n\n"
        yield b"data: [DONE]\n\n"

    def handle(request):
        replies.append(clock.now)
        if len(replies) == 1:
            return httpx.Response(200, headers=SSE, content=looping())
        return httpx.Response(200, headers=SSE, content=sse(delta(content="TECHNICAL_SCORE: 70", finish="stop")))

    transport = transport_for(handle, clock)
    with ranking_calls() as scope:
        response = transport.handle_request(chat_request())
    assert json.loads(response.read())["choices"][0]["message"]["content"] == "TECHNICAL_SCORE: 70"
    assert len(replies) == 2, "the cut reply was retried once"
    assert scope.unusable_replies == 1 and not scope.exhausted
    assert transport.repeat_trips == 1
    assert transport.repeat_trip_seconds == [pytest.approx(1.5)], "cut on the third line, not at the token cap"


def test_two_looping_replies_exhaust_the_scope_like_two_cut_offs():
    def handle(_request):
        return httpx.Response(200, headers=SSE, content=sse(*[delta(reasoning=LOOP_LINE + "\n") for _ in range(5)]))

    transport = transport_for(handle)
    with ranking_calls() as scope:
        response = transport.handle_request(chat_request())
    choice = json.loads(response.read())["choices"][0]
    assert choice["finish_reason"] == "length"
    assert choice["message"]["content"] == ""
    assert scope.exhausted
    assert transport.repeat_trips == 2


def test_a_stream_that_outlasts_the_read_timeout_is_a_timeout_as_before():
    clock = Clock()

    def slow():
        for i in range(400):
            clock.now += 1.0
            yield b"data: " + json.dumps(delta(reasoning=f"step {i} of a long and varied chain of thought\n")).encode() + b"\n\n"

    transport = transport_for(lambda _r: httpx.Response(200, headers=SSE, content=slow()), clock)
    with pytest.raises(httpx.ReadTimeout):
        transport.handle_request(chat_request())
    assert clock.now - 1000.0 <= 152, "stopped at the 150 s read timeout, as an unstreamed call was"


def test_an_error_status_is_handed_back_untouched():
    transport = transport_for(lambda _r: httpx.Response(400, json={"error": "bad request"}))
    response = transport.handle_request(chat_request())
    assert response.status_code == 400
    assert json.loads(response.read()) == {"error": "bad request"}


def test_with_the_guard_off_the_call_is_sent_as_it_came():
    sent = []

    def handle(request):
        sent.append(json.loads(request.content))
        return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}, "finish_reason": "stop"}]})

    transport_for(handle, guard=False).handle_request(chat_request())
    assert "stream" not in sent[0]


def test_a_call_the_caller_already_streams_or_that_is_not_chat_is_left_alone():
    sent = []

    def handle(request):
        sent.append(request)
        return httpx.Response(200, json={"data": []})

    transport = transport_for(handle)
    transport.handle_request(chat_request(stream=True))
    transport.handle_request(httpx.Request("GET", "https://integrate.api.nvidia.com/v1/models"))
    assert json.loads(sent[0].content)["stream"] is True
    assert "stream_options" not in json.loads(sent[0].content)
    assert sent[1].method == "GET"


def test_the_guard_is_off_unless_turned_on(monkeypatch):
    """Off by default (D-66): live it made a job 2.6 times faster but left more
    submissions needing another attempt, so it stays a switch until measured."""
    from nim_transport import repeat_guard_enabled
    monkeypatch.delenv("RANKING_REPEAT_GUARD", raising=False)
    assert not repeat_guard_enabled()
    monkeypatch.setenv("RANKING_REPEAT_GUARD", "on")
    assert repeat_guard_enabled()
    monkeypatch.setenv("RANKING_REPEAT_GUARD", "garbage")
    assert not repeat_guard_enabled(), "an unreadable value keeps the default"
    monkeypatch.setenv("RANKING_REPEAT_GUARD", "off")
    assert not repeat_guard_enabled()


def test_a_server_that_ignores_stream_and_answers_whole_is_handed_back_as_it_answered():
    completion = {"id": "c", "object": "chat.completion", "created": 1, "model": "m",
                  "choices": [{"index": 0, "message": {"role": "assistant", "content": "TECHNICAL_SCORE: 64"}, "finish_reason": "stop"}]}
    response = transport_for(lambda _r: httpx.Response(200, json=completion)).handle_request(chat_request())
    assert json.loads(response.read()) == completion


def test_a_loop_in_a_reasoning_field_named_reasoning_is_cut_too():
    events = [{"choices": [{"index": 0, "delta": {"reasoning": LOOP_LINE + "\n"}, "finish_reason": None}]} for _ in range(4)]
    transport = transport_for(lambda _r: httpx.Response(200, headers=SSE, content=sse(*events)))
    transport.handle_request(chat_request())
    assert transport.repeat_trips == 1


def test_a_line_quoted_from_the_request_does_not_count():
    """Live 2026-12-23: the evaluator quoted the student's `for x in range(len(rows)):`
    three times while reading the code and was cut, though it was not looping."""
    code_line = "for x in range(len(rows)):"
    guard = RepetitionGuard(ignore=[f"def relu(rows):\n    {code_line}\n        pass"])
    assert not guard.feed((code_line + "\n") * 6)
    assert not guard.feed(("    " + code_line + "  \n") * 2)
    assert guard.feed((LOOP_LINE + "\n") * 3)


def test_the_transport_ignores_lines_of_the_request_messages():
    code_line = "if rows[x][y] > 0 and mask[x][y] == 1:"
    events = [delta(reasoning=code_line + "\n") for _ in range(4)] + [delta(content="TECHNICAL_SCORE: 60", finish="stop")]
    transport = transport_for(lambda _r: httpx.Response(200, headers=SSE, content=sse(*events)))
    request = httpx.Request("POST", URL, json={"model": "m", "messages": [
        {"role": "user", "content": [{"type": "text", "text": f"Code:\n{code_line}\n"}]}]})
    body = json.loads(transport.handle_request(request).read())
    assert body["choices"][0]["message"]["content"] == "TECHNICAL_SCORE: 60"
    assert transport.repeat_trips == 0
