def transpose(M):
    return [list(column) for column in zip(*M)]


def column_sums(M):
    return [sum(column) for column in zip(*M)]


def backward(params, X, y, cache):
    """Gradients of the mean loss, keyed W1, b1, W2, b2."""
    n = len(X)
    dz2 = [[(p - (1.0 if j == label else 0.0)) / n for j, p in enumerate(row)] for row, label in zip(cache["p"], y)]
    dh = matmul(dz2, transpose(params["W2"]))
    dz1 = [[g if z > 0 else 0.0 for g, z in zip(grad_row, z_row)] for grad_row, z_row in zip(dh, cache["z1"])]
    return {
        "W1": matmul(transpose(X), dz1),
        "b1": column_sums(dz1),
        "W2": matmul(transpose(cache["h"]), dz2),
        "b2": column_sums(dz2),
    }


def print_gradients(grads):
    print_matrix(grads["W1"])
    print("---")
    print(" ".join(fmt(v) for v in grads["b1"]))
    print("---")
    print_matrix(grads["W2"])
    print("---")
    print(" ".join(fmt(v) for v in grads["b2"]))
