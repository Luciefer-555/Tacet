import random


def matrix(rng, rows, cols, scale):
    return [[round(rng.uniform(-scale, scale), 2) for _ in range(cols)] for _ in range(rows)]


def net(rng, d, h, c, scale=1.0):
    return {
        "W1": matrix(rng, d, h, scale),
        "b1": [round(rng.uniform(-0.5, 0.5), 2) for _ in range(h)],
        "W2": matrix(rng, h, c, scale),
        "b2": [round(rng.uniform(-0.5, 0.5), 2) for _ in range(c)],
    }


def blobs(rng, n, d, c):
    centres = [[rng.uniform(-2, 2) for _ in range(d)] for _ in range(c)]
    X, y = [], []
    for i in range(n):
        label = i % c
        X.append([round(centres[label][j] + rng.gauss(0, 0.6), 2) for j in range(d)])
        y.append(label)
    return X, y


def case(params, X, y=None, **extra):
    data = dict(params)
    data["X"] = X
    if y is not None:
        data["y"] = y
    data.update(extra)
    return data


def cases():
    rng = random.Random(1602)
    X, y = blobs(rng, 150, 8, 4)
    confident = {"W1": [[1.0]], "b1": [0.0], "W2": [[900.0, -900.0]], "b2": [0.0, 0.0]}
    return [
        {"input": case(net(rng, 2, 3, 2), [[1.0, 2.0], [0.5, -0.5]], [0, 1]), "hidden": False},
        {"input": case(net(rng, 3, 2, 3), [[0.2, 0.4, -0.1]], [2]), "hidden": False},
        {"input": case(net(rng, 3, 4, 3), [[1.0, -2.0, 0.5], [-1.0, 0.0, 2.0]], [1, 0]), "hidden": True},
        {"input": case(confident, [[1.0]], [1]), "hidden": True, "tags": ["edge"]},
        {"input": case(net(rng, 2, 2, 1), [[1.0, 1.0], [2.0, 0.0]], [0, 0]), "hidden": True, "tags": ["edge"]},
        {"input": case(net(rng, 2, 3, 3, scale=400.0), [[2.0, -1.0], [-2.0, 1.5]], [0, 2]), "hidden": True, "tags": ["edge"]},
        {"input": case(net(rng, 8, 10, 4), X, y), "hidden": True, "tags": ["large"]},
    ]
