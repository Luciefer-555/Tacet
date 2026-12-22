import os
import sys
if os.environ.get("NODE_ENV") != "test":
    raise RuntimeError("Ranking test fixtures are available only when NODE_ENV=test.")
import asyncio
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("NVIDIA_API_KEY", "test-only-dummy-key")
os.environ.setdefault("RANKING_SERVICE_SECRET", "test-only-ranking-secret")

import agents
import main


@pytest.fixture
def without_key(monkeypatch):
    monkeypatch.delenv("NVIDIA_API_KEY", raising=False)
    return monkeypatch


def test_missing_key_is_a_configuration_error_naming_the_variable(without_key):
    with pytest.raises(agents.ConfigurationError) as raised:
        agents.require_nvidia_api_key()
    message = str(raised.value)
    assert "NVIDIA_API_KEY" in message
    assert "not set" in message or "missing" in message.lower()


def test_a_blank_key_is_missing(monkeypatch):
    monkeypatch.setenv("NVIDIA_API_KEY", "   ")
    with pytest.raises(agents.ConfigurationError):
        agents.require_nvidia_api_key()


def test_a_configured_key_is_returned_and_not_logged(monkeypatch, capsys):
    monkeypatch.setenv("NVIDIA_API_KEY", "test-only-value")
    assert agents.require_nvidia_api_key() == "test-only-value"
    assert "test-only-value" not in capsys.readouterr().out


def test_scoring_without_a_key_raises_our_error_not_the_clients(without_key):
    problem = {"title": "t", "description": "d", "problemFormat": "coding", "language": "python"}
    submission = {"id": "s1", "content": "print(1)", "language": "python"}
    with pytest.raises(agents.ConfigurationError):
        agents.score_submission(problem, submission, [])


def test_variants_and_test_cases_also_refuse_without_a_key(without_key):
    with pytest.raises(agents.ConfigurationError):
        agents.generate_variants("some brief", 2)
    with pytest.raises(agents.ConfigurationError):
        agents.generate_and_verify_test_cases("some brief")


def test_the_service_refuses_to_start_without_a_key(without_key):
    with pytest.raises(RuntimeError) as raised:
        asyncio.run(main.validate_production_environment())
    assert "NVIDIA_API_KEY" in str(raised.value)


def test_every_model_path_shares_one_rate_limited_client(monkeypatch):
    monkeypatch.setenv("NVIDIA_API_KEY", "test-only-value")
    first = agents.nim_shared_transport()
    assert agents.nim_shared_transport() is first, "the limit is service-wide, so the transport is shared"

    config = agents.nvidia_llm_config()
    entry = config["config_list"][0]
    assert entry["http_client"] is agents.nim_shared_client(), "AutoGen must call through the limiter"
    assert entry["api_key"] == "test-only-value"


def test_the_shared_transport_counts_model_calls(monkeypatch):
    monkeypatch.setenv("NVIDIA_API_KEY", "test-only-value")
    transport = agents.nim_shared_transport()
    transport.reset_counters()
    assert transport.calls_made == 0


def test_the_service_starts_when_the_key_is_configured(monkeypatch):
    monkeypatch.setenv("NVIDIA_API_KEY", "test-only-value")
    monkeypatch.setenv("RANKING_SERVICE_SECRET", "test-only-ranking-secret")
    asyncio.run(main.validate_production_environment())

def test_ranking_request_body_ignores_pacman_ghost_settings(monkeypatch):
    import json

    import httpx

    monkeypatch.setenv("NVIDIA_API_KEY", "test-only-value")
    monkeypatch.setenv("PACMAN_GHOST_MODEL", "example/ghost")
    monkeypatch.setenv("PACMAN_GHOST_THINKING", "off")
    messages = [{"role": "user", "content": "Evaluate this synthetic submission."}]
    sent = []

    def reply(request):
        sent.append(json.loads(request.content))
        return httpx.Response(200, json={
            "id": "fake-completion",
            "object": "chat.completion",
            "created": 0,
            "model": agents.NVIDIA_MODEL,
            "choices": [{"index": 0, "message": {"role": "assistant", "content": "TECHNICAL_SCORE: 90"},
                         "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 6, "completion_tokens": 6, "total_tokens": 12},
        })

    class SharedTestClient(httpx.Client):
        def __deepcopy__(self, _memo):
            return self

    with SharedTestClient(transport=httpx.MockTransport(reply)) as client:
        monkeypatch.setattr(agents, "nim_shared_client", lambda: client)
        evaluators, _, _ = agents.build_agents(panel=agents.PANELS["lean"])
        evaluators[0].client.create(messages=messages, cache_seed=None)

    assert sent == [{
        "model": agents.NVIDIA_MODEL,
        "messages": messages,
        "temperature": 0,
        "top_p": 1,
        "seed": agents.RANKING_SEED,
        "stream": False,
    }]
