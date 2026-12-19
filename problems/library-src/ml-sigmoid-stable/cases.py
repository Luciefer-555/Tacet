import random


def cases():
    rng = random.Random(303)
    big = [round(rng.uniform(-1500, 1500), 2) for _ in range(1500)]
    return [
        {"input": {"x": [0.0, 2.0, -2.0]}, "hidden": False},
        {"input": {"x": [5.0, -5.0, 0.5]}, "hidden": False},
        {"input": {"x": [-1000.0, 1000.0]}, "hidden": True, "tags": ["edge"]},
        {"input": {"x": [-745.0, -40.0, 40.0]}, "hidden": True, "tags": ["edge"]},
        {"input": {"x": [-2000.0]}, "hidden": True, "tags": ["edge"]},
        {"input": {"x": [1e-12, -1e-12, 36.5]}, "hidden": True, "tags": ["edge"]},
        {"input": {"x": big}, "hidden": True, "tags": ["large"]},
    ]
