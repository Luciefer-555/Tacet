import random


def matrix(rng, rows, cols, scale=1.0):
    return [[round(rng.uniform(-scale, scale), 3) for _ in range(cols)] for _ in range(rows)]


def vector(rng, size, low=-0.5, high=0.5):
    return [round(rng.uniform(low, high), 3) for _ in range(size)]


def layer(rng, d, f):
    params = {name: matrix(rng, d, d, 0.8) for name in ("Wq", "Wk", "Wv", "Wo")}
    params.update({
        "W1": matrix(rng, d, f, 0.8), "b1": vector(rng, f), "W2": matrix(rng, f, d, 0.8), "b2": vector(rng, d),
        "gamma1": vector(rng, d, 0.5, 1.5), "beta1": vector(rng, d), "gamma2": vector(rng, d, 0.5, 1.5), "beta2": vector(rng, d),
    })
    return params


def ids(rng, n, pads):
    return [rng.randint(2, 30) for _ in range(n - pads)] + [0] * pads


def cases():
    rng = random.Random(1909)
    eye = [[1, 0], [0, 1]]
    simple = {"Wq": eye, "Wk": eye, "Wv": eye, "Wo": eye, "W1": [[1, -1], [0, 1]], "b1": [0, 0], "W2": eye, "b2": [0, 0],
              "gamma1": [1, 1], "beta1": [0, 0], "gamma2": [2, 1], "beta2": [0, 1]}
    return [
        {"input": {"X": [[1, 0], [0, 2]], "key_ids": [5, 6], "heads": 1, "params": simple}, "hidden": False},
        {"input": {"X": matrix(rng, 3, 4), "key_ids": ids(rng, 3, 1), "heads": 2, "params": layer(rng, 4, 8)}, "hidden": False},
        {"input": {"X": matrix(rng, 5, 4), "key_ids": ids(rng, 5, 2), "heads": 2, "params": layer(rng, 4, 8)}, "hidden": True},
        {"input": {"X": matrix(rng, 4, 6), "key_ids": ids(rng, 4, 1), "heads": 3, "params": layer(rng, 6, 12)}, "hidden": True},
        {"input": {"X": matrix(rng, 3, 4), "key_ids": [0, 0, 0], "heads": 2, "params": layer(rng, 4, 4)}, "hidden": True, "tags": ["edge"]},
        {"input": {"X": matrix(rng, 1, 4), "key_ids": [7], "heads": 4, "params": layer(rng, 4, 4)}, "hidden": True, "tags": ["edge"]},
        {"input": {"X": matrix(rng, 20, 12), "key_ids": ids(rng, 20, 6), "heads": 3, "params": layer(rng, 12, 24)}, "hidden": True, "tags": ["large"]},
    ]
