import os
import sys
if os.environ.get("NODE_ENV") != "test":
    raise RuntimeError("Ranking test fixtures are available only when NODE_ENV=test.")
import pytest
import httpx
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ["NVIDIA_API_KEY"] = "test-only-dummy-key"
os.environ["RANKING_SERVICE_SECRET"] = "test-only-ranking-secret"

import main

SECRET_HEADER = {"X-Ranking-Service-Secret": "test-only-ranking-secret"}
RANK_BODY = {
    "problem": {"title": "t", "description": "d", "requiredSkills": [], "problemFormat": "coding", "language": "python"},
    "submissions": [
        {"id": "a", "content": "print(1)", "code": "print(1)", "language": "python", "testResults": []},
        {"id": "b", "content": "print(2)", "code": "print(2)", "language": "python", "testResults": []},
    ],
}


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture
async def client():
    transport = httpx.ASGITransport(app=main.app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as test_client:
        yield test_client


@pytest.fixture(autouse=True)
def clear_jobs():
    main.RANK_JOBS.clear()
    yield
    main.RANK_JOBS.clear()


@pytest.mark.anyio
async def test_rank_job_runs_in_background_and_reports_results(client, monkeypatch):
    seen = []

    def fake_score(problem, submission, siblings):
        seen.append((submission["id"], len(siblings)))
        return {"finalScore": 70, "rationale": "ok", "flags": ["f"]}

    monkeypatch.setattr(main, "score_submission", fake_score)
    created = await client.post("/rank-jobs", json=RANK_BODY, headers=SECRET_HEADER)
    assert created.status_code == 202
    job_id = created.json()["jobId"]
    status = await client.get(f"/rank-jobs/{job_id}", headers=SECRET_HEADER)
    assert status.status_code == 200
    body = status.json()
    assert body["status"] == "done"
    assert [result["submissionId"] for result in body["results"]] == ["a", "b"]
    # Each submission is still scored against the rest of the batch, as in /rank.
    assert seen == [("a", 1), ("b", 1)]


@pytest.mark.anyio
async def test_rank_job_failure_is_reported_without_internal_details(client, monkeypatch):
    def broken_score(problem, submission, siblings):
        raise RuntimeError("model endpoint secret detail")

    monkeypatch.setattr(main, "score_submission", broken_score)
    created = await client.post("/rank-jobs", json=RANK_BODY, headers=SECRET_HEADER)
    body = (await client.get(f"/rank-jobs/{created.json()['jobId']}", headers=SECRET_HEADER)).json()
    assert body["status"] == "failed"
    assert "secret detail" not in str(body)


@pytest.mark.anyio
async def test_unknown_rank_job_is_404_and_jobs_require_the_secret(client):
    assert (await client.get("/rank-jobs/does-not-exist", headers=SECRET_HEADER)).status_code == 404
    assert (await client.post("/rank-jobs", json=RANK_BODY)).status_code == 401
    assert (await client.get("/rank-jobs/x")).status_code == 401
