"""The live check's stop rule: stop only on a failure that sent no request."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))

from live_check_rules import is_unsent_failure, summarize_setting


def test_a_failure_that_sent_no_request_stops_the_run():
    assert is_unsent_failure({"ok": False, "seconds": 0.0, "requestsSentToNetwork": 0})


def test_a_5xx_that_was_sent_and_answered_does_not_stop_the_run():
    assert not is_unsent_failure({"ok": False, "seconds": 0.1, "requestsSentToNetwork": 1,
                                  "panelError": "InternalServerError: Error code: 502"})


def test_a_slow_failure_with_no_request_sent_still_stops_the_run():
    assert is_unsent_failure({"ok": False, "seconds": 40.0, "requestsSentToNetwork": 0})


def test_an_attempt_that_answered_never_stops_the_run():
    assert not is_unsent_failure({"ok": True, "seconds": 0.1})


def test_a_setting_summary_gives_spread_cut_off_rate_and_counts():
    rows = [
        {"run": 1, "id": "wrong", "status": "scored", "score": 65, "band": "60-69", "cutOffReplies": 0, "calls": 2,
         "seconds": 40.0, "flags": ["mask_bug"], "serverErrors": 0},
        {"run": 2, "id": "wrong", "status": "scored", "score": 75, "band": "70-79", "cutOffReplies": 1, "calls": 3,
         "seconds": 60.0, "flags": ["incorrect_logic"], "serverErrors": 1},
        {"run": 1, "id": "injection", "status": "judge_failed", "score": None, "band": None, "cutOffReplies": 2,
         "calls": 2, "seconds": 200.0, "flags": ["judge_failed", "prompt_injection: x"], "serverErrors": 0},
    ]
    summary = summarize_setting(rows)
    assert summary["perSubmission"]["wrong"]["spread"] == 10
    assert summary["perSubmission"]["wrong"]["bands"] == ["60-69", "70-79"]
    assert summary["perSubmission"]["injection"]["injectionFlagged"] == [True]
    assert summary["cutOffRate"] == round(3 / 7, 3)
    assert summary["needsRetry"] == 1
    assert summary["serverErrors"] == 1


def test_a_setting_summary_gives_the_evaluator_loop_rate():
    rows = [
        {"run": 1, "id": "messy-b", "status": "judge_failed", "score": None, "band": None, "cutOffReplies": 2,
         "calls": 2, "seconds": 200.0, "flags": [], "serverErrors": 0, "evaluatorCalls": 2, "evaluatorCutOffs": 2},
        {"run": 2, "id": "messy-b", "status": "scored", "score": 80, "band": "80-89", "cutOffReplies": 0,
         "calls": 2, "seconds": 50.0, "flags": [], "serverErrors": 0, "evaluatorCalls": 1, "evaluatorCutOffs": 0},
    ]
    summary = summarize_setting(rows)
    assert summary["evaluatorCalls"] == 3
    assert summary["evaluatorLoopRate"] == round(2 / 3, 3)


def test_a_call_is_attributed_to_the_evaluator_by_its_system_prompt():
    from live_check_rules import call_role
    assert call_role({"messages": [{"role": "system", "content": "... End your message with: TECHNICAL_SCORE: <number>"}]}) == "evaluator"
    assert call_role({"messages": [{"role": "system", "content": "You are the RankingJudge."}]}) == "judge"
    assert call_role({}) == "judge"
