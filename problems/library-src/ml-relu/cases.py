import random


def cases():
    rng = random.Random(101)
    big = [[round(rng.uniform(-5, 5), 3) for _ in range(60)] for _ in range(60)]
    for index in range(0, 60, 7):
        big[index][index] = 0.0
    return [
        {"input": {"x": [[1.5, -2.0], [0.25, 3.0]]}, "hidden": False},
        {"input": {"x": [[-1.0, -0.5, 2.0]]}, "hidden": False},
        {"input": {"x": [[0.0, 1.0], [-1.0, 0.0]]}, "hidden": True, "tags": ["edge"]},
        {"input": {"x": [[-0.0]]}, "hidden": True, "tags": ["edge"]},
        {"input": {"x": [[-3.0, -2.0, -1.0]]}, "hidden": True, "tags": ["edge"]},
        {"input": {"x": [[1e-9, -1e-9]]}, "hidden": True, "tags": ["edge"]},
        {"input": {"x": big}, "hidden": True, "tags": ["large"]},
    ]
