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
    monkeypatch.setenv("JUDGE0_URL", "http://judge0.invalid/submissions?wait=true")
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
    monkeypatch.setenv("JUDGE0_URL", "http://judge0.invalid/submissions?wait=true")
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
    monkeypatch.setenv("JUDGE0_URL", "http://judge0.invalid/submissions?wait=true")
    monkeypatch.setattr(agents.requests, "post", fake_post)
    result = agents.run_in_sandbox("print('ok')", "python", "")
    assert result["status"] == "error"
    assert "response exceeded" in result["stderr"]


def _ok_response():
    return SimpleNamespace(
        status_code=200,
        iter_content=lambda chunk_size: [json.dumps({"stdout": "ok", "stderr": None, "status": {"id": 3}, "time": "0.01", "memory": 1024}).encode()],
    )


def test_run_in_sandbox_sends_the_judge0_auth_token(monkeypatch):
    captured = {}

    def fake_post(url, **kwargs):
        captured.update(kwargs)
        return _ok_response()

    monkeypatch.setenv("NODE_ENV", "test")
    monkeypatch.setenv("JUDGE0_URL", "http://judge0.invalid/submissions?wait=true")
    monkeypatch.setenv("JUDGE0_AUTH_TOKEN", "test-only-token")
    monkeypatch.delenv("JUDGE0_AUTH_HEADER", raising=False)
    monkeypatch.setattr(agents.requests, "post", fake_post)
    assert agents.run_in_sandbox("print('ok')", "python", "")["status"] == "success"
    assert captured["headers"]["X-Auth-Token"] == "test-only-token"


def test_run_in_sandbox_requires_judge0_auth_token_in_production(monkeypatch):
    def fail_if_called(*args, **kwargs):
        raise AssertionError("production must not call an unauthenticated Judge0")

    monkeypatch.setenv("NODE_ENV", "production")
    monkeypatch.setenv("JUDGE0_URL", "https://judge0.internal.example/submissions?wait=true")
    monkeypatch.delenv("JUDGE0_AUTH_TOKEN", raising=False)
    monkeypatch.setattr(agents.requests, "post", fail_if_called)
    result = agents.run_in_sandbox("print('ok')", "python", "")
    assert result["status"] == "error"
    assert "not configured" in result["stderr"]


def test_run_in_sandbox_never_falls_back_to_public_judge0(monkeypatch):
    """No JUDGE0_URL in any environment means no request at all: student code
    must never reach a public endpoint."""
    def fail_if_called(*args, **kwargs):
        raise AssertionError("student code must not leave the machine without JUDGE0_URL")

    monkeypatch.setattr(agents.requests, "post", fail_if_called)
    for node_env in ("development", "test", "production", None):
        if node_env is None:
            monkeypatch.delenv("NODE_ENV", raising=False)
        else:
            monkeypatch.setenv("NODE_ENV", node_env)
        for url in (None, "", "   "):
            if url is None:
                monkeypatch.delenv("JUDGE0_URL", raising=False)
            else:
                monkeypatch.setenv("JUDGE0_URL", url)
            result = agents.run_in_sandbox("print('ok')", "python", "")
            assert result["status"] == "error", (node_env, url)
            assert "JUDGE0_URL" in result["stderr"], (node_env, url)


def test_the_sandbox_module_names_no_public_judge0_endpoint():
    source = (Path(__file__).resolve().parents[1] / "agents.py").read_text(encoding="utf-8")
    assert "judge0.com" not in source


def _capture_post(monkeypatch):
    sent = []

    def fake_post(url, **kwargs):
        sent.append(kwargs["json"])
        return SimpleNamespace(
            status_code=200,
            iter_content=lambda chunk_size: [json.dumps({"stdout": "ok", "status": {"id": 3}}).encode()],
        )

    monkeypatch.setenv("NODE_ENV", "test")
    monkeypatch.setenv("JUDGE0_URL", "http://judge0.invalid/submissions?wait=true")
    monkeypatch.setattr(agents.requests, "post", fake_post)
    return sent


def test_rust_runs_as_judge0_language_73(monkeypatch):
    sent = _capture_post(monkeypatch)
    assert agents.run_in_sandbox("fn main() {}", "rust", "")["status"] == "success"
    assert sent[0]["language_id"] == 73


def test_an_unmapped_language_is_refused_and_never_run_as_python(monkeypatch):
    sent = _capture_post(monkeypatch)
    for language in ("go", "ruby", "", "Python", None, "__class__"):
        result = agents.run_in_sandbox("print('ok')", language, "")
        assert result["status"] == "error", language
        assert "Unsupported language" in result["stderr"], language
    assert sent == [], "an unmapped language reached Judge0"
