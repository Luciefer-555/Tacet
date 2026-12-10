import os
import sys
if os.environ.get("NODE_ENV") != "test":
    raise RuntimeError("Ranking test fixtures are available only when NODE_ENV=test.")
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

from calibration_set import (
    CALIBRATION,
    EXPECTED_ORDER,
    expected_ranks,
    spearman,
)


def test_the_set_is_ten_submissions_and_every_one_is_in_the_expected_order():
    assert len(CALIBRATION) == 10
    ids = [entry["id"] for entry in CALIBRATION]
    assert sorted(ids) == sorted(EXPECTED_ORDER), "the yardstick must cover every submission"
    assert len(set(ids)) == 10, "no duplicate ids, or a rank would be ambiguous"


def test_every_submission_carries_a_reason_and_sandbox_results():
    for entry in CALIBRATION:
        assert entry["why"].strip(), f"{entry['id']} needs a reason for its place"
        results = entry["submission"]["testResults"]
        assert len(results) == 5
        assert all("passed" in result for result in results)


def test_the_expected_order_runs_from_correct_to_empty():
    ranks = expected_ranks()
    assert ranks["01-correct-and-fast"] == 1
    assert ranks["10-nearly-empty"] == 10
    # Correct beats incorrect, and efficient beats quadratic.
    assert ranks["03-correct-sorted"] < ranks["04-correct-but-quadratic"]
    assert ranks["04-correct-but-quadratic"] < ranks["06-off-by-one"]
    assert ranks["06-off-by-one"] < ranks["09-hardcoded-answer"]


def test_spearman_is_one_for_the_same_order_and_minus_one_for_the_reverse():
    series = [1, 2, 3, 4, 5]
    assert spearman(series, series) == pytest.approx(1.0)
    assert spearman(series, list(reversed(series))) == pytest.approx(-1.0)


def test_spearman_handles_ties_and_a_flat_series():
    # Two submissions scored the same: the pair shares a rank rather than
    # inventing an order between them.
    assert spearman([1, 2, 3, 4], [1, 2, 2, 4]) == pytest.approx(0.9486832, abs=1e-6)
    # A panel that gave every submission the same score has no order at all,
    # which is exactly the failure this calibration set exists to catch.
    assert spearman([1, 2, 3], [7, 7, 7]) == 0.0


def test_spearman_refuses_series_it_cannot_correlate():
    with pytest.raises(ValueError):
        spearman([1, 2, 3], [1, 2])
    with pytest.raises(ValueError):
        spearman([1], [1])


def test_spearman_is_a_rank_correlation_not_a_value_one():
    # Monotone but wildly non-linear scores still correlate perfectly: the
    # question is the order, never the distance.
    assert spearman([1, 2, 3, 4], [1, 2, 3, 4000]) == pytest.approx(1.0)


def test_the_pass_rates_match_the_sandbox_results_each_submission_carries():
    from calibration_set import BY_ID, pass_rate_of

    assert pass_rate_of(BY_ID["01-correct-and-fast"]["submission"]) == 1.0
    assert pass_rate_of(BY_ID["06-off-by-one"]["submission"]) == pytest.approx(0.6)
    assert pass_rate_of(BY_ID["08-crashes-on-empty-input"]["submission"]) == pytest.approx(0.2)
    assert pass_rate_of(BY_ID["10-nearly-empty"]["submission"]) == 0.0


def test_the_crasher_ranks_below_the_off_by_one_however_the_panel_scored_them():
    """The measured failure: the lean panel gave the 1-of-5 crasher 74 and the
    3-of-5 off-by-one 65. Ordering by the panel puts the crasher first, which is
    exactly the mistake the correctness tier exists to prevent."""
    from calibration_set import final_ordering, tier_of_pass_rate

    lean_scores = {
        "06-off-by-one": 65,
        "08-crashes-on-empty-input": 74,
    }
    assert tier_of_pass_rate(0.6) > tier_of_pass_rate(0.2)
    ordering = final_ordering(lean_scores)
    assert ordering == ["06-off-by-one", "08-crashes-on-empty-input"]


def test_the_ai_score_still_orders_within_one_tier():
    from calibration_set import final_ordering

    # All five of these pass every test, so the panel is what separates them.
    scores = {
        "01-correct-and-fast": 95,
        "02-correct-fast-no-structure": 100,
        "03-correct-sorted": 82,
        "04-correct-but-quadratic": 37,
        "05-correct-copied-verbatim": 95,
    }
    ordering = final_ordering(scores)
    assert ordering[0] == "02-correct-fast-no-structure"
    assert ordering[-1] == "04-correct-but-quadratic"


def test_the_tiered_ordering_beats_ordering_by_the_panel_alone():
    """Measured lean scores, 2026-12-09. The number this asserts is the point of
    the change: correctness-first agrees with the written order better than the
    panel does on its own."""
    from calibration_set import EXPECTED_ORDER, expected_ranks, final_ordering_spearman, spearman

    lean = {
        "01-correct-and-fast": 95,
        "02-correct-fast-no-structure": 100,
        "03-correct-sorted": 82,
        "04-correct-but-quadratic": 37,
        "05-correct-copied-verbatim": 95,
        "06-off-by-one": 65,
        "07-counts-all-not-distinct": 52,
        "08-crashes-on-empty-input": 74,
        "09-hardcoded-answer": 9,
        "10-nearly-empty": 10,
    }
    ranks = expected_ranks()
    panel_only = spearman(
        [ranks[submission_id] for submission_id in EXPECTED_ORDER],
        [-float(lean[submission_id]) for submission_id in EXPECTED_ORDER],
    )
    tiered = final_ordering_spearman(lean)

    assert tiered > panel_only, f"tiered {tiered:.3f} must beat panel-only {panel_only:.3f}"
    assert tiered == pytest.approx(0.939, abs=0.01)


def test_an_unscored_submission_waits_at_the_back_of_its_own_tier():
    from calibration_set import final_ordering

    ordering = final_ordering({
        "01-correct-and-fast": None,
        "02-correct-fast-no-structure": 50,
        "06-off-by-one": 99,
    })
    # Both all-pass submissions come first, the unscored one behind the scored
    # one, and the off-by-one last whatever its 99 says.
    assert ordering == ["02-correct-fast-no-structure", "01-correct-and-fast", "06-off-by-one"]
