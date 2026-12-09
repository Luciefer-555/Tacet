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
