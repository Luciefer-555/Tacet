"""RANKING_SCORE_MODE=rubric: the model judges each criterion, code computes the score.

Off by default. With it on, a finalScore the model writes is ignored: the
weighted score comes from per-criterion judgments in plain code, so the number
a company sees as a band can be traced to what was judged.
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

ALL_FOUR = {"correctness": 4, "readability": 4, "simplicity": 4, "error_handling": 4, "tests": 4}
PROBLEM = {"title": "Sum", "description": "Print the sum.", "problemFormat": "coding", "language": "python"}
SUBMISSION = {"_id": "s1", "language": "python", "code": "print(1)\n", "testResults": [{"passed": True}]}


# ------------------------------------------------------------------ the mode

def test_the_score_mode_is_off_by_default(monkeypatch):
    monkeypatch.delenv("RANKING_SCORE_MODE", raising=False)
    assert agents.ranking_score_mode() == "off"


@pytest.mark.parametrize("value,expected", [
    ("off", "off"), ("", "off"), ("   ", "off"),
    ("rubric", "rubric"), ("RUBRIC", "rubric"), (" rubric ", "rubric"),
    ("on", "off"), ("true", "off"), ("weighted", "off"),
])
def test_only_rubric_turns_it_on(monkeypatch, value, expected):
    monkeypatch.setenv("RANKING_SCORE_MODE", value)
    assert agents.ranking_score_mode() == expected


# ------------------------------------------------------------ the arithmetic

def test_full_marks_everywhere_is_100_and_nothing_is_0():
    assert agents.compute_rubric_score(ALL_FOUR, security_tagged=False, explain_score=100) == (100, [])
    zeros = {key: 0 for key in ALL_FOUR}
    assert agents.compute_rubric_score(zeros, security_tagged=False, explain_score=0) == (0, [])


def test_the_weights_are_applied_in_code():
    # correctness 30, readability 15, simplicity 15, error handling 15, tests 10,
    # understanding 15. Only correctness at full marks: 30 of 100.
    judged = {**{key: 0 for key in ALL_FOUR}, "correctness": 4}
    assert agents.compute_rubric_score(judged, security_tagged=False, explain_score=0) == (30, [])
    # Understanding alone at full marks: 15 of 100.
    zeros = {key: 0 for key in ALL_FOUR}
    assert agents.compute_rubric_score(zeros, security_tagged=False, explain_score=100) == (15, [])


def test_security_counts_only_on_a_security_tagged_problem():
    untagged = agents.compute_rubric_score({**ALL_FOUR, "security": 0}, security_tagged=False, explain_score=100)
    assert untagged == (100, []), "security judged on an untagged problem must not count"
    tagged = agents.compute_rubric_score({**ALL_FOUR, "security": 0}, security_tagged=True, explain_score=100)
    # security weighs 15 of 115.
    assert tagged == (round(100 * 100 / 115), [])


def test_a_tagged_problem_without_a_security_judgment_is_incomplete():
    assert agents.compute_rubric_score(ALL_FOUR, security_tagged=True, explain_score=100) == (None, ["rubric_incomplete"])


def test_no_explain_round_leaves_understanding_out_rather_than_zero():
    judged = {**{key: 0 for key in ALL_FOUR}, "correctness": 4}
    score, flags = agents.compute_rubric_score(judged, security_tagged=False, explain_score=None)
    assert score == round(100 * 30 / 85), "understanding must be left out of the weights, not counted as 0"
    assert flags == ["understanding_not_assessed"]


@pytest.mark.parametrize("bad", [5, -1, 2.5, "3", True, None, float("nan")])
def test_an_out_of_range_or_wrong_type_judgment_produces_no_score(bad):
    judged = {**ALL_FOUR, "readability": bad}
    assert agents.compute_rubric_score(judged, security_tagged=False, explain_score=50) == (None, ["rubric_incomplete"])


def test_a_missing_criterion_produces_no_score():
    judged = {key: value for key, value in ALL_FOUR.items() if key != "tests"}
    assert agents.compute_rubric_score(judged, security_tagged=False, explain_score=50) == (None, ["rubric_incomplete"])


@pytest.mark.parametrize("bad", [-1, 101, True, "80", float("inf")])
def test_an_invalid_explain_score_is_not_assessed(bad):
    assert agents.compute_rubric_score(ALL_FOUR, security_tagged=False, explain_score=bad) == (100, ["understanding_not_assessed"])


# ---------------------------------------------------------------- the prompt

def test_off_mode_keeps_asking_the_judge_for_a_final_score():
    _e, judge, _p = agents.build_agents(is_coding=True, panel=agents.PANELS["lean"], score_mode="off")
    assert '"finalScore"' in judge.system_message
    assert '"criteria"' not in judge.system_message


@pytest.mark.parametrize("is_coding", [True, False])
def test_rubric_mode_asks_for_judgments_and_no_final_score(is_coding):
    _e, judge, _p = agents.build_agents(is_coding=is_coding, panel=agents.PANELS["lean"], score_mode="rubric")
    message = judge.system_message
    assert '"finalScore"' not in message
    assert '"criteria"' in message
    for key in ALL_FOUR:
        assert f'"{key}"' in message, key
    assert '"security"' not in message, "an untagged problem must not be judged on security"
    assert '"understanding"' not in message, "understanding comes from the explain round, not this model"


def test_rubric_mode_asks_for_security_on_a_tagged_problem():
    _e, judge, _p = agents.build_agents(
        is_coding=True, panel=agents.PANELS["lean"], score_mode="rubric", security_tagged=True,
    )
    assert '"security"' in judge.system_message


# ------------------------------------------------------------- end to end

def _fake_model(monkeypatch, content):
    def reply(_request):
        return httpx.Response(200, json={
            "id": "fake", "object": "chat.completion", "model": agents.NVIDIA_MODEL,
            "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": content}}],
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


def test_rubric_mode_ignores_a_final_score_the_model_wrote(monkeypatch):
    monkeypatch.setenv("RANKING_SCORE_MODE", "rubric")
    _fake_model(monkeypatch, json.dumps({"finalScore": 99, "criteria": {**{k: 0 for k in ALL_FOUR}, "correctness": 4},
                                         "rationale": "Correct only.", "flags": []}))
    result = agents.score_submission(PROBLEM, {**SUBMISSION, "explainScore": 0}, [])
    assert result["finalScore"] == 30, result
    assert result["rationale"] == "Correct only."


def test_rubric_mode_with_no_judgments_gives_no_score(monkeypatch):
    monkeypatch.setenv("RANKING_SCORE_MODE", "rubric")
    _fake_model(monkeypatch, json.dumps({"finalScore": 99, "rationale": "x", "flags": []}))
    result = agents.score_submission(PROBLEM, SUBMISSION, [])
    assert result["finalScore"] is None
    # No score is a judge failure: retried, then reported, never stored as a number.
    assert result["status"] == "judge_failed"
    assert set(result["failures"]) == {"rubric_incomplete"}


def test_off_mode_still_uses_the_judges_final_score(monkeypatch):
    monkeypatch.delenv("RANKING_SCORE_MODE", raising=False)
    _fake_model(monkeypatch, json.dumps({"finalScore": 77, "rationale": "x", "flags": []}))
    assert agents.score_submission(PROBLEM, SUBMISSION, [])["finalScore"] == 77


# ---------------------------------------------------------------- the service

def test_the_service_accepts_the_tag_and_the_explain_score():
    import main

    problem = main.Problem(**PROBLEM, securityTagged=True)
    submission = main.Submission(id="s1", code="print(1)", explainScore=72)
    assert problem.securityTagged is True
    assert submission.explainScore == 72
    with pytest.raises(Exception):
        main.Submission(id="s1", explainScore=101)
