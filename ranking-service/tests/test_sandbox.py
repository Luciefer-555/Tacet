import sys
import json
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import agents


def test_run_in_sandbox_sends_judge0_limits_and_disables_network(monkeypatch):
    captured = {}

    def fake_post(url, **kwargs):
        captured["url"] = url
        captured.update(kwargs)
        return SimpleNamespace(
            status_code=200,
            iter_content=lambda chunk_size: [json.dumps({
                "stdout": "ok",
                "stderr": None,
                "compile_output": None,
                "status": {"id": 3},
                "time": "0.01",
                "memory": 1024,
            }).encode()],
        )

    monkeypatch.setenv("NODE_ENV", "test")
    monkeypatch.setattr(agents.requests, "post", fake_post)
    result = agents.run_in_sandbox("print('ok')", "python", "")

    assert result["status"] == "success"
    assert captured["json"]["enable_network"] is False
    assert captured["json"]["cpu_time_limit"] == 2
    assert captured["json"]["wall_time_limit"] == 5
    assert captured["json"]["memory_limit"] == 128000
    assert captured["json"]["max_file_size"] == 1024
    assert captured["timeout"] == 20
    assert captured["stream"] is True


def test_run_in_sandbox_rejects_oversized_code_before_network(monkeypatch):
    def fail_if_called(*args, **kwargs):
        raise AssertionError("oversized code reached Judge0")

    monkeypatch.setattr(agents.requests, "post", fail_if_called)
    monkeypatch.setenv("NODE_ENV", "test")
    result = agents.run_in_sandbox("x" * (64 * 1024 + 1), "python", "")
    assert result["status"] == "error"
    assert "configured limit" in result["stderr"]


def test_run_in_sandbox_requires_dedicated_judge0_url_in_production(monkeypatch):
    def fail_if_called(*args, **kwargs):
        raise AssertionError("production fallback must not call public Judge0")

    monkeypatch.setenv("NODE_ENV", "production")
    monkeypatch.delenv("JUDGE0_URL", raising=False)
    monkeypatch.setattr(agents.requests, "post", fail_if_called)
    result = agents.run_in_sandbox("print('ok')", "python", "")
    assert result["status"] == "error"
    assert "not configured" in result["stderr"]


def test_run_in_sandbox_rejects_oversized_judge0_response(monkeypatch):
    def fake_post(*args, **kwargs):
        return SimpleNamespace(status_code=200, iter_content=lambda chunk_size: [b"x" * (256 * 1024 + 1)])

    monkeypatch.setenv("NODE_ENV", "test")
    monkeypatch.setattr(agents.requests, "post", fake_post)
    result = agents.run_in_sandbox("print('ok')", "python", "")
    assert result["status"] == "error"
    assert "response exceeded" in result["stderr"]
