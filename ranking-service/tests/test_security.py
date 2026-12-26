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


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture
async def client():
    transport = httpx.ASGITransport(app=main.app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as test_client:
        yield test_client


def test_every_service_route_has_the_auth_dependency():
    routes = [route for route in main.app.routes if hasattr(route, "dependant")]
    assert len(routes) == 11
    assert all(any(dep.call is main.require_ranking_service_secret for dep in route.dependant.dependencies) for route in routes)


@pytest.mark.anyio
async def test_health_requires_the_correct_secret(client):
    assert (await client.get("/health")).status_code == 401
    assert (await client.get("/health", headers={"X-Ranking-Service-Secret": "wrong"})).status_code == 401
    assert (await client.get("/health", headers=SECRET_HEADER)).status_code == 200


@pytest.mark.anyio
async def test_missing_service_secret_fails_closed(client, monkeypatch):
    monkeypatch.delenv("RANKING_SERVICE_SECRET", raising=False)
    response = await client.get("/health", headers=SECRET_HEADER)
    assert response.status_code == 503


@pytest.mark.anyio
async def test_oversized_document_is_rejected_before_extraction(client, monkeypatch):
    def fail_if_called(*args, **kwargs):
        raise AssertionError("oversized document reached extraction")

    monkeypatch.setattr(main, "extract_document", fail_if_called)
    response = await client.post(
        "/extract-document",
        headers=SECRET_HEADER,
        files={"file": ("large.pdf", b"x" * (main.MAX_DOCUMENT_SIZE_BYTES + 1), "application/pdf")},
        data={"file_type": "pdf"},
    )
    assert response.status_code == 413


@pytest.mark.anyio
async def test_malformed_requests_do_not_call_the_llm(client, monkeypatch):
    def fail_if_called(*args, **kwargs):
        raise AssertionError("malformed request reached an LLM function")

    monkeypatch.setattr(main, "score_submission", fail_if_called)
    monkeypatch.setattr(main, "generate_variants", fail_if_called)
    rank = await client.post("/rank", headers=SECRET_HEADER, json={})
    variants = await client.post("/generate-variants", headers=SECRET_HEADER, json={})
    assert rank.status_code == 422
    assert variants.status_code == 422


@pytest.mark.anyio
async def test_sql_payload_validation_is_local_and_malformed_input_is_rejected(client):
    response = await client.post("/execute-sql", headers=SECRET_HEADER, json={})
    assert response.status_code == 422
