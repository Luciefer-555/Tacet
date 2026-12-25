import os
import sys
import time

if os.environ.get("NODE_ENV") != "test":
    raise RuntimeError("Ranking test fixtures are available only when NODE_ENV=test.")
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ["NVIDIA_API_KEY"] = "test-only-dummy-key"
os.environ["RANKING_SERVICE_SECRET"] = "test-only-ranking-secret"

import main

SECRET_HEADER = {"X-Ranking-Service-Secret": "test-only-ranking-secret"}
SCHEMA = "CREATE TABLE t(v INTEGER); INSERT INTO t VALUES (7);"


@pytest.fixture
def anyio_backend():
    return "asyncio"


async def grade(**overrides):
    body = {"schemaDefinition": SCHEMA, "studentQuery": "SELECT v FROM t", "expectedResult": [{"v": 7}], **overrides}
    # A crash inside the service reaches the app as a 500, as it does over HTTP.
    transport = httpx.ASGITransport(app=main.app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        return await client.post("/grade-sql", headers=SECRET_HEADER, json=body)


@pytest.mark.anyio
async def test_a_correct_and_a_wrong_query_are_both_graded():
    right, wrong = await grade(), await grade(studentQuery="SELECT v + 1 AS v FROM t")
    assert (right.status_code, right.json()["passed"]) == (200, True)
    assert (wrong.status_code, wrong.json()["passed"]) == (200, False)


@pytest.mark.anyio
@pytest.mark.parametrize("query", ["SELECT nope FROM t", "SELEC v FROM t", "DROP TABLE t"])
async def test_the_students_own_error_is_a_grade(query):
    response = await grade(studentQuery=query)
    assert response.status_code == 200
    assert response.json()["passed"] is False
    assert response.json()["error"]


@pytest.mark.anyio
@pytest.mark.parametrize("broken", [
    {"schemaDefinition": "CREATE TABLE"},
    {"expectedResult": None, "referenceQuery": "SELECT nope FROM t"},
])
async def test_a_challenge_that_cannot_be_set_up_is_not_the_students_wrong_answer(broken):
    assert (await grade(**broken)).status_code >= 500


@pytest.mark.anyio
async def test_a_query_that_never_ends_is_stopped_and_graded(monkeypatch):
    monkeypatch.setattr(main, "SQL_TIME_LIMIT_SECONDS", 0.3, raising=False)
    started = time.monotonic()
    # Bounded, so the test ends even where nothing stops the query.
    query = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20000000) SELECT COUNT(*) AS v FROM n"
    response = await grade(studentQuery=query)
    assert response.status_code == 200
    assert response.json()["passed"] is False
    assert "time limit" in response.json()["error"].lower()
    assert time.monotonic() - started < 2


@pytest.mark.anyio
@pytest.mark.parametrize("query", ["SELECT x'ff' AS v", "SELECT 9e999 AS v"])
async def test_a_value_json_cannot_carry_is_the_students_result(query):
    response = await grade(studentQuery=query)
    assert response.status_code == 200
    assert response.json()["passed"] is False
