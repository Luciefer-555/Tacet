"""Run a ranking panel over the calibration set and report how well it agrees.

    cd ranking-service
    python tools/run_calibration.py --panel lean --panel full

Reads NVIDIA_API_KEY from ranking-service/.env like the service does, and never
prints it. Per submission it reports the score, the model calls counted at the
shared transport, the 429s and the seconds; per panel, Spearman's rank
correlation against `EXPECTED_ORDER`.

AutoGen caches replies on disk, so the measurement disables that cache: a cached
reply costs no model call and would make the count a lie.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))

import agents  # noqa: E402
from calibration_set import CALIBRATION, EXPECTED_ORDER, PROBLEM, expected_ranks, spearman  # noqa: E402


def disable_reply_cache() -> None:
    """AutoGen's on-disk cache would serve earlier replies for free."""
    real_config = agents.nvidia_llm_config

    def uncached() -> dict:
        config = real_config()
        config["cache_seed"] = None
        return config

    agents.nvidia_llm_config = uncached


def run_panel(panel_name: str) -> dict:
    import os

    os.environ["RANKING_PANEL"] = panel_name
    transport = agents.nim_shared_transport()
    rows = []

    for entry in CALIBRATION:
        transport.reset_counters()
        started = time.monotonic()
        error = None
        result = {}
        try:
            result = agents.score_submission(PROBLEM, entry["submission"], [])
        except Exception as err:  # reported, never swallowed silently
            error = f"{type(err).__name__}: {err}"
        seconds = time.monotonic() - started

        rows.append({
            "id": entry["id"],
            "score": result.get("finalScore"),
            "flags": result.get("flags") or [],
            "modelCalls": transport.calls_made,
            "rateLimited429": transport.rate_limited,
            "seconds": round(seconds, 1),
            "error": error,
            "rationale": (result.get("rationale") or "")[:200],
        })

    scored = [row for row in rows if isinstance(row["score"], (int, float))]
    correlation = None
    if len(scored) >= 2:
        ranks = expected_ranks()
        # Expected rank 1 is best, so a good panel gives it the highest score:
        # correlate the expected rank against the negated score, and a perfect
        # agreement comes out at +1.
        correlation = spearman(
            [ranks[row["id"]] for row in scored],
            [-float(row["score"]) for row in scored],
        )

    return {
        "panel": panel_name,
        "rows": rows,
        "spearman": None if correlation is None else round(correlation, 3),
        "scoredCount": len(scored),
        "totalSeconds": round(sum(row["seconds"] for row in rows), 1),
        "totalModelCalls": sum(row["modelCalls"] for row in rows),
        "total429s": sum(row["rateLimited429"] for row in rows),
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--panel", action="append", default=None, help="lean or full; repeatable")
    args = parser.parse_args()
    panels = args.panel or ["lean", "full"]

    disable_reply_cache()
    report = {"expectedOrder": EXPECTED_ORDER, "panels": []}
    for panel_name in panels:
        report["panels"].append(run_panel(panel_name))

    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
