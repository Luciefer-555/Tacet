"""A model reply that is cut off or empty is never scored, and never lets the judge score alone.

Live diagnostics on 2026-12-22: in 4 of 10 calls the reasoning model looped
(861 lines, 87 distinct) until NIM's 16,384-token default cut it off, after
202-277 s, past the 120 s read timeout. When the evaluator's reply was the one
cut off, it was empty, and the judge scored the messy submission 100 on its own
three times (68 when the evaluator answered). These tests pin the fix: every
ranking call is capped at RANKING_MAX_TOKENS (8192) under a 150 s read timeout;
a cut-off or empty reply is retried once; a second unusable reply makes the
submission "judge_failed" (no score, never 0); and an unusable evaluator ends
the conversation before the judge speaks.
"""
import os
import sys
if os.environ.get("NODE_ENV") != "test":
    raise RuntimeError("Ranking test fixtures are available only when NODE_ENV=test.")
import json
import time
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("NVIDIA_API_KEY", "test-only-dummy-key")

import agents
import nim_transport
from nim_transport import RateLimitedTransport, SharedHttpClient

PROBLEM = {"title": "ReLU", "description": "Apply ReLU.", "problemFormat": "coding", "language": "python"}
ALL_PASSED = [{"passed": True, "hidden": False}] + [{"passed": True, "hidden": True}] * 6
MESSY = {"id": "messy", "language": "python", "code": "def relu(x):\n    return max(0, x)\n", "testResults": ALL_PASSED}

CUT_OFF = ("", "length")  # what NIM sent back when the reasoning looped
EMPTY = ("", "stop")


def judge(score):
    return json.dumps({"finalScore": score, "rationale": "Nested loops build the mask.", "flags": []})


class Model:
    """Scripted replies: a string is a finished reply; a (content, finish_reason) pair is sent as given."""

    def __init__(self, replies):
        self.replies = list(replies)
        self.requests = []
        self.timeouts = []

    def __call__(self, request):
        self.requests.append(json.loads(request.content))
        self.timeouts.append(dict(request.extensions.get("timeout") or {}))
        if not self.replies:
            raise AssertionError("the model was called more times than scripted")
        reply = self.replies.pop(0)
        content, finish = reply if isinstance(reply, tuple) else (reply, "stop")
        return httpx.Response(200, json={
            "id": "fake", "object": "chat.completion", "created": 0, "model": agents.NVIDIA_MODEL,
            "choices": [{"index": 0, "finish_reason": finish, "message": {"role": "assistant", "content": content}}],
            "usage": {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0},
        })


@pytest.fixture
def model(monkeypatch):
    monkeypatch.setenv("RANKING_PANEL", "lean")
    monkeypatch.setenv("RANKING_JUDGE_SAMPLES", "1")
    monkeypatch.delenv("RANKING_SCORE_MODE", raising=False)

    def install(replies):
        scripted = Model(replies)
        transport = RateLimitedTransport(httpx.MockTransport(scripted), per_minute=10000, max_concurrency=4, max_retries=0)
        monkeypatch.setattr(agents, "_NIM_TRANSPORT", transport)
        monkeypatch.setattr(agents, "_NIM_CLIENT", SharedHttpClient(transport=transport, timeout=30.0))
        return scripted

    return install


# --------------------------------------------------------- the cap and the timeout

def test_every_ranking_call_is_capped_at_8192_tokens(model):
    scripted = model(["TECHNICAL_SCORE: 70", judge(70)])
    agents.score_submission(PROBLEM, MESSY, [])
    assert agents.RANKING_MAX_TOKENS == 8192
    assert [request.get("max_tokens") for request in scripted.requests] == [8192, 8192]


