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
    rng = random.Random(1605)
    small_X, small_y = blobs(rng, 12, 2, 2)
    mid_X, mid_y = blobs(rng, 30, 3, 3)
    X, y = blobs(rng, 180, 4, 3)
    return [
        {"input": case(net(rng, 2, 3, 2, scale=0.5), small_X, small_y, lr=0.5, epochs=1, report_every=1), "hidden": False},
        {"input": case(net(rng, 2, 3, 2, scale=0.5), small_X, small_y, lr=0.5, epochs=4, report_every=1), "hidden": False},
        {"input": case(net(rng, 3, 5, 3, scale=0.5), mid_X, mid_y, lr=0.5, epochs=20, report_every=5), "hidden": True},
        {"input": case(net(rng, 2, 2, 2, scale=0.5), small_X, small_y, lr=0.5, epochs=3, report_every=10), "hidden": True, "tags": ["edge"]},
        {"input": case(net(rng, 2, 3, 2, scale=0.5), small_X, small_y, lr=0.0, epochs=5, report_every=2), "hidden": True, "tags": ["edge"]},
        {"input": case(net(rng, 4, 6, 3, scale=0.5), X, y, lr=0.3, epochs=40, report_every=8), "hidden": True, "tags": ["large"]},
    ]
