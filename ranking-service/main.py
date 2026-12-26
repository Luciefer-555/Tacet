import sys
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

import re
import json
import sqlite3
import hmac
import os
import threading
import time
import uuid
from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException, UploadFile, File, Form
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from typing import List, Optional, Any
from nim_transport import rate_limit_settings
from agents import ConfigurationError, ModelUnavailableError, ScoringDeadlineReached, score_submission, generate_variants, generate_and_verify_test_cases, read_explanation, advise_answer
from sand_flea import UnreadableDocumentError, extract_document

def require_ranking_service_secret(x_ranking_service_secret: str | None = Header(default=None)):
    expected = os.environ.get("RANKING_SERVICE_SECRET")
    if not expected:
        raise HTTPException(status_code=503, detail="Service authentication is not configured.")
    if not x_ranking_service_secret or not hmac.compare_digest(x_ranking_service_secret, expected):
        raise HTTPException(status_code=401, detail="Invalid service credentials.")


app = FastAPI(dependencies=[Depends(require_ranking_service_secret)])
MAX_DOCUMENT_SIZE_BYTES = 15 * 1024 * 1024


@app.on_event("startup")
async def validate_production_environment():
    """Refuse to start without the configuration the service cannot work without.

    NVIDIA_API_KEY is required in every environment, not only in production: a
    ranking service that cannot reach the model is misconfigured, and the error
    belongs at startup rather than deep inside the OpenAI client on the first
    request. RANKING_SERVICE_SECRET stays production-only, because a local run
    may legitimately be unauthenticated.
    """
    if not (os.environ.get("NVIDIA_API_KEY") or "").strip():
        raise RuntimeError(
            "Missing required environment variable: NVIDIA_API_KEY. "
            "Put it in ranking-service/.env or the service environment."
        )
    if os.environ.get("NODE_ENV") != "production":
        return
    missing = [name for name in ("RANKING_SERVICE_SECRET",) if not os.environ.get(name, "").strip()]
    if missing:
        raise RuntimeError("Missing required production environment variable(s): " + ", ".join(missing))


class Problem(BaseModel):
    title: str
    description: str
    requiredSkills: Optional[list] = []
    problemFormat: Optional[str] = "open_ended"
    language: Optional[str] = None
    # Whether the problem carries the "security" skill tag. Only then is the
    # security criterion judged under RANKING_SCORE_MODE=rubric.
    securityTagged: Optional[bool] = False


MAX_SUBMISSION_CHARS = 64 * 1024


class Submission(BaseModel):
    id: str = Field(max_length=64)
    content: Optional[str] = Field(default="", max_length=MAX_SUBMISSION_CHARS)
    code: Optional[str] = Field(default=None, max_length=MAX_SUBMISSION_CHARS)
    language: Optional[str] = None
    testResults: Optional[list] = []
    stageIndex: Optional[int] = Field(default=None, ge=0, le=9)
    stageTitle: Optional[str] = Field(default=None, max_length=160)
    stageDescription: Optional[str] = Field(default=None, max_length=65536)


class RankRequest(BaseModel):
    problem: Problem
    submissions: List[Submission]


JUDGE_FAILED_RATIONALE = "The AI judge could not score this submission. Retry ranking for this submission."


# A job's hard time budget, under the app's and the service's 10-minute job
# deadline. Worst case per model call is a cut-off reply plus its retry, each
# up to the 150 s read timeout, so no start cutoff alone can bound a job: every
# submission is scored with the budget's end as its deadline, no call runs past
# it, and one that reaches it is handed back as deferred.
RANK_JOB_BUDGET_SECONDS = 540
# A job stops *starting* submissions this long after it began, so one started
# just before still has room for one worst-case call pair (2 x 150 s) inside the
# budget. The rest are returned as "deferred" and the app requeues them for the
# next chunk.
RANK_JOB_START_CUTOFF_SECONDS = 240
_monotonic = time.monotonic


