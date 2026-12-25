"""The local demo starts the ranking service through a wrapper that counts model calls."""
import importlib.util
import os
from pathlib import Path

import httpx
import pytest

if os.environ.get("NODE_ENV") != "test":
    raise RuntimeError("Ranking test fixtures are available only when NODE_ENV=test.")

WRAPPER = Path(__file__).resolve().parents[2] / "scripts" / "demo" / "ranking.py"
MODEL_URL = "https://integrate.api.nvidia.com/v1/chat/completions"


def load_wrapper():
    spec = importlib.util.spec_from_file_location("demo_ranking", WRAPPER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def sent(monkeypatch):
    """The network itself: every request that would leave this machine."""
    hosts = []

    def network(transport, request):
        hosts.append(request.url.host)
        return httpx.Response(200)

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", network)
    return hosts


def test_each_model_call_is_counted_and_nothing_else(sent):
    counted = []
    load_wrapper().count_model_calls(lambda: counted.append(1) or True)
    with httpx.Client(trust_env=False) as http:
        http.post(MODEL_URL)
        http.get("https://api.e2b.app/sandboxes")
    assert len(counted) == 1
    assert sent == ["integrate.api.nvidia.com", "api.e2b.app"]


def test_a_retry_under_one_request_is_counted_too(sent):
    """The service retries inside its own transport, below `Client.send`."""

    class Retrying(httpx.BaseTransport):
        def __init__(self):
            self.inner = httpx.HTTPTransport()

        def handle_request(self, request):
            self.inner.handle_request(request)
            return self.inner.handle_request(request)

    counted = []
    load_wrapper().count_model_calls(lambda: counted.append(1) or True)
    with httpx.Client(transport=Retrying()) as http:
        http.post(MODEL_URL)
    assert len(counted) == len(sent) == 2


def test_a_refused_call_is_not_sent(sent):
    load_wrapper().count_model_calls(lambda: False)
    with httpx.Client(trust_env=False) as http, pytest.raises(RuntimeError, match="spend cap"):
        http.post(MODEL_URL)
    assert sent == []


def test_it_does_not_start_in_production(monkeypatch):
    monkeypatch.setenv("NODE_ENV", "production")
    with pytest.raises(SystemExit):
        load_wrapper().main()
