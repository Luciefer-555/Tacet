def add_bias(M, b):
    return [[v + bias for v, bias in zip(row, b)] for row in M]


def feed_forward(X, W1, b1, W2, b2):
    hidden = add_bias(matmul(X, W1), b1)
    return add_bias(matmul(hidden, W2), b2)
