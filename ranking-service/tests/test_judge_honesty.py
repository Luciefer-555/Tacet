"""The judge names only the evaluators that really ran.

The lean panel (the default) runs one evaluator, Technical. The judge was still
told it received Technical, Business Impact and Originality evaluations and to
weight them 45/35/20, so its rationale could cite reviewers that never scored.
"""
import os
import sys
if os.environ.get("NODE_ENV") != "test":
    raise RuntimeError("Ranking test fixtures are available only when NODE_ENV=test.")
import json
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("NVIDIA_API_KEY", "test-only-dummy-key")

import agents
from nim_transport import RateLimitedTransport, SharedHttpClient

ABSENT_FROM_LEAN = ("Business", "Originality", "45%", "35%", "20%", "three")

PROBLEM = {"title": "Sum", "description": "Print the sum.", "problemFormat": "coding", "language": "python"}
SUBMISSION = {"_id": "s1", "language": "python", "code": "print(1)\n", "testResults": [{"passed": True}]}
REPLY = json.dumps({"finalScore": 70, "rationale": "Fine.", "flags": []})


@pytest.mark.parametrize("is_coding", [True, False])
def test_the_lean_judge_is_told_of_the_technical_evaluator_only(is_coding):
    _evaluators, judge, _proxy = agents.build_agents(is_coding=is_coding, panel=agents.PANELS["lean"])
    message = judge.system_message
    assert "Technical" in message
    for word in ABSENT_FROM_LEAN:
        assert word not in message, f"the lean judge is told about {word!r}: {message}"


@pytest.mark.parametrize("is_coding", [True, False])
def test_the_full_judge_is_told_of_all_three_with_their_weights(is_coding):
    _evaluators, judge, _proxy = agents.build_agents(is_coding=is_coding, panel=agents.PANELS["full"])
    message = judge.system_message
    for word in ("Technical", "Business Impact", "Originality", "45%", "35%", "20%"):
        assert word in message, f"the full judge is not told about {word!r}"


@pytest.mark.parametrize("is_coding", [True, False])
def test_the_judge_is_told_not_to_name_anyone_else(is_coding):
    for name in agents.PANELS:
        _evaluators, judge, _proxy = agents.build_agents(is_coding=is_coding, panel=agents.PANELS[name])
        assert "Do not mention any other evaluator" in judge.system_message, name


@pytest.fixture
def fake_model(monkeypatch):
    def reply(_request):
        return httpx.Response(200, json={
            "id": "fake", "object": "chat.completion", "model": agents.NVIDIA_MODEL,
            "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": REPLY}}],
            "usage": {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0},
        })

    transport = RateLimitedTransport(httpx.MockTransport(reply), per_minute=10000, max_concurrency=4)
    monkeypatch.setattr(agents, "_NIM_TRANSPORT", transport)
    monkeypatch.setattr(agents, "_NIM_CLIENT", SharedHttpClient(transport=transport, timeout=30.0))
    real_config = agents.nvidia_llm_config

    def uncached():
        config = real_config()
        config["cache_seed"] = None
        return config

    monkeypatch.setattr(agents, "nvidia_llm_config", uncached)


@pytest.mark.parametrize("panel,expected", [
    ("lean", ["technical"]),
    ("full", ["technical", "business", "originality"]),
])
def test_the_result_lists_the_evaluators_that_spoke(fake_model, monkeypatch, panel, expected):
    monkeypatch.setenv("RANKING_PANEL", panel)
    result = agents.score_submission(PROBLEM, SUBMISSION, [])
    assert result["evaluators"] == expected


def test_an_evaluator_the_conversation_never_reached_is_not_listed(fake_model, monkeypatch):
    short = {"name": "short", "evaluators": ["technical", "business", "originality"], "max_round": 2}
    monkeypatch.setattr(agents, "ranking_panel", lambda: short)
    result = agents.score_submission(PROBLEM, SUBMISSION, [])
    # The judge is never reached either, so nothing scored: no score and no
    # evaluator reported as if it had contributed to one.
    assert result["status"] == "judge_failed", result
    assert result["evaluators"] == [], result


def test_the_service_returns_the_evaluators_with_each_result(monkeypatch):
    import main

    monkeypatch.setattr(main, "score_submission", lambda *_args: {
        "finalScore": 70, "rationale": "Fine.", "flags": [], "evaluators": ["technical"],
    })
    request = main.RankRequest(problem=main.Problem(**PROBLEM), submissions=[main.Submission(id="s1", code="print(1)")])
    assert main._score_batch(request)[0]["evaluators"] == ["technical"]
