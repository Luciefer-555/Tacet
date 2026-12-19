import random


def cases():
    rng = random.Random(202)
    n = 1500
    x = [round(rng.uniform(-10, 10), 2) for _ in range(n)]
    up = [round(rng.uniform(-1, 1), 2) for _ in range(n)]
    x[10] = 0.0
    return [
        {"input": {"alpha": 0.01, "x": [2.0, -3.0], "upstream": [0.5, 1.0]}, "hidden": False},
        {"input": {"alpha": 0.01, "x": [-100.0, 0.5, -0.5], "upstream": [1.0, 1.0, -2.0]}, "hidden": False},
        {"input": {"alpha": 0.2, "x": [-1.0, 1.0, -4.0], "upstream": [1.0, 1.0, 0.5]}, "hidden": True},
        {"input": {"alpha": 0.0, "x": [-1.0, 0.0, 3.0], "upstream": [2.0, 2.0, 2.0]}, "hidden": True, "tags": ["edge"]},
        {"input": {"alpha": 0.3, "x": [0.0], "upstream": [5.0]}, "hidden": True, "tags": ["edge"]},
        {"input": {"alpha": 0.05, "x": [-1e-7], "upstream": [1e-7]}, "hidden": True, "tags": ["edge"]},
        {"input": {"alpha": 0.1, "x": x, "upstream": up}, "hidden": True, "tags": ["large"]},
    ]