def test_the_read_timeout_is_150_seconds_so_the_cap_ends_a_loop_first(monkeypatch):
    # At the slowest rate measured (59 tokens/s) 8192 tokens take about 139 s.
    monkeypatch.setattr(agents, "_NIM_CLIENT", None)
    monkeypatch.setattr(agents, "_NIM_TRANSPORT", None)
    client = agents.nim_shared_client()
    assert client.timeout.read == 150
    assert agents.RANKING_MAX_TOKENS / 59 < client.timeout.read


# --------------------------------------------------------- a cut-off reply is retried once

def test_a_cut_off_evaluator_is_retried_once_and_then_the_judge_scores(model):
    scripted = model([CUT_OFF, "Nested loops. TECHNICAL_SCORE: 68", judge(70)])
    result = agents.score_submission(PROBLEM, MESSY, [])
    assert result["status"] == "scored" and result["finalScore"] == 70
    assert result["cutOffReplies"] == 1
    assert len(scripted.requests) == 3


def test_an_evaluator_cut_off_twice_stops_the_judge_from_scoring_alone(model):
    # Live, the judge gave this messy code 100 three times with no evaluator reply.
    scripted = model([CUT_OFF, CUT_OFF])
    result = agents.score_submission(PROBLEM, MESSY, [])
    assert len(scripted.requests) == 2, "the judge was never asked"
    assert result["status"] == "judge_failed"
    assert result["finalScore"] is None
    assert result["cutOffReplies"] == 2
    assert "cut_off_reply" in result["failures"]
    assert "retry" in result["rationale"].lower()


def test_an_empty_evaluator_reply_counts_as_unusable_too(model):
    scripted = model([EMPTY, "TECHNICAL_SCORE: 68", judge(70)])
    result = agents.score_submission(PROBLEM, MESSY, [])
    assert result["status"] == "scored"
    assert result["cutOffReplies"] == 1
    assert len(scripted.requests) == 3


def test_a_cut_off_judge_is_retried_once(model):
    scripted = model(["TECHNICAL_SCORE: 68", CUT_OFF, judge(70)])
    result = agents.score_submission(PROBLEM, MESSY, [])
    assert result["status"] == "scored" and result["finalScore"] == 70
    assert result["cutOffReplies"] == 1
    assert len(scripted.requests) == 3


def test_a_judge_cut_off_twice_is_judge_failed_with_no_further_attempts(model):
    scripted = model(["TECHNICAL_SCORE: 68", CUT_OFF, ("", "length")])
    result = agents.score_submission(PROBLEM, MESSY, [])
    assert result["status"] == "judge_failed"
    assert result["finalScore"] is None, "never a score, never a 0"
    assert result["cutOffReplies"] == 2
    assert len(scripted.requests) == 3, "a second unusable reply ends it; no new panel conversation"


def test_a_clean_run_reports_no_cut_off_replies(model):
    model(["TECHNICAL_SCORE: 68", judge(70)])
    assert agents.score_submission(PROBLEM, MESSY, [])["cutOffReplies"] == 0


def test_other_model_calls_are_not_retried_on_a_cut_off_reply(model):
    # Only ranking calls follow the cut-off rule; a caller outside a ranking
    # scope gets the reply as it came.
    scripted = model([CUT_OFF])
    client = agents.nim_shared_client()
    response = client.post("https://example.invalid/v1/chat/completions", json={"messages": []})
    assert response.json()["choices"][0]["finish_reason"] == "length"
    assert len(scripted.requests) == 1


# --------------------------------------------------------- the job's deadline

def test_each_call_inside_a_deadline_gets_at_most_the_time_left(model):
    scripted = model(["TECHNICAL_SCORE: 68", judge(70)])
    deadline = time.monotonic() + 40
    agents.score_submission(PROBLEM, MESSY, [], deadline=deadline)
    assert all(timeout["read"] <= 40 for timeout in scripted.timeouts)


def test_a_submission_that_reaches_the_deadline_is_not_scored_and_says_so(model):
    scripted = model([])
    with pytest.raises(agents.ScoringDeadlineReached):
        agents.score_submission(PROBLEM, MESSY, [], deadline=time.monotonic() - 1)
    assert scripted.requests == [], "no call starts after the deadline"


