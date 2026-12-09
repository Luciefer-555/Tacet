import os
import sys
if os.environ.get("NODE_ENV") != "test":
    raise RuntimeError("Ranking test fixtures are available only when NODE_ENV=test.")
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("NVIDIA_API_KEY", "test-only-dummy-key")

import agents


def test_the_default_panel_is_lean():
    """Lean by decision of 2026-12-09: on the calibration pair the full panel
    scored an O(n) and an O(n-squared) solution identically (77 and 77) while
    lean separated them (98 and 78), at half the model calls."""
    os.environ.pop("RANKING_PANEL", None)
    panel = agents.ranking_panel()
    assert panel["name"] == "lean"
    assert panel["evaluators"] == ["technical"]
    assert panel["max_round"] == 3


def test_the_full_panel_is_still_available_by_env(monkeypatch):
    monkeypatch.setenv("RANKING_PANEL", "full")
    panel = agents.ranking_panel()
    assert panel["name"] == "full"
    assert panel["evaluators"] == ["technical", "business", "originality"]
    assert panel["max_round"] == 6


def test_the_lean_panel_is_two_agents_and_three_rounds(monkeypatch):
    monkeypatch.setenv("RANKING_PANEL", "lean")
    panel = agents.ranking_panel()
    assert panel["name"] == "lean"
    assert panel["evaluators"] == ["technical"], "technical plus the judge is two agents"
    assert panel["max_round"] == 3


def test_an_unknown_panel_falls_back_to_the_default_rather_than_to_nothing(monkeypatch):
    monkeypatch.setenv("RANKING_PANEL", "whatever")
    assert agents.ranking_panel()["name"] == "lean"


def test_the_panel_decides_how_many_agents_are_built(monkeypatch):
    monkeypatch.setenv("NVIDIA_API_KEY", "test-only-value")

    full = agents.build_agents(is_coding=True, panel=agents.PANELS["full"])
    lean = agents.build_agents(is_coding=True, panel=agents.PANELS["lean"])

    # Each returns (evaluators, judge, user_proxy).
    assert len(full[0]) == 3
    assert len(lean[0]) == 1
    assert full[1].name == "RankingJudge"
    assert lean[1].name == "RankingJudge"


def test_the_judge_is_never_dropped(monkeypatch):
    monkeypatch.setenv("NVIDIA_API_KEY", "test-only-value")
    for name in agents.PANELS:
        evaluators, judge, _proxy = agents.build_agents(is_coding=False, panel=agents.PANELS[name])
        assert judge is not None, f"the {name} panel must still have a judge"
        assert len(evaluators) >= 1
