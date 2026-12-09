"""Count the model calls one ranking costs, per panel.

Why this exists: the free NIM tier allows about 40 requests a minute, so the
number of model calls per submission is what decides whether a class of 60
students can be ranked in one sitting. This measures it without spending a
single real call: a fake transport answers every request, and the shared rate
limiter counts them.

It does NOT compare scores — fake replies are identical, so the scores would be
meaningless. The score comparison needs live NIM; see live_rank.py.

Run:  NODE_ENV=test python tools/measure_model_calls.py
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("NVIDIA_API_KEY", "measurement-only-not-a-real-key")
# A high limit: this run measures call counts, not pacing.
os.environ.setdefault("NIM_RATE_LIMIT_PER_MINUTE", "100000")

import agents  # noqa: E402  (path has to be set first)
from nim_transport import RateLimitedTransport, SharedHttpClient  # noqa: E402

JUDGE_REPLY = json.dumps({
    "finalScore": 72,
    "rationale": "Fake reply used for counting calls, not for scoring.",
    "flags": ["measurement"],
})

SAMPLES = [
    {
        "_id": "sample-careful",
        "language": "python",
        "code": (
            "def count_distinct(values):\n"
            "    return len(set(values))\n"
        ),
        "testResults": [{"passed": True, "time": 0.01, "memory": 3200, "hidden": False}],
        "submittedAt": "2026-12-09T10:00:00Z",
    },
    {
        "_id": "sample-quadratic",
        "language": "python",
        "code": (
            "def count_distinct(values):\n"
            "    seen = []\n"
            "    for value in values:\n"
            "        if value not in seen:\n"
            "            seen.append(value)\n"
            "    return len(seen)\n"
        ),
        "testResults": [{"passed": True, "time": 0.42, "memory": 5100, "hidden": False}],
        "submittedAt": "2026-12-09T10:05:00Z",
    },
]

PROBLEM = {
    "title": "Count distinct values",
    "description": "Return how many distinct values a list holds.",
    "problemFormat": "coding",
    "language": "python",
}


def fake_nim(request: httpx.Request) -> httpx.Response:
    """Every agent gets the same answer. The judge's parser wants JSON, so send
    JSON; nothing here is a score worth reading."""
    return httpx.Response(200, json={
        "id": "fake",
        "object": "chat.completion",
        "model": agents.NVIDIA_MODEL,
        "choices": [{"index": 0, "finish_reason": "stop",
                     "message": {"role": "assistant", "content": JUDGE_REPLY}}],
        "usage": {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0},
    })


def install_fake_client() -> RateLimitedTransport:
    """Point the service's shared client at the fake, with AutoGen's reply cache
    off. AutoGen caches replies on disk by default (cache_seed 41), so a second
    identical prompt costs no call — true in production, but it would make this
    measurement read lower than the first ranking of a batch really costs."""
    transport = RateLimitedTransport(httpx.MockTransport(fake_nim), per_minute=100000, max_concurrency=8)
    agents._NIM_TRANSPORT = transport
    agents._NIM_CLIENT = SharedHttpClient(transport=transport, timeout=30.0)

    real_config = agents.nvidia_llm_config

    def uncached_config():
        config = real_config()
        config["cache_seed"] = None
        return config

    agents.nvidia_llm_config = uncached_config
    return transport


def measure(panel_name: str) -> dict:
    os.environ["RANKING_PANEL"] = panel_name
    transport = install_fake_client()
    panel = agents.PANELS[panel_name]

    per_submission = []
    for index, submission in enumerate(SAMPLES):
        siblings = [other for other in SAMPLES if other is not submission]
        transport.reset_counters()
        result = agents.score_submission(PROBLEM, submission, siblings)
        per_submission.append({
            "submission": submission["_id"],
            "modelCalls": transport.calls_made,
            "finalScore": result.get("finalScore"),
            "flags": result.get("flags"),
        })

    return {
        "panel": panel_name,
        "agents": len(panel["evaluators"]) + 1,
        "maxRound": panel["max_round"],
        "perSubmission": per_submission,
    }


def main() -> None:
    report = [measure("full"), measure("lean")]
    print(json.dumps(report, indent=2))

    full, lean = report
    full_calls = sum(row["modelCalls"] for row in full["perSubmission"])
    lean_calls = sum(row["modelCalls"] for row in lean["perSubmission"])
    print(f"\nfull: {full_calls} calls for {len(SAMPLES)} submissions")
    print(f"lean: {lean_calls} calls for {len(SAMPLES)} submissions")
    if full_calls:
        print(f"lean is {100 - round(100 * lean_calls / full_calls)}% fewer calls")
    print("\nScores above are from a fake client and mean nothing. "
          "Run live_rank.py for a real score comparison.")


if __name__ == "__main__":
    main()
