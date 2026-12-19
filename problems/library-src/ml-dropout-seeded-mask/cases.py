import random


def cases():
    rng = random.Random(505)
    big = [round(rng.uniform(-3, 3), 3) for _ in range(3000)]
    return [
        {"input": {"x": [1.0, 2.0, 3.0, 4.0], "p": 0.5, "seed": 42, "training": True}, "hidden": False},
        {"input": {"x": [0.5, -0.5, 1.5], "p": 0.2, "seed": 7, "training": True}, "hidden": False},
        {"input": {"x": [1.0, 2.0, 3.0], "p": 0.5, "seed": 42, "training": False}, "hidden": True, "tags": ["edge"]},
        {"input": {"x": [1.0, 2.0, 3.0], "p": 1.0, "seed": 9, "training": True}, "hidden": True, "tags": ["edge"]},
        {"input": {"x": [1.0, -2.0], "p": 0.0, "seed": 0, "training": True}, "hidden": True, "tags": ["edge"]},
        {"input": {"x": [3.0], "p": 0.9, "seed": 2147483646, "training": True}, "hidden": True, "tags": ["edge"]},
        {"input": {"x": big, "p": 0.3, "seed": 12345, "training": True}, "hidden": True, "tags": ["large"]},
    ]
