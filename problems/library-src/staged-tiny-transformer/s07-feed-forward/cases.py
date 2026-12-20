import random


def matrix(rng, rows, cols, low=-1.0, high=1.0):
    return [[round(rng.uniform(low, high), 3) for _ in range(cols)] for _ in range(rows)]


def vector(rng, size, low=-1.0, high=1.0):
    return [round(rng.uniform(low, high), 3) for _ in range(size)]


def block(rng, n, d, f):
    return {"X": matrix(rng, n, d), "W1": matrix(rng, d, f), "b1": vector(rng, f, -0.5, 0.5), "W2": matrix(rng, f, d), "b2": vector(rng, d, -0.5, 0.5)}


def cases():
    rng = random.Random(1907)
    return [
        {"input": {"X": [[1, 2]], "W1": [[1, 0, 1], [0, 1, 1]], "b1": [0, 1, -1], "W2": [[1, 0], [0, 1], [1, -1]], "b2": [0.5, 0]}, "hidden": False},
        {"input": {"X": matrix(rng, 3, 2, 0, 1), "W1": matrix(rng, 2, 4, 0, 1), "b1": vector(rng, 4, 0, 0.5), "W2": matrix(rng, 4, 2), "b2": vector(rng, 2)}, "hidden": False},
        {"input": block(rng, 4, 3, 6), "hidden": True},
        {"input": block(rng, 5, 4, 8), "hidden": True},
        {"input": {"X": [[1, 1], [-1, -1]], "W1": [[1, 1], [1, 1]], "b1": [-5, -5], "W2": [[2, 3], [4, 5]], "b2": [0.25, -0.25]}, "hidden": True, "tags": ["edge"]},
        {"input": {"X": [[3]], "W1": [[-1]], "b1": [0], "W2": [[2]], "b2": [1]}, "hidden": True, "tags": ["edge"]},
        {"input": block(rng, 32, 8, 32), "hidden": True, "tags": ["large"]},
    ]
