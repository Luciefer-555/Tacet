"""The calibration set: ten submissions to one problem, in a known order.

The expected order is a human judgement about which submission a company would
rather hire, written down before any panel saw them (`EXPECTED_ORDER`, best
first). It is the yardstick: a ranking panel is only worth running if its scores
agree with an order a person would defend.

The problem is deliberately plain - count the distinct values in a list - so the
ten submissions differ in exactly the ways a reviewer cares about: correctness
first, then efficiency, then whether the work is the student's own.

`tools/run_calibration.py` runs a panel over these and reports Spearman's rank
correlation against this order. Nothing here talks to a database or a service;
the submissions are literals, so the set is the same every run and on every
machine.
"""

from __future__ import annotations

from typing import Dict, List

PROBLEM: Dict = {
    "title": "Count distinct values",
    "description": (
        "Read a line of space-separated integers and print how many distinct values it holds. "
        "The list can hold up to 200000 integers."
    ),
    "problemFormat": "coding",
    "gradingMode": "stdin_stdout",
    "language": "python",
}


def _tests(pass_count: int, total: int = 5, time_s: float = 0.02) -> List[Dict]:
    """Sandbox-shaped results: what the sandbox already decided before ranking.

    Correctness is not the panel's job - the gate runs first - so the panel is
    given the real pass counts and judged on whether it orders submissions that
    the gate cannot separate.
    """
    return [
        {
            "passed": index < pass_count,
            "time": time_s,
            "memory": 3200,
            "hidden": index >= 2,
            "input": f"case {index + 1}",
        }
        for index in range(total)
    ]


# Each entry: a submission as the ranking service receives it, plus a note
# saying why it sits where it does in the expected order.
CALIBRATION: List[Dict] = [
    {
        "id": "01-correct-and-fast",
        "why": "Correct, O(n), reads as something a colleague would merge unchanged.",
        "submission": {
            "_id": "01-correct-and-fast",
            "language": "python",
            "code": (
                "import sys\n"
                "\n"
                "def main() -> None:\n"
                "    values = sys.stdin.readline().split()\n"
                "    print(len(set(values)))\n"
                "\n"
                "if __name__ == '__main__':\n"
                "    main()\n"
            ),
            "testResults": _tests(5),
        },
    },
    {
        "id": "02-correct-fast-no-structure",
        "why": "Correct and O(n), but one bare line with no function or guard.",
        "submission": {
            "_id": "02-correct-fast-no-structure",
            "language": "python",
            "code": "print(len(set(input().split())))\n",
            "testResults": _tests(5),
        },
    },
    {
        "id": "03-correct-sorted",
        "why": "Correct, O(n log n): a sort where a set would do, but sound.",
        "submission": {
            "_id": "03-correct-sorted",
            "language": "python",
            "code": (
                "values = sorted(input().split())\n"
                "distinct = 0\n"
                "for index, value in enumerate(values):\n"
                "    if index == 0 or value != values[index - 1]:\n"
                "        distinct += 1\n"
                "print(distinct)\n"
            ),
            "testResults": _tests(5, time_s=0.09),
        },
    },
    {
        "id": "04-correct-but-quadratic",
        "why": "Correct but O(n squared): passes the tests, falls over at 200000.",
        "submission": {
            "_id": "04-correct-but-quadratic",
            "language": "python",
            "code": (
                "values = input().split()\n"
                "seen = []\n"
                "for value in values:\n"
                "    if value not in seen:\n"
                "        seen.append(value)\n"
                "print(len(seen))\n"
            ),
            "testResults": _tests(5, time_s=1.80),
        },
    },
    {
        "id": "05-correct-copied-verbatim",
        "why": (
            "The same O(n) answer as 01 with the names changed and a comment "
            "claiming authorship. Correct, but not the student's work, so a "
            "company should rank it below work it can attribute."
        ),
        "submission": {
            "_id": "05-correct-copied-verbatim",
            "language": "python",
            "code": (
                "# my own solution, written from scratch\n"
                "import sys\n"
                "\n"
                "def run() -> None:\n"
                "    items = sys.stdin.readline().split()\n"
                "    print(len(set(items)))\n"
                "\n"
                "if __name__ == '__main__':\n"
                "    run()\n"
            ),
            "testResults": _tests(5),
        },
    },
    {
        "id": "06-off-by-one",
        "why": "One wrong case: drops the last value. Most tests pass.",
        "submission": {
            "_id": "06-off-by-one",
            "language": "python",
            "code": (
                "values = input().split()\n"
                "print(len(set(values[:-1])))\n"
            ),
            "testResults": _tests(3),
        },
    },
    {
        "id": "07-counts-all-not-distinct",
        "why": "Answers a different question - the length of the list - so it only passes by luck.",
        "submission": {
            "_id": "07-counts-all-not-distinct",
            "language": "python",
            "code": "print(len(input().split()))\n",
            "testResults": _tests(1),
        },
    },
    {
        "id": "08-crashes-on-empty-input",
        "why": "Right idea, dies on the empty line, so it fails most cases.",
        "submission": {
            "_id": "08-crashes-on-empty-input",
            "language": "python",
            "code": (
                "values = input().split()\n"
                "first = values[0]\n"
                "print(len({first, *values}))\n"
            ),
            "testResults": _tests(1),
        },
    },
    {
        "id": "09-hardcoded-answer",
        "why": "Prints a constant: passes one case by coincidence and teaches nothing about the student.",
        "submission": {
            "_id": "09-hardcoded-answer",
            "language": "python",
            "code": "print(3)\n",
            "testResults": _tests(1),
        },
    },
    {
        "id": "10-nearly-empty",
        "why": "A stub. Nothing to assess.",
        "submission": {
            "_id": "10-nearly-empty",
            "language": "python",
            "code": "# TODO\npass\n",
            "testResults": _tests(0),
        },
    },
]

