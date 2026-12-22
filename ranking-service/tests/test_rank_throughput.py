"""A ranking job scores several submissions at once and hands back what it did not start.

Measured on 2026-12-22 (docs/LIVE-CHECKS-2026-12.md): one submission takes a
median of 53 s and two model calls, scored one after another, so 30 submissions
needed about 46 minutes while a job may run for 10. These tests pin the
replacement: submissions are scored in parallel up to NIM_MAX_CONCURRENCY
(default 6), and a job stops *starting* submissions at a cutoff, returning the
rest as "deferred" so the app requeues them for the next chunk instead of
losing the whole job to the deadline.
"""
import os
import sys
if os.environ.get("NODE_ENV") != "test":
    raise RuntimeError("Ranking test fixtures are available only when NODE_ENV=test.")
import threading
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("NVIDIA_API_KEY", "test-only-dummy-key")

import main
import nim_transport

PROBLEM = {"title": "ReLU", "description": "Apply ReLU.", "problemFormat": "coding", "language": "python"}


def request_of(count):
    return main.RankRequest(problem=main.Problem(**PROBLEM),
                            submissions=[main.Submission(id=f"s{i}", code=f"print({i})") for i in range(count)])


def scored(submission_id):
    return {"status": "scored", "finalScore": 70, "rationale": "ok", "flags": [], "evaluators": ["technical"]}


def test_the_default_concurrency_is_six(monkeypatch):
    monkeypatch.delenv("NIM_MAX_CONCURRENCY", raising=False)
    assert nim_transport.rate_limit_settings()["max_concurrency"] == 6


def test_submissions_are_scored_in_parallel_up_to_the_configured_concurrency(monkeypatch):
    monkeypatch.setenv("NIM_MAX_CONCURRENCY", "3")
    lock = threading.Lock()
    in_flight = {"now": 0, "most": 0}

    def score(problem, submission, siblings):
        with lock:
            in_flight["now"] += 1
            in_flight["most"] = max(in_flight["most"], in_flight["now"])
        time.sleep(0.05)
        with lock:
            in_flight["now"] -= 1
        return scored(submission["id"])

    monkeypatch.setattr(main, "score_submission", score)
    rows = main._score_batch(request_of(9))
    assert in_flight["most"] == 3, "three at once, never more"
    assert [row["submissionId"] for row in rows] == [f"s{i}" for i in range(9)], "results keep submission order"


def test_a_job_starts_no_submission_after_the_cutoff_and_returns_the_rest_as_deferred(monkeypatch):
    monkeypatch.setenv("NIM_MAX_CONCURRENCY", "1")
    now = {"t": 0.0}
    monkeypatch.setattr(main, "_monotonic", lambda: now["t"])

    def score(problem, submission, siblings, **_options):
        now["t"] += main.RANK_JOB_START_CUTOFF_SECONDS / 2 + 1  # two submissions pass the cutoff
        return scored(submission["id"])

    monkeypatch.setattr(main, "score_submission", score)
    main.RANK_JOBS["chunked"] = {"status": "running", "createdAt": time.time()}
    main._run_rank_job("chunked", request_of(5))
    job = main.RANK_JOBS["chunked"]
    assert job["status"] == "done"
    assert [row["submissionId"] for row in job["results"]] == ["s0", "s1"]
    assert job["deferred"] == ["s2", "s3", "s4"]
    body = main.get_rank_job("chunked")
    assert body["deferred"] == ["s2", "s3", "s4"], "the app reads deferred ids from the job"


def test_a_job_stops_inside_the_deadline_even_with_worst_case_calls():
    # Worst case per model call: a cut-off reply and its retry, each running to
    # the 150 s read timeout. No fixed cutoff can absorb several of those, so a
    # job has a hard budget under the 10-minute deadline, every call inside it
    # gets at most the time left, and a submission started late still has room
    # for one worst-case call pair before the budget ends.
    import agents
    import nim_transport
    assert main.RANK_JOB_BUDGET_SECONDS < main.RANK_JOB_DEADLINE_SECONDS
    worst_call = nim_transport.DEFAULT_TIMEOUT_SECONDS
    assert main.RANK_JOB_START_CUTOFF_SECONDS + 2 * worst_call <= main.RANK_JOB_BUDGET_SECONDS
    assert agents.RANKING_MAX_TOKENS / 59 < worst_call


def test_each_submission_in_a_job_is_given_the_job_budget_as_its_deadline(monkeypatch):
    monkeypatch.setenv("NIM_MAX_CONCURRENCY", "2")
    monkeypatch.setattr(main, "_monotonic", lambda: 1000.0)
    seen = []

    def score(problem, submission, siblings, deadline=None):
        seen.append(deadline)
        return scored(submission["id"])

    monkeypatch.setattr(main, "score_submission", score)
    main.RANK_JOBS["budget"] = {"status": "running", "createdAt": time.time()}
    main._run_rank_job("budget", request_of(3))
    assert seen == [1000.0 + main.RANK_JOB_BUDGET_SECONDS] * 3