def _score_one(req: RankRequest, index: int, all_submissions: list, deadline: Optional[float] = None):
    """Score one submission. Returns (row or None, raised); raises ScoringDeadlineReached."""
    submission = req.submissions[index]
    siblings = [s for j, s in enumerate(all_submissions) if j != index]
    problem = req.problem.dict()
    if submission.stageIndex is not None:
        problem = {**problem, 'title': submission.stageTitle or problem['title'],
                   'description': submission.stageDescription or problem['description']}
    try:
        if deadline is None:
            score_result = score_submission(problem, submission.dict(), siblings)
        else:
            score_result = score_submission(problem, submission.dict(), siblings, deadline=deadline)
    except (ConfigurationError, ScoringDeadlineReached):
        raise
    except ModelUnavailableError:
        print("[rank] the model did not answer for one submission; it is left for the queue", flush=True)
        return None, True
    except Exception as error:  # the class name only; details stay out of the result
        print(f"[rank] scoring one submission failed: {type(error).__name__}", flush=True)
        score_result = {"status": "judge_failed", "finalScore": None, "rationale": JUDGE_FAILED_RATIONALE,
                        "flags": ["judge_failed"], "evaluators": [], "failures": [type(error).__name__]}
        raised = True
    else:
        raised = False
    status = score_result.get("status") or ("scored" if score_result.get("finalScore") is not None else "judge_failed")
    row = {
        "submissionId": submission.id,
        "status": status,
        "finalScore": score_result.get("finalScore") if status == "scored" else None,
        "rationale": score_result.get("rationale"),
        "flags": score_result.get("flags", []),
        "evaluators": score_result.get("evaluators", []),
        "samples": score_result.get("samples", []),
        "failures": score_result.get("failures", []),
        "cutOffReplies": score_result.get("cutOffReplies", 0),
    }
    # Measures how often the model loops into its token cap (docs/LIVE-CHECKS-2026-12.md).
    print(f"[rank] {submission.id}: {row['cutOffReplies']} cut-off or empty model replies, {status}", flush=True)
    if score_result.get("injection"):
        row["injection"] = score_result["injection"]
    return row, raised


