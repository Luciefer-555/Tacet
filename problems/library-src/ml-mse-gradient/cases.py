import random


def make(rng, n, d):
    X = [[round(rng.uniform(-3, 3), 2) for _ in range(d)] for _ in range(n)]
    y = [round(rng.uniform(-10, 10), 2) for _ in range(n)]
    w = [round(rng.uniform(-1, 1), 2) for _ in range(d)]
    return {"X": X, "y": y, "w": w, "b": round(rng.uniform(-1, 1), 2)}


def cases():
    rng = random.Random(707)
    return [
        {"input": {"X": [[1.0, 2.0]], "y": [3.0], "w": [0.5, -0.5], "b": 1.0}, "hidden": False},
        {"input": {"X": [[2.0]], "y": [1.0], "w": [1.0], "b": 0.0}, "hidden": False},
        {"input": {"X": [[1.0, 2.0], [3.0, 4.0]], "y": [1.0, 2.0], "w": [0.1, 0.2], "b": 0.0}, "hidden": True},
        {"input": {"X": [[1.0], [2.0], [3.0]], "y": [2.0, 4.0, 6.0], "w": [2.0], "b": 0.0}, "hidden": True, "tags": ["edge"]},
        {"input": {"X": [[0.0, 0.0], [0.0, 0.0]], "y": [1.0, -1.0], "w": [5.0, 5.0], "b": 0.0}, "hidden": True, "tags": ["edge"]},
        {"input": make(rng, 5, 3), "hidden": True},
        {"input": make(rng, 400, 7), "hidden": True, "tags": ["large"]},
    ]
