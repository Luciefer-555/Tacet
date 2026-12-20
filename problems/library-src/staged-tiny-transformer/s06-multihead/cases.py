import random


def matrix(rng, rows, cols, scale=1.0):
    return [[round(rng.uniform(-scale, scale), 3) for _ in range(cols)] for _ in range(rows)]


def params(rng, d):
    return {name: matrix(rng, d, d, 0.8) for name in ("Wq", "Wk", "Wv", "Wo")}


def ids(rng, n, pads):
    return [rng.randint(2, 30) for _ in range(n - pads)] + [0] * pads


def identity(d):
    return [[1 if i == j else 0 for j in range(d)] for i in range(d)]


def cases():
    rng = random.Random(1906)
    eye = identity(2)
    return [
        {"input": {"X": [[1, 0], [0, 1], [1, 1]], "params": {"Wq": eye, "Wk": eye, "Wv": eye, "Wo": eye}, "heads": 1, "key_ids": [4, 5, 6], "causal": False}, "hidden": False},
        {"input": {"X": matrix(rng, 3, 4), "params": params(rng, 4), "heads": 2, "key_ids": [4, 5, 6], "causal": False}, "hidden": False},
        {"input": {"X": matrix(rng, 4, 4), "params": params(rng, 4), "heads": 2, "key_ids": ids(rng, 4, 1), "causal": True}, "hidden": True},
        {"input": {"X": matrix(rng, 5, 6), "params": params(rng, 6), "heads": 3, "key_ids": ids(rng, 5, 0), "causal": False}, "hidden": True},
        {"input": {"X": matrix(rng, 3, 4), "params": params(rng, 4), "heads": 4, "key_ids": ids(rng, 3, 0), "causal": False}, "hidden": True, "tags": ["edge"]},
        {"input": {"X": matrix(rng, 4, 4), "params": params(rng, 4), "heads": 2, "key_ids": [0, 0, 0, 0], "causal": False}, "hidden": True, "tags": ["edge"]},
        {"input": {"X": matrix(rng, 1, 4), "params": params(rng, 4), "heads": 2, "key_ids": [9], "causal": True}, "hidden": True, "tags": ["edge"]},
        {"input": {"X": matrix(rng, 24, 16), "params": params(rng, 16), "heads": 4, "key_ids": ids(rng, 24, 5), "causal": False}, "hidden": True, "tags": ["large"]},
    ]