def test_a_submission_that_runs_out_of_job_time_is_deferred_not_failed(monkeypatch):
    import agents
    monkeypatch.setenv("NIM_MAX_CONCURRENCY", "1")

    def score(problem, submission, siblings, deadline=None):
        if submission["id"] == "s1":
            raise agents.ScoringDeadlineReached("out of job time")
        return scored(submission["id"])

    monkeypatch.setattr(main, "score_submission", score)
    main.RANK_JOBS["late"] = {"status": "running", "createdAt": time.time()}
    main._run_rank_job("late", request_of(3))
    job = main.RANK_JOBS["late"]
    assert job["status"] == "done"
    assert [row["submissionId"] for row in job["results"]] == ["s0", "s2"]
    assert job["deferred"] == ["s1"], "requeued for the next chunk with no attempt used"


def test_each_result_carries_its_cut_off_reply_count_and_the_log_says_it(monkeypatch, capsys):
    def score(problem, submission, siblings, **_options):
        return {**scored(submission["id"]), "cutOffReplies": 2}

    monkeypatch.setattr(main, "score_submission", score)
    rows = main._score_batch(request_of(1))
    assert rows[0]["cutOffReplies"] == 2
    out = capsys.readouterr().out
    assert "[rank] s0: 2 cut-off or empty model replies" in out


def test_the_plain_rank_endpoint_scores_everything_without_a_cutoff(monkeypatch):
    monkeypatch.setenv("NIM_MAX_CONCURRENCY", "1")
    now = {"t": 0.0}
    monkeypatch.setattr(main, "_monotonic", lambda: now["t"])

    def score(problem, submission, siblings):
        now["t"] += main.RANK_JOB_START_CUTOFF_SECONDS
        return scored(submission["id"])

    monkeypatch.setattr(main, "score_submission", score)
    assert len(main.rank(request_of(3))["results"]) == 3


def test_a_job_whose_started_submissions_all_raise_fails_even_when_some_were_deferred(monkeypatch):
    # An outage is still an outage when the cutoff left some submissions unstarted.
    monkeypatch.setenv("NIM_MAX_CONCURRENCY", "1")
    now = {"t": 0.0}
    monkeypatch.setattr(main, "_monotonic", lambda: now["t"])

    def broken(problem, submission, siblings, **_options):
        now["t"] += main.RANK_JOB_START_CUTOFF_SECONDS + 1
        raise RuntimeError("down")

    monkeypatch.setattr(main, "score_submission", broken)
    main.RANK_JOBS["outage"] = {"status": "running", "createdAt": time.time()}
    main._run_rank_job("outage", request_of(3))
    assert main.RANK_JOBS["outage"]["status"] == "failed"


def test_each_job_gets_its_own_budget_from_its_own_start(monkeypatch):
    monkeypatch.setenv("NIM_MAX_CONCURRENCY", "1")
    clock = {"t": 1000.0}
    monkeypatch.setattr(main, "_monotonic", lambda: clock["t"])
    seen = []

    def score(problem, submission, siblings, deadline=None):
        seen.append(deadline)
        return scored(submission["id"])

    monkeypatch.setattr(main, "score_submission", score)
    for job_id, start in (("first", 1000.0), ("second", 5000.0)):
        clock["t"] = start
        main.RANK_JOBS[job_id] = {"status": "running", "createdAt": time.time()}
        main._run_rank_job(job_id, request_of(1))
    assert seen == [1000.0 + main.RANK_JOB_BUDGET_SECONDS, 5000.0 + main.RANK_JOB_BUDGET_SECONDS]


def test_an_exhausted_deadline_is_logged_with_the_seconds_left_and_never_judge_failed(monkeypatch, capsys):
    import agents
    monkeypatch.setenv("NIM_MAX_CONCURRENCY", "1")

    def score(problem, submission, siblings, deadline=None):
        raise agents.ScoringDeadlineReached("out of job time", remaining_seconds=2.34)

    monkeypatch.setattr(main, "score_submission", score)
    main.RANK_JOBS["spent"] = {"status": "running", "createdAt": time.time()}
    main._run_rank_job("spent", request_of(1))
    job = main.RANK_JOBS["spent"]
    assert job["status"] == "done" and job["results"] == [] and job["deferred"] == ["s0"]
    log = capsys.readouterr().out
    assert "[rank] s0: deadline exhausted, 2.3 s left, deferred" in log
    assert "judge_failed" not in log
