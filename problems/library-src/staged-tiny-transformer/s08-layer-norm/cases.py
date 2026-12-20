import random


def matrix(rng, rows, cols, scale=1.0):
    return [[round(rng.uniform(-scale, scale), 3) for _ in range(cols)] for _ in range(rows)]


def vector(rng, size, low, high):
    return [round(rng.uniform(low, high), 3) for _ in range(size)]


def cases():
    rng = random.Random(1908)
    return [
        {"input": {"X": [[1, 2, 3, 4]], "sub": [[0, 0, 0, 0]], "gamma": [1, 1, 1, 1], "beta": [0, 0, 0, 0]}, "hidden": False},
        {"input": {"X": matrix(rng, 2, 4), "sub": matrix(rng, 2, 4), "gamma": [1.5, 0.5, 1, 2], "beta": [0, 0.1, -0.2, 0.3]}, "hidden": False},
        {"input": {"X": matrix(rng, 3, 5, 2), "sub": matrix(rng, 3, 5), "gamma": vector(rng, 5, 0.5, 1.5), "beta": vector(rng, 5, -0.5, 0.5)}, "hidden": True},
        {"input": {"X": [[0, 2], [5, 5]], "sub": [[0, 0], [1, 1]], "gamma": [2, 3], "beta": [1, -1]}, "hidden": True, "tags": ["edge"]},
        {"input": {"X": [[4], [-2]], "sub": [[1], [1]], "gamma": [3], "beta": [0.5]}, "hidden": True, "tags": ["edge"]},
        {"input": {"X": matrix(rng, 2, 3), "sub": matrix(rng, 2, 3), "gamma": [-1, 0, 2], "beta": [0, 0, 0]}, "hidden": True, "tags": ["edge"]},
        {"input": {"X": matrix(rng, 32, 16, 3), "sub": matrix(rng, 32, 16), "gamma": vector(rng, 16, 0.5, 1.5), "beta": vector(rng, 16, -0.5, 0.5)}, "hidden": True, "tags": ["large"]},
    ]
