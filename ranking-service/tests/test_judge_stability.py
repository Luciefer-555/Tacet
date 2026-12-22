"""The judge is asked for the same answer every time it is asked.

Live checks on 2026-12-22 ranked the same six submissions three times and got
three different orders (docs/LIVE-CHECKS-2026-12.md). The panel ran at
temperature 0.2 with no seed, so every call sampled. These tests pin the
deterministic request settings; RANKING_JUDGE_SAMPLES (test_judge_reliability)
takes a median where the model is not deterministic anyway.
"""
import os
import sys
if os.environ.get("NODE_ENV") != "test":
    raise RuntimeError("Ranking test fixtures are available only when NODE_ENV=test.")
import json
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("NVIDIA_API_KEY", "test-only-dummy-key")

import agents
from nim_transport import RateLimitedTransport, SharedHttpClient

PROBLEM = {"title": "ReLU", "description": "Apply ReLU.", "problemFormat": "coding", "language": "python"}
CLEAN = {"id": "clean", "language": "python", "code": "def relu(x):\n    return max(0, x)\n",
         "testResults": [{"passed": True, "hidden": False}]}


@pytest.fixture
def recorded(monkeypatch):
    monkeypatch.setenv("RANKING_PANEL", "lean")
    monkeypatch.setenv("RANKING_JUDGE_SAMPLES", "1")
    monkeypatch.delenv("RANKING_SCORE_MODE", raising=False)
    replies = ["TECHNICAL_SCORE: 80", json.dumps({"finalScore": 80, "rationale": "r", "flags": []})]
    bodies = []

    def reply(request):
        bodies.append(json.loads(request.content))
        return httpx.Response(200, json={
            "id": "fake", "object": "chat.completion", "created": 0, "model": agents.NVIDIA_MODEL,
            "choices": [{"index": 0, "finish_reason": "stop",
                         "message": {"role": "assistant", "content": replies[len(bodies) - 1]}}],
            "usage": {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0},
        })

    transport = RateLimitedTransport(httpx.MockTransport(reply), per_minute=10000, max_concurrency=4, max_retries=0)
    monkeypatch.setattr(agents, "_NIM_TRANSPORT", transport)
    monkeypatch.setattr(agents, "_NIM_CLIENT", SharedHttpClient(transport=transport, timeout=30.0))
    return bodies


def test_every_model_call_asks_for_deterministic_sampling(recorded):
    agents.score_submission(PROBLEM, CLEAN, [])
    # Two real requests: a reply served from AutoGen's disk cache would send none.
    assert len(recorded) == 2
    for body in recorded:
        assert body["temperature"] == 0
        assert body["top_p"] == 1
        assert body["seed"] == agents.RANKING_SEED


def test_the_seed_is_a_fixed_integer():
    assert type(agents.RANKING_SEED) is int
    assert agents.nvidia_llm_config()["seed"] == agents.RANKING_SEED