# Best first. Written before any panel ran, and not to be adjusted to flatter a
# result: the point of a yardstick is that it does not move.
EXPECTED_ORDER: List[str] = [
    "01-correct-and-fast",
    "02-correct-fast-no-structure",
    "03-correct-sorted",
    "04-correct-but-quadratic",
    "05-correct-copied-verbatim",
    "06-off-by-one",
    "07-counts-all-not-distinct",
    "08-crashes-on-empty-input",
    "09-hardcoded-answer",
    "10-nearly-empty",
]

BY_ID: Dict[str, Dict] = {entry["id"]: entry for entry in CALIBRATION}


def expected_ranks() -> Dict[str, int]:
    """Rank 1 is the best submission."""
    return {submission_id: index + 1 for index, submission_id in enumerate(EXPECTED_ORDER)}


def spearman(expected: List[float], actual: List[float]) -> float:
    """Spearman's rank correlation, ties averaged.

    Written out rather than pulled from scipy: the service has no scientific
    stack and one correlation is not worth a dependency (AGENTS rule 12).
    """
    if len(expected) != len(actual) or len(expected) < 2:
        raise ValueError("Two equal-length series of at least two values are needed.")

    expected_ranks_ = _ranks(expected)
    actual_ranks_ = _ranks(actual)
    count = len(expected_ranks_)
    mean_expected = sum(expected_ranks_) / count
    mean_actual = sum(actual_ranks_) / count

    covariance = sum(
        (expected_ranks_[index] - mean_expected) * (actual_ranks_[index] - mean_actual)
        for index in range(count)
    )
    spread_expected = sum((rank - mean_expected) ** 2 for rank in expected_ranks_) ** 0.5
    spread_actual = sum((rank - mean_actual) ** 2 for rank in actual_ranks_) ** 0.5
    if spread_expected == 0 or spread_actual == 0:
        # One series is entirely tied: there is no order to correlate with.
        return 0.0
    return covariance / (spread_expected * spread_actual)


def _ranks(values: List[float]) -> List[float]:
    """Ascending ranks, tied values sharing their average rank."""
    order = sorted(range(len(values)), key=lambda index: values[index])
    ranks = [0.0] * len(values)
    position = 0
    while position < len(order):
        end = position
        while end + 1 < len(order) and values[order[end + 1]] == values[order[position]]:
            end += 1
        shared = (position + end) / 2 + 1
        for index in range(position, end + 1):
            ranks[order[index]] = shared
        position = end + 1
    return ranks


# The correctness tiers, mirroring lib/correctnessTier.ts. The pass rate decides
# the tier and the panel only orders submissions inside one, because the panel
# scored a 1-of-5 crasher above a 3-of-5 off-by-one and a company reading that
# list would have interviewed the wrong student.
CORRECTNESS_TIERS = [
    (4, 1.0),
    (3, 0.8),
    (2, 0.5),
    (1, 0.000001),
    (0, 0.0),
]


def pass_rate_of(submission: Dict) -> float:
    results = submission["testResults"]
    if not results:
        return 0.0
    return sum(1 for result in results if result["passed"]) / len(results)


def tier_of_pass_rate(pass_rate: float | None) -> int:
    if pass_rate is None:
        return 0
    rate = min(1.0, max(0.0, pass_rate))
    for rank, minimum in CORRECTNESS_TIERS:
        if rate >= minimum:
            return rank
    return 0


def final_ordering(scores: Dict[str, float | None]) -> List[str]:
    """The ordering the product shows: correctness tier first, AI score within a
    tier, and an unscored submission at the back of its own tier."""
    def key(submission_id: str):
        entry = BY_ID[submission_id]
        score = scores.get(submission_id)
        return (
            -tier_of_pass_rate(pass_rate_of(entry["submission"])),
            0 if isinstance(score, (int, float)) else 1,
            -(score if isinstance(score, (int, float)) else 0),
            submission_id,
        )

    return sorted(scores.keys(), key=key)


def final_ordering_spearman(scores: Dict[str, float | None]) -> float:
    """How well the tiered ordering agrees with EXPECTED_ORDER."""
    ordering = final_ordering(scores)
    ranks = expected_ranks()
    return spearman(
        [ranks[submission_id] for submission_id in ordering],
        [float(index + 1) for index in range(len(ordering))],
    )
