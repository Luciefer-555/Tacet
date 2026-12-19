def read_params(data):
    return {name: data[name] for name in ("W1", "b1", "W2", "b2")}


def matmul(A, B):
    """An (n x k) matrix times a (k x m) matrix."""
    columns = list(zip(*B))
    return [[sum(a * b for a, b in zip(row, column)) for column in columns] for row in A]


def add_bias(M, bias):
    return [[v + b for v, b in zip(row, bias)] for row in M]


def relu(M):
    return [[v if v > 0 else 0.0 for v in row] for row in M]


def softmax_rows(M):
    out = []
    for row in M:
        top = max(row)
        exps = [math.exp(v - top) for v in row]
        total = sum(exps)
        out.append([e / total for e in exps])
    return out


def forward(params, X):
    """Return a dict with z1, h, z2 and p, each a list of rows."""
    z1 = add_bias(matmul(X, params["W1"]), params["b1"])
    h = relu(z1)
    z2 = add_bias(matmul(h, params["W2"]), params["b2"])
    return {"z1": z1, "h": h, "z2": z2, "p": softmax_rows(z2)}
