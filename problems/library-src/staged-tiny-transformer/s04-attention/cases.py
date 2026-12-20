import random


def matrix(rng, rows, cols, scale=1.0):
    return [[round(rng.uniform(-scale, scale), 3) for _ in range(cols)] for _ in range(rows)]


def cases():
    rng = random.Random(1904)
    return [
        {"input": {"Q": [[1], [2]], "K": [[1], [0], [-1]], "V": [[1, 0], [0, 1], [1, 1]]}, "hidden": False},
        {"input": {"Q": matrix(rng, 3, 4), "K": matrix(rng, 3, 4), "V": matrix(rng, 3, 2)}, "hidden": False},
        {"input": {"Q": matrix(rng, 2, 4, 2), "K": matrix(rng, 5, 4, 2), "V": matrix(rng, 5, 3)}, "hidden": True},
        {"input": {"Q": matrix(rng, 4, 9, 2), "K": matrix(rng, 4, 9, 2), "V": matrix(rng, 4, 4)}, "hidden": True},
        {"input": {"Q": [[1, 2]], "K": [[3, 4]], "V": [[5, 6, 7]]}, "hidden": True, "tags": ["edge"]},
        {"input": {"Q": [[0, 0], [1, 1]], "K": [[2, 2], [2, 2], [2, 2]], "V": [[1, 2], [3, 4], [5, 6]]}, "hidden": True, "tags": ["edge"]},
        {"input": {"Q": [[1000, 0]], "K": [[1000, 0], [999, 0]], "V": [[1], [0]]}, "hidden": True, "tags": ["edge"]},
        {"input": {"Q": matrix(rng, 40, 16), "K": matrix(rng, 40, 16), "V": matrix(rng, 40, 16)}, "hidden": True, "tags": ["large"]},
    ]
