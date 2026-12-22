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


class StreamTally:
    """What a streamed model reply did, read from its bytes as they pass, so the
    live check can time a call without holding the stream the repetition guard
    (nim_transport, D-66) cuts."""

    def __init__(self) -> None:
        self._buffer = b""
        self.finished = False
        self.finish_reason = None
        self.content_chars = 0
        self.prompt_tokens = 0
        self.completion_tokens = 0

    def feed(self, chunk: bytes) -> None:
        import json
        *events, self._buffer = (self._buffer + chunk).split(b"\n")
        for event in events:
            event = event.strip()
            if not event.startswith(b"data:"):
                continue
            data = event[5:].strip()
            if data == b"[DONE]":
                self.finished = True
                continue
            try:
                piece = json.loads(data)
            except ValueError:
                continue
            usage = piece.get("usage") or {}
            self.prompt_tokens = usage.get("prompt_tokens") or self.prompt_tokens
            self.completion_tokens = usage.get("completion_tokens") or self.completion_tokens
            for choice in piece.get("choices") or []:
                self.content_chars += len((choice.get("delta") or {}).get("content") or "")
                self.finish_reason = choice.get("finish_reason") or self.finish_reason

    @property
    def outcome(self) -> str:
        """"repeat_cut" when the reply was closed before it ended, else its finish reason."""
        if not self.finished:
            return "repeat_cut"
        return self.finish_reason or "stop"

    @property
    def unusable(self) -> bool:
        return self.outcome != "stop" or self.content_chars == 0


def outcome_summary(calls: list) -> dict:
    """(role, outcome, seconds) per call, summed up as {role: {outcome: {calls, meanSeconds, maxSeconds}}}."""
    grouped: dict = {}
    for role, outcome, seconds in calls:
        grouped.setdefault(role, {}).setdefault(outcome, []).append(seconds)
    return {role: {outcome: {"calls": len(times), "meanSeconds": round(statistics.mean(times), 1),
                             "maxSeconds": round(max(times), 1)}
                   for outcome, times in outcomes.items()}
            for role, outcomes in grouped.items()}