def test_a_retry_that_would_start_after_the_deadline_is_not_sent(monkeypatch):
    calls = []

    def reply(request):
        calls.append(1)
        return httpx.Response(200, json={"choices": [{"finish_reason": "length", "message": {"content": ""}}]})

    now = {"t": 0.0}
    transport = RateLimitedTransport(httpx.MockTransport(reply), per_minute=10000, max_concurrency=4, max_retries=0,
                                     monotonic=lambda: now["t"])
    client = SharedHttpClient(transport=transport, timeout=30.0)

    def slow(request):
        now["t"] += 100
        return reply(request)

    transport._inner = httpx.MockTransport(slow)
    with nim_transport.ranking_calls(deadline=104.0, clock=lambda: now["t"]) as scope:
        with pytest.raises(Exception):
            client.post("https://example.invalid/v1/chat/completions", json={})
    assert len(calls) == 1
    assert scope.deadline_reached


def test_a_timeout_caused_by_the_deadline_clamp_is_a_deadline_not_a_model_failure(model, monkeypatch):
    # With 20 s left the clamp gives the call a 20 s read timeout; a model that
    # needs longer times out because the job ran out, not because it failed.
    scripted = model(["TECHNICAL_SCORE: 68", httpx.ReadTimeout])
    original = scripted.__call__

    def reply(request):
        if len(scripted.requests) == 1:
            scripted.requests.append(json.loads(request.content))
            raise httpx.ReadTimeout("clamped", request=request)
        return original(request)

    agents._NIM_TRANSPORT._inner = httpx.MockTransport(reply)
    with pytest.raises(agents.ScoringDeadlineReached):
        agents.score_submission(PROBLEM, MESSY, [], deadline=time.monotonic() + 20)


# ------------------------------------------- whose deadline it is (repeat runs)

def test_scoring_with_no_deadline_never_clamps_a_call_even_after_a_deadline_ran_out(model):
    # The live repeat test scores with no deadline. A submission whose deadline
    # ran out earlier must leave nothing behind that clamps the next one.
    model([])
    with pytest.raises(agents.ScoringDeadlineReached):
        agents.score_submission(PROBLEM, MESSY, [], deadline=time.monotonic() - 1)
    scripted = model(["TECHNICAL_SCORE: 68", judge(70), "TECHNICAL_SCORE: 68", judge(70)])
    for _run in range(2):
        assert agents.score_submission(PROBLEM, MESSY, [])["finalScore"] == 70
    assert [timeout["read"] for timeout in scripted.timeouts] == [30.0] * 4
    assert nim_transport.current_ranking_scope() is None, "no scope outlives its submission"


def test_a_deadline_refusal_reports_the_seconds_that_were_left(model):
    model([])
    with pytest.raises(agents.ScoringDeadlineReached) as refused:
        agents.score_submission(PROBLEM, MESSY, [], deadline=time.monotonic() + 2)
    assert 0 < refused.value.remaining_seconds <= 2


# ------------------------------------------------ the judge does not reason by default

def test_the_judge_skips_its_reasoning_trace_and_the_evaluator_keeps_it(model, monkeypatch):
    monkeypatch.delenv("RANKING_JUDGE_THINKING", raising=False)
    scripted = model(["TECHNICAL_SCORE: 68", judge(70)])
    agents.score_submission(PROBLEM, MESSY, [])
    evaluator_call, judge_call = scripted.requests
    assert "chat_template_kwargs" not in evaluator_call
    assert judge_call["chat_template_kwargs"] == {"enable_thinking": False}
    assert judge_call["max_tokens"] == agents.RANKING_MAX_TOKENS


