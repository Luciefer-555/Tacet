import random


def grid(rng, rows, cols, low=-5, high=5):
    return [[rng.randint(low, high) for _ in range(cols)] for _ in range(rows)]


def stack(rng, channels, rows, cols, low=-5, high=5):
    return [grid(rng, rows, cols, low, high) for _ in range(channels)]


def cases():
    rng = random.Random(1801)
    return [
        {"input": {"image": [[1, 2, 3], [4, 5, 6], [7, 8, 9]], "kernel": [[1, 0], [0, 1]]}, "hidden": False},
        {"input": {"image": grid(rng, 4, 5), "kernel": [[0, 1, 0], [1, -4, 1], [0, 1, 0]]}, "hidden": False},
        {"input": {"image": [[1, 2, 3], [4, 5, 6], [7, 8, 9]], "kernel": [[1, 2], [3, 4]]}, "hidden": True},
        {"input": {"image": grid(rng, 5, 5), "kernel": [[-1, 0, 1], [-2, 0, 2], [-1, 0, 1]]}, "hidden": True},
        {"input": {"image": [[2, 3], [4, 5]], "kernel": [[1, -1], [0, 2]]}, "hidden": True, "tags": ["edge"]},
        {"input": {"image": grid(rng, 3, 6), "kernel": [[3]]}, "hidden": True, "tags": ["edge"]},
        {"input": {"image": grid(rng, 4, 6), "kernel": [[1, 2, -1]]}, "hidden": True, "tags": ["edge"]},
        {"input": {"image": grid(rng, 55, 55), "kernel": grid(rng, 5, 5, -2, 2)}, "hidden": True, "tags": ["large"]},
    ]
