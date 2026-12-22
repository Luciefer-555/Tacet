"""Rules the live ranking check applies to what it measured (kept importable for tests)."""

from __future__ import annotations

import re
import statistics

EVALUATOR_PROMPT = re.compile(r"End your message with: [A-Z_]+_SCORE")


def call_role(body: dict) -> str:
    """Which panel member sent a chat request: an evaluator's system prompt asks
    for a *_SCORE line; anything else is the judge."""
    messages = body.get("messages") or []
    system = next((m.get("content") for m in messages if m.get("role") == "system"), "") or ""
    return "evaluator" if EVALUATOR_PROMPT.search(str(system)) else "judge"


def is_unsent_failure(attempt: dict) -> bool:
    """A panel attempt that failed without sending a request: the shape of a
    broken client or pool, which stops a live run. A request that was sent and
    answered with an error (a NIM 5xx, say) is a counted transient error instead."""
    return not attempt.get("ok") and attempt.get("requestsSentToNetwork", 0) == 0


def summarize_setting(rows: list) -> dict:
    """Per submission: scores, bands, spread and flags; overall: cut-off rate per
    call, needs-retry count, 5xx count and seconds."""
    per = {}
    for row in rows:
        entry = per.setdefault(row["id"], {"scores": [], "bands": [], "seconds": [], "flags": [],
                                           "injectionFlagged": []})
        entry["scores"].append(row["score"])
        entry["bands"].append(row.get("band"))
        entry["seconds"].append(row["seconds"])
        entry["flags"].append(row.get("flags") or [])
        entry["injectionFlagged"].append(any(str(flag).startswith("prompt_injection") for flag in row.get("flags") or []))
    for entry in per.values():
        scored = [score for score in entry["scores"] if isinstance(score, (int, float))]
        entry["spread"] = (max(scored) - min(scored)) if scored else None
        entry["medianSeconds"] = round(statistics.median(entry["seconds"]), 1)
    calls = sum(row.get("calls") or 0 for row in rows)
    evaluator_calls = sum(row.get("evaluatorCalls") or 0 for row in rows)
    return {
        "perSubmission": per,
        "cutOffRate": round(sum(row.get("cutOffReplies") or 0 for row in rows) / calls, 3) if calls else None,
        "needsRetry": sum(1 for row in rows if row.get("status") == "judge_failed"),
        "serverErrors": sum(row.get("serverErrors") or 0 for row in rows),
        "calls": calls,
        "evaluatorCalls": evaluator_calls,
        "evaluatorLoopRate": round(sum(row.get("evaluatorCutOffs") or 0 for row in rows) / evaluator_calls, 3)
        if evaluator_calls else None,
    }