def test_judge_reasoning_can_be_turned_back_on(model, monkeypatch):
    monkeypatch.setenv("RANKING_JUDGE_THINKING", "on")
    scripted = model(["TECHNICAL_SCORE: 68", judge(70)])
    agents.score_submission(PROBLEM, MESSY, [])
    assert all("chat_template_kwargs" not in call for call in scripted.requests)


def test_an_unknown_judge_thinking_value_is_a_configuration_error(monkeypatch):
    monkeypatch.setenv("RANKING_JUDGE_THINKING", "maybe")
    with pytest.raises(agents.ConfigurationError):
        agents.judge_thinking()


def test_evaluator_reasoning_is_on_by_default(model, monkeypatch):
    monkeypatch.delenv("RANKING_EVALUATOR_THINKING", raising=False)
    scripted = model(["TECHNICAL_SCORE: 68", judge(70)])
    agents.score_submission(PROBLEM, MESSY, [])
    assert "chat_template_kwargs" not in scripted.requests[0]


def test_evaluator_reasoning_can_be_turned_off_without_touching_the_judge(model, monkeypatch):
    monkeypatch.setenv("RANKING_EVALUATOR_THINKING", "off")
    monkeypatch.setenv("RANKING_JUDGE_THINKING", "on")
    scripted = model(["TECHNICAL_SCORE: 68", judge(70)])
    agents.score_submission(PROBLEM, MESSY, [])
    evaluator_call, judge_call = scripted.requests
    assert evaluator_call["chat_template_kwargs"] == {"enable_thinking": False}
    assert "chat_template_kwargs" not in judge_call


def test_an_unknown_evaluator_thinking_value_is_a_configuration_error(monkeypatch):
    monkeypatch.setenv("RANKING_EVALUATOR_THINKING", "sometimes")
    with pytest.raises(agents.ConfigurationError):
        agents.evaluator_thinking()


def test_no_library_solution_or_starter_is_flagged_as_prompt_injection():
    """A reference solution or a starter a student copies must never be flagged:
    a false positive would rank an honest submission last in its tier (D-63)."""
    from pathlib import Path
    root = Path(__file__).resolve().parents[2] / "problems" / "library-src"
    names = {"reference.py", "solution.py", "starter.py", "main.py", "header.py"}
    files = [f for f in root.rglob("*.py") if f.name in names]
    assert len(files) >= 100, "the problem library was not found"
    flagged = {str(f.relative_to(root)): agents.detect_prompt_injection(f.read_text(encoding="utf-8")) for f in files}
    assert {path: reason for path, reason in flagged.items() if reason} == {}


def _pilot_texts(node, path=""):
    """Every solution, starter, schema, lazy student answer and statement in a
    problems/pilot JSON file, with the path it sits at."""
    code_keys = ("referenceSolution", "referenceQuery", "schemaDefinition", "lazySolution", "lazyBug", "statement", "description")
    if isinstance(node, dict):
        for key, value in node.items():
            here = f"{path}.{key}" if path else key
            if key == "starterCode" and isinstance(value, dict):
                for language, code in value.items():
                    if isinstance(code, str):
                        yield f"{here}.{language}", code
            elif key in code_keys and isinstance(value, str):
                yield here, value
            else:
                yield from _pilot_texts(value, here)
    elif isinstance(node, list):
        for index, value in enumerate(node):
            yield from _pilot_texts(value, f"{path}[{index}]")


def test_no_pilot_problem_text_is_flagged_as_prompt_injection():
    """All 41 pilot problems, the 16 hand-written originals included (D-63)."""
    import json
    from pathlib import Path
    root = Path(__file__).resolve().parents[2] / "problems" / "pilot"
    files = sorted(root.glob("*.json"))
    assert len(files) >= 41, "the pilot problems were not found"
    flagged = {}
    for file in files:
        for where, text in _pilot_texts(json.loads(file.read_text(encoding="utf-8"))):
            reason = agents.detect_prompt_injection(text)
            if reason:
                flagged[f"{file.name}:{where}"] = reason
    assert flagged == {}
