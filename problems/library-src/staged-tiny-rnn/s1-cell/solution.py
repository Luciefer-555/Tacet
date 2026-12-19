def matvec(M, v):
    return [sum(m * x for m, x in zip(row, v)) for row in M]


def rnn_cell(Wx, Wh, b, x, h):
    """One step: tanh(Wx x + Wh h + b)."""
    return [math.tanh(a + c + d) for a, c, d in zip(matvec(Wx, x), matvec(Wh, h), b)]
