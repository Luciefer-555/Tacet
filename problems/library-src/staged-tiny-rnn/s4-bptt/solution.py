def zeros(rows, cols):
    return [[0.0] * cols for _ in range(rows)]


def add_outer(M, u, v):
    """M += u v^T, in place."""
    for row, a in zip(M, u):
        for j, b in enumerate(v):
            row[j] += a * b


def transpose_matvec(M, v):
    """M^T v."""
    return [sum(M[i][j] * v[i] for i in range(len(M))) for j in range(len(M[0]))]


def bptt(params, xs, h0, ys):
    """Gradients of the sequence loss, keyed Wx, Wh, b, Wy, by."""
    Wx, Wh, b, Wy, by = params["Wx"], params["Wh"], params["b"], params["Wy"], params["by"]
    states = rnn_forward(Wx, Wh, b, xs, h0)
    outputs = sequence_outputs(Wy, by, states)
    steps, hidden, outs = len(xs), len(b), len(by)
    scale = 2.0 / (steps * outs)
    grads = {"Wx": zeros(hidden, len(xs[0])), "Wh": zeros(hidden, hidden), "b": [0.0] * hidden,
             "Wy": zeros(outs, hidden), "by": [0.0] * outs}
    dh_next = [0.0] * hidden
    for t in reversed(range(steps)):
        dy = [scale * (o - target) for o, target in zip(outputs[t], ys[t])]
        add_outer(grads["Wy"], dy, states[t])
        grads["by"] = [g + d for g, d in zip(grads["by"], dy)]
        dh = [a + c for a, c in zip(transpose_matvec(Wy, dy), dh_next)]
        dz = [g * (1.0 - h * h) for g, h in zip(dh, states[t])]
        previous = states[t - 1] if t > 0 else h0
        add_outer(grads["Wx"], dz, xs[t])
        add_outer(grads["Wh"], dz, previous)
        grads["b"] = [g + d for g, d in zip(grads["b"], dz)]
        dh_next = transpose_matvec(Wh, dz)
    return grads