def _score_chunk(req: RankRequest, start_cutoff_seconds: Optional[float] = None):
    """Score submissions in parallel, up to NIM_MAX_CONCURRENCY at once.

    Each submission is scored on its own. One whose scoring raises becomes
    "judge_failed" and the rest keep their scores. A submission the model never
    answered for (ModelUnavailableError) gets no result at all, so the app
    requeues it with its back-off. With a cutoff, no submission starts once the
    cutoff has passed; those are returned as deferred ids, in submission order.
    If every submission that started raised, that is an outage rather than a
    verdict on each student, so the batch fails and the app requeues all of it.

    Returns (results in submission order, deferred ids).
    """
    all_submissions = [s.dict() for s in req.submissions]
    count = len(req.submissions)
    workers = max(1, min(rate_limit_settings()["max_concurrency"], count or 1))
    started_at = _monotonic()
    deadline = started_at + RANK_JOB_BUDGET_SECONDS if start_cutoff_seconds is not None else None
    lock = threading.Lock()
    next_index = [0]
    rows: list = [None] * count
    raised_flags: list = [False] * count
    started: list = [False] * count
    deferred: list = []
    fatal: list = []

    def worker():
        while True:
            with lock:
                if fatal or next_index[0] >= count:
                    return
                index = next_index[0]
                next_index[0] += 1
                if start_cutoff_seconds is not None and _monotonic() - started_at > start_cutoff_seconds:
                    deferred.append(index)
                    continue
                started[index] = True
            try:
                rows[index], raised_flags[index] = _score_one(req, index, all_submissions, deadline)
            except ScoringDeadlineReached as reached:
                # Out of job time: not judged, so not a failure. Next chunk.
                left = reached.remaining_seconds
                left_text = "unknown" if left is None else f"{max(left, 0.0):.1f} s"
                print(f"[rank] {req.submissions[index].id}: deadline exhausted, {left_text} left, deferred", flush=True)
                with lock:
                    started[index] = False
                    deferred.append(index)
            except ConfigurationError as error:
                with lock:
                    fatal.append(error)
                return

    threads = [threading.Thread(target=worker, daemon=True) for _ in range(workers)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    if fatal:
        raise fatal[0]

    started_count = sum(started)
    if started_count and sum(raised_flags) == started_count:
        raise RuntimeError("Every submission in the batch failed to score.")
    results = [row for row in rows if row is not None]
    return results, [req.submissions[index].id for index in sorted(deferred)]


def _score_batch(req: RankRequest) -> list:
    """Score every submission (no cutoff)."""
    results, _deferred = _score_chunk(req)
    return results


@app.post("/rank")
def rank(req: RankRequest):
    return {"results": _score_batch(req)}


# Background ranking jobs. A batch can take minutes (one agent conversation per
# submission), longer than an app request may stay open, so the app starts a job
# and polls it. Jobs live in process memory: after a restart an unknown job id
# returns 404 and the app asks the reviewer to rank again.
RANK_JOBS: dict = {}
_RANK_JOBS_LOCK = threading.Lock()
RANK_JOB_TTL_SECONDS = 6 * 60 * 60
RANK_JOB_DEADLINE_SECONDS = 10 * 60


def _prune_rank_jobs(now: float) -> None:
    expired = [job_id for job_id, job in RANK_JOBS.items() if now - job["createdAt"] > RANK_JOB_TTL_SECONDS]
    for job_id in expired:
        RANK_JOBS.pop(job_id, None)


def _run_rank_job(job_id: str, req: RankRequest) -> None:
    try:
        results, deferred = _score_chunk(req, start_cutoff_seconds=RANK_JOB_START_CUTOFF_SECONDS)
        update = {"status": "done", "results": results, "deferred": deferred}
    except Exception as error:  # report a generic failure; details stay in the service log
        print(f"[rank-job] {job_id} failed: {type(error).__name__}", flush=True)
        update = {"status": "failed", "error": "Ranking failed."}
    with _RANK_JOBS_LOCK:
        if job_id in RANK_JOBS:
            RANK_JOBS[job_id].update(update)


@app.post("/rank-jobs", status_code=202)
def create_rank_job(req: RankRequest, background_tasks: BackgroundTasks):
    job_id = uuid.uuid4().hex
    now = time.time()
    with _RANK_JOBS_LOCK:
        _prune_rank_jobs(now)
        RANK_JOBS[job_id] = {"status": "running", "createdAt": now}
    background_tasks.add_task(_run_rank_job, job_id, req)
    return {"jobId": job_id, "status": "running"}


@app.get("/rank-jobs/{job_id}")
def get_rank_job(job_id: str):
    with _RANK_JOBS_LOCK:
        job = RANK_JOBS.get(job_id)
        if job and job["status"] == "running" and time.time() - job["createdAt"] > RANK_JOB_DEADLINE_SECONDS:
            # The scoring thread may still be working; the job no longer counts.
            job.update({"status": "failed", "error": "Ranking took longer than 10 minutes."})
        snapshot = dict(job) if job else None
    if snapshot is None:
        raise HTTPException(status_code=404, detail="Unknown ranking job.")
    body = {"jobId": job_id, "status": snapshot["status"]}
    if snapshot["status"] == "done":
        body["results"] = snapshot.get("results", [])
        body["deferred"] = snapshot.get("deferred", [])
    if snapshot["status"] == "failed":
        body["error"] = snapshot.get("error", "Ranking failed.")
    return body


class ReadExplanationRequest(BaseModel):
    code: str = Field(min_length=1, max_length=64 * 1024)
    language: str = Field(max_length=32)
    explanation: str = Field(min_length=1, max_length=4000)


@app.post("/read-explanation")
def read_explanation_endpoint(req: ReadExplanationRequest):
    """The statements in a student's explanation. No verdict and no score: the app checks them."""
    try:
        return read_explanation(req.code, req.language, req.explanation)
    except ModelUnavailableError:
        raise HTTPException(status_code=503, detail="The explanation reader is unavailable.") from None


class AdviseAnswerRequest(BaseModel):
    question: str = Field(min_length=1, max_length=20000)
    rubric: str = Field(min_length=1, max_length=4000)
    answer: str = Field(min_length=1, max_length=20000)


@app.post("/advise-answer")
def advise_answer_endpoint(req: AdviseAnswerRequest):
    """An advisory note on a written answer against the company's rubric. No score."""
    try:
        return advise_answer(req.question, req.rubric, req.answer)
    except ModelUnavailableError:
        raise HTTPException(status_code=503, detail="The advisory note is unavailable.") from None


class VariantRequest(BaseModel):
    rawData: str
    variantCount: int
    problemFormat: Optional[str] = "open_ended"
    language: Optional[str] = "python"


@app.post("/generate-variants")
def generate_variants_endpoint(req: VariantRequest):
    result = generate_variants(req.rawData, req.variantCount)
    if req.problemFormat == "coding":
        test_cases, ref_solution = generate_and_verify_test_cases(req.rawData, req.language or "python")
        result["problemFormat"] = "coding"
        result["language"] = req.language or "python"
        result["testCases"] = test_cases
        result["referenceSolution"] = ref_solution
    return result


class TestCaseRequest(BaseModel):
    rawBrief: str
    language: Optional[str] = "python"
    nCases: Optional[int] = 5


@app.post("/generate-test-cases")
def generate_test_cases_endpoint(req: TestCaseRequest):
    test_cases, ref_solution = generate_and_verify_test_cases(req.rawBrief, req.language or "python", req.nCases or 5)
    return {
        "testCases": test_cases,
        "referenceSolution": ref_solution,
    }


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/extract-document")
async def extract_document_endpoint(file: UploadFile = File(...), file_type: str = Form(...)):
    if file.size is not None and file.size > MAX_DOCUMENT_SIZE_BYTES:
        raise HTTPException(status_code=413, detail="Document exceeds the 15 MB limit.")
    file_bytes = await file.read(MAX_DOCUMENT_SIZE_BYTES + 1)
    if len(file_bytes) > MAX_DOCUMENT_SIZE_BYTES:
        raise HTTPException(status_code=413, detail="Document exceeds the 15 MB limit.")
    try:
        # In a thread: reading a scan can wait on the vision model, and nobody else's request should.
        extracted_text = await run_in_threadpool(extract_document, file_bytes, file_type)
    except UnreadableDocumentError as error:
        raise HTTPException(status_code=422, detail=str(error)) from None
    return {"extractedText": extracted_text}


def validate_read_only_query(query: str) -> tuple[bool, Optional[str]]:
    """
    Validates single-statement and read-only status by stripping string literals and comments.
    Does not rely on naive split(';').
    """
    # Strip string literals ('...' and escaped '')
    no_strings = re.sub(r"'(''|[^'])*'", "''", query)
    # Strip line comments --
    no_comments = re.sub(r"--[^\n]*", "", no_strings)
    # Strip block comments /* ... */
    no_block_comments = re.sub(r"/\*.*?\*/", "", no_comments, flags=re.DOTALL)
    cleaned = no_block_comments.strip()

    # Check for multiple statements (semicolon followed by non-whitespace characters)
    parts = [p.strip() for p in cleaned.split(";") if p.strip()]
    if len(parts) > 1:
        return False, "Multiple SQL statements are not permitted."

    # Prohibit mutation keywords at word boundaries
    mutation_pattern = r"\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|ATTACH|DETACH|PRAGMA|REPLACE)\b"
    match = re.search(mutation_pattern, cleaned, re.IGNORECASE)
    if match:
        return False, f"Mutation statement '{match.group(1).upper()}' is not permitted in read-only queries."

    return True, None


def normalize_rows(rows: list) -> list:
    return sorted([json.dumps(row, sort_keys=True, default=str) for row in rows])


class SqlExecuteRequest(BaseModel):
    schemaDefinition: str
    query: str


@app.post("/execute-sql")
def execute_sql_endpoint(req: SqlExecuteRequest):
    conn = sqlite3.connect(":memory:")
    try:
        conn.executescript(req.schemaDefinition)
        is_valid, validation_error = validate_read_only_query(req.query)
        if not is_valid:
            return {"success": False, "results": [], "error": f"Security validation failed: {validation_error}"}
        conn.execute("PRAGMA query_only = 1;")
        cursor = conn.cursor()
        cursor.execute(req.query)
        cols = [desc[0] for desc in cursor.description] if cursor.description else []
        rows = cursor.fetchall()
        results = [dict(zip(cols, row)) for row in rows]
        return {"success": True, "results": results, "error": None}
    except Exception as e:
        return {"success": False, "results": [], "error": str(e)}
    finally:
        conn.close()


class SqlGradeRequest(BaseModel):
    schemaDefinition: str
    studentQuery: str
    expectedResult: Optional[Any] = None
    referenceQuery: Optional[str] = None
    comparisonMode: Optional[str] = "unordered"


# Longest a student's query may run. Shorter than the app's wait for this
# service, so a slow query comes back as a grade and never looks like an outage.
SQL_TIME_LIMIT_SECONDS = 5


@app.post("/grade-sql")
def grade_sql_endpoint(req: SqlGradeRequest):
    """
    A 200 is always a verdict on the student's query. Anything else that goes
    wrong is a 5xx, which the app must not record as an attempt.
    """
    # 1. First line of defense: AST / regex-level validation
    is_valid, validation_error = validate_read_only_query(req.studentQuery)
    if not is_valid:
        return {
            "passed": False,
            "actualResult": [],
            "error": f"Security validation failed: {validation_error}"
        }

    def failed(error: str) -> dict:
        return {"passed": False, "actualResult": [], "expectedResult": req.expectedResult, "error": error}

    conn = sqlite3.connect(":memory:")
    try:
        try:
            # Seed schema definition (DDL + fixtures)
            conn.executescript(req.schemaDefinition)

            # Compute expected result if not provided
            expected = req.expectedResult
            if expected is None and req.referenceQuery:
                ref_cursor = conn.cursor()
                ref_cursor.execute(req.referenceQuery)
                ref_cols = [desc[0] for desc in ref_cursor.description] if ref_cursor.description else []
                expected = [dict(zip(ref_cols, r)) for r in ref_cursor.fetchall()]

            # 2. Second line of defense: Engine-level PRAGMA query_only = 1 lock
            conn.execute("PRAGMA query_only = 1;")
        except (sqlite3.Error, sqlite3.Warning) as e:
            # The challenge itself is broken; the student's query has not run.
            print(f"[grade-sql] the challenge could not be set up: {type(e).__name__}", flush=True)
            raise HTTPException(status_code=500, detail="This challenge could not be set up.") from None

        deadline = time.monotonic() + SQL_TIME_LIMIT_SECONDS
        conn.set_progress_handler(lambda: time.monotonic() > deadline, 10_000)
        try:
            cursor = conn.cursor()
            cursor.execute(req.studentQuery)
            cols = [desc[0] for desc in cursor.description] if cursor.description else []
            actual = [dict(zip(cols, row)) for row in cursor.fetchall()]
        except sqlite3.OperationalError as oe:
            if time.monotonic() > deadline:
                return failed(f"The query went over the {SQL_TIME_LIMIT_SECONDS} second time limit.")
            # Catches engine-level read-only violations like "attempt to write a readonly database"
            return failed(f"Database operational error: {str(oe)}")
        except (sqlite3.Error, sqlite3.Warning) as e:
            return failed(f"Execution error: {str(e)}")

        try:
            json.dumps(actual, allow_nan=False)
        except (TypeError, ValueError):
            return failed("The query returned a value that cannot be compared, such as binary data or infinity.")

        # Compare results
        if req.comparisonMode == "ordered":
            passed = (actual == expected)
        else:
            passed = (normalize_rows(actual) == normalize_rows(expected if expected is not None else []))

        return {
            "passed": passed,
            "actualResult": actual,
            "expectedResult": expected,
            "error": None
        }
    finally:
        conn.close()
