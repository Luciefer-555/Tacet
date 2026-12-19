import random


def make(rng, n, d, scale):
    X = [[round(rng.uniform(-scale, scale), 2) for _ in range(d)] for _ in range(n)]
    y = [rng.randint(0, 1) for _ in range(n)]
    w = [round(rng.uniform(-1, 1), 2) for _ in range(d)]
    return {"X": X, "y": y, "w": w, "b": round(rng.uniform(-0.5, 0.5), 2), "lr": 0.1}


def cases():
    rng = random.Random(808)
    return [
        {"input": {"X": [[1.0, 2.0], [-1.0, 0.5]], "y": [1, 0], "w": [0.1, -0.2], "b": 0.0, "lr": 0.5}, "hidden": False},
        {"input": {"X": [[0.0]], "y": [1], "w": [0.0], "b": 0.0, "lr": 1.0}, "hidden": False},
        {"input": make(rng, 6, 3, 2), "hidden": True},
        {"input": {"X": [[800.0], [-800.0]], "y": [0, 1], "w": [1.0], "b": 0.0, "lr": 0.01}, "hidden": True, "tags": ["edge"]},
        {"input": {"X": [[50.0, 50.0]], "y": [1], "w": [1.0, 1.0], "b": 0.0, "lr": 0.1}, "hidden": True, "tags": ["edge"]},
        {"input": {"X": [[1.0], [1.0]], "y": [1, 1], "w": [0.0], "b": 0.0, "lr": 2.0}, "hidden": True, "tags": ["edge"]},
        {"input": make(rng, 300, 8, 60), "hidden": True, "tags": ["large"]},
    ]
