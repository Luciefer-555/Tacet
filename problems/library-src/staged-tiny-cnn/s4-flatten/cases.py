import random


def grid(rng, rows, cols, low=-5, high=5):
    return [[rng.randint(low, high) for _ in range(cols)] for _ in range(rows)]


def stack(rng, channels, rows, cols, low=-5, high=5):
    return [grid(rng, rows, cols, low, high) for _ in range(channels)]


def cases():
    rng = random.Random(1804)
    return [
        {"input": {"maps": [[[1, 2], [3, 4]]], "queries": [0, 3]}, "hidden": False},
        {"input": {"maps": [[[1, 2], [3, 4]], [[5, 6], [7, 8]]], "queries": [1, 4, 7]}, "hidden": False},
        {"input": {"maps": stack(rng, 3, 2, 3), "queries": [0, 5, 6, 17]}, "hidden": True},
        {"input": {"maps": [[[9]]], "queries": [0]}, "hidden": True, "tags": ["edge"]},
        {"input": {"maps": stack(rng, 4, 1, 1), "queries": []}, "hidden": True, "tags": ["edge"]},
        {"input": {"maps": stack(rng, 2, 3, 1), "queries": [2, 3, 5]}, "hidden": True, "tags": ["edge"]},
        {"input": {"maps": stack(rng, 8, 16, 16, 0, 9), "queries": [0, 255, 256, 1000, 2047]}, "hidden": True, "tags": ["large"]},
    ]
