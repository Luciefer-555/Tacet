import random


def matrix(rng, rows, cols, scale=0.8):
    return [[round(rng.uniform(-scale, scale), 2) for _ in range(cols)] for _ in range(rows)]


def vector(rng, size, scale=0.5):
    return [round(rng.uniform(-scale, scale), 2) for _ in range(size)]


def rnn(rng, d, h, o=None, scale=0.8):
    params = {"Wx": matrix(rng, h, d, scale), "Wh": matrix(rng, h, h, scale), "b": vector(rng, h)}
    if o is not None:
        params["Wy"] = matrix(rng, o, h, scale)
        params["by"] = vector(rng, o)
    return params


def sequence(rng, steps, size, scale=1.0):
    return [vector(rng, size, scale) for _ in range(steps)]


def case(params, **extra):
    data = dict(params)
    data.update(extra)
    return data


def cases():
    rng = random.Random(1703)
    return [
        {"input": case(rnn(rng, 2, 3, 1), xs=[[1.0, -1.0], [0.5, 0.5]], h0=[0.0, 0.0, 0.0], ys=[[0.5], [-0.5]]), "hidden": False},
        {"input": case(rnn(rng, 2, 2, 1), xs=[[1.0, 0.0]], h0=[0.0, 0.0], ys=[[1.0]]), "hidden": False},
        {"input": case(rnn(rng, 3, 4, 2), xs=sequence(rng, 5, 3), h0=vector(rng, 4), ys=sequence(rng, 5, 2)), "hidden": True},
        {"input": case(rnn(rng, 1, 1, 3), xs=[[0.0]], h0=[0.0], ys=[[0.0, 0.0, 0.0]]), "hidden": True, "tags": ["edge"]},
        {"input": case(rnn(rng, 2, 2, 2), xs=sequence(rng, 3, 2), h0=[0.0, 0.0], ys=[[100.0, -100.0]] * 3), "hidden": True, "tags": ["edge"]},
        {"input": case(rnn(rng, 6, 8, 3), xs=sequence(rng, 150, 6), h0=vector(rng, 8), ys=sequence(rng, 150, 3)), "hidden": True, "tags": ["large"]},
    ]
