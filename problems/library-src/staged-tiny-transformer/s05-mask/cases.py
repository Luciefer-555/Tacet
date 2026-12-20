import random


def matrix(rng, rows, cols, scale=1.0):
    return [[round(rng.uniform(-scale, scale), 3) for _ in range(cols)] for _ in range(rows)]


def ids(rng, n, pads):
    return [rng.randint(2, 30) for _ in range(n - pads)] + [0] * pads


def cases():
    rng = random.Random(1905)
    return [
        {"input": {"Q": [[1, 0], [0, 1]], "K": [[1, 0], [0, 1]], "V": [[1, 2], [3, 4]], "key_ids": [5, 7], "causal": False}, "hidden": False},
        {"input": {"Q": [[1, 0], [0, 1]], "K": [[1, 0], [0, 1]], "V": [[1, 2], [3, 4]], "key_ids": [5, 0], "causal": False}, "hidden": False},
        {"input": {"Q": matrix(rng, 4, 4), "K": matrix(rng, 4, 4), "V": matrix(rng, 4, 3), "key_ids": [3, 9, 4, 8], "causal": True}, "hidden": True},
        {"input": {"Q": matrix(rng, 5, 4), "K": matrix(rng, 5, 4), "V": matrix(rng, 5, 2), "key_ids": ids(rng, 5, 2), "causal": True}, "hidden": True},
        {"input": {"Q": matrix(rng, 3, 2), "K": matrix(rng, 4, 2), "V": matrix(rng, 4, 2), "key_ids": ids(rng, 4, 1), "causal": False}, "hidden": True},
        {"input": {"Q": matrix(rng, 2, 3), "K": matrix(rng, 3, 3), "V": matrix(rng, 3, 2), "key_ids": [0, 0, 0], "causal": False}, "hidden": True, "tags": ["edge"]},
        {"input": {"Q": matrix(rng, 3, 2), "K": matrix(rng, 3, 2), "V": matrix(rng, 3, 2), "key_ids": [0, 4, 5], "causal": True}, "hidden": True, "tags": ["edge"]},
        {"input": {"Q": [[2]], "K": [[1]], "V": [[7]], "key_ids": [3], "causal": True}, "hidden": True, "tags": ["edge"]},
        {"input": {"Q": matrix(rng, 40, 12), "K": matrix(rng, 40, 12), "V": matrix(rng, 40, 12), "key_ids": ids(rng, 40, 9), "causal": True}, "hidden": True, "tags": ["large"]},
    ]
