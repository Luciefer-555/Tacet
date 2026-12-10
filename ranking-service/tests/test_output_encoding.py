import io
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

# A narrow no-break space. Real NIM replies contain these (they come back in
# "0.42 s" and "5100 KB"), and cp1252 cannot encode one.
NARROW_NBSP = " "

# ensure_ascii=False on purpose: with the default the character would be
# escaped to plain ASCII and the test would prove nothing.
JUDGE_REPLY = json.dumps({
    "finalScore": 64,
    "rationale": f"The program runs in 0.42{NARROW_NBSP}s using 5100{NARROW_NBSP}KB — quadratic.",
    "flags": ["slow"],
}, ensure_ascii=False)
assert NARROW_NBSP in JUDGE_REPLY

PROBLEM = {
    "title": "Count distinct values",
    "description": "Print how many distinct values the list holds.",
    "problemFormat": "coding",
    "language": "python",
}

SUBMISSION = {
    "_id": "s1",
    "language": "python",
    "code": "print(len(set(input().split())))\n",
    "testResults": [{"passed": True, "time": 0.01, "memory": 3200, "hidden": False}],
}


def fake_nim(_request):
    return httpx.Response(200, json={
        "id": "fake",
        "object": "chat.completion",
        "model": agents.NVIDIA_MODEL,
        "choices": [{"index": 0, "finish_reason": "stop",
                     "message": {"role": "assistant", "content": JUDGE_REPLY}}],
        "usage": {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0},
    })


@pytest.fixture
def fake_client(monkeypatch):
    transport = RateLimitedTransport(httpx.MockTransport(fake_nim), per_minute=10000, max_concurrency=4)
    monkeypatch.setattr(agents, "_NIM_TRANSPORT", transport)
    monkeypatch.setattr(agents, "_NIM_CLIENT", SharedHttpClient(transport=transport, timeout=30.0))
    real_config = agents.nvidia_llm_config

    def uncached():
        config = real_config()
        config["cache_seed"] = None
        return config

    monkeypatch.setattr(agents, "nvidia_llm_config", uncached)
    return transport


class Cp1252Stream(io.TextIOWrapper):
    """A console that cannot encode the character the model just sent, which is
    every Windows terminal on a default code page."""

    def __init__(self):
        super().__init__(io.BytesIO(), encoding="cp1252", errors="strict", write_through=True)


def test_a_reply_containing_a_narrow_no_break_space_does_not_crash_the_ranking(fake_client, monkeypatch):
    """This is the live failure: UnicodeEncodeError: 'charmap' codec can't
    encode character '\u202f'. It has to be impossible in code, not avoided by
    setting PYTHONIOENCODING on whoever happens to run the service."""
    stream = Cp1252Stream()
    monkeypatch.setattr(sys, "stdout", stream)
    monkeypatch.setattr(sys, "stderr", Cp1252Stream())

    result = agents.score_submission(PROBLEM, SUBMISSION, [])

    # The panel really ran - the transport counted its calls - so the reply
    # carrying the character went through the whole pipeline.
    assert fake_client.calls_made > 0, "the panel never called the model, so nothing was exercised"
    # And the submission's code never reached the console, which is where a
    # container log would have kept it.
    printed = stream.buffer.getvalue().decode("cp1252", errors="replace")
    assert "print(len(set" not in printed, f"student code must not be printed: {printed[:200]!r}"
    assert result["finalScore"] == 64, f"the score has to survive the character: {result}"
    assert NARROW_NBSP in result["rationale"] or "0.42" in result["rationale"]
    assert "error" not in (result.get("flags") or []), result


def test_the_streams_are_made_utf_8_safe_whatever_the_console_is():
    out = Cp1252Stream()
    agents.ensure_utf8_stream(out)
    # Either it was reconfigured to UTF-8, or it replaces what it cannot encode.
    out.write(f"0.42{NARROW_NBSP}s\n")
    out.flush()
    assert (out.encoding or "").lower().replace("-", "") == "utf8" or out.errors in {"replace", "backslashreplace"}


def test_making_a_stream_safe_never_raises_on_something_that_cannot_be_reconfigured():
    class Odd:
        def write(self, _text):
            return 0

    agents.ensure_utf8_stream(Odd())
    agents.ensure_utf8_stream(None)
