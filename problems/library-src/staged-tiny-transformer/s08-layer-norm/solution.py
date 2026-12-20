def layer_norm(X, gamma, beta, eps=1e-5):
    out = []
    for row in X:
        mean = sum(row) / len(row)
        var = sum((v - mean) ** 2 for v in row) / len(row)
        inv_std = 1.0 / math.sqrt(var + eps)
        out.append([(v - mean) * inv_std * g + b for v, g, b in zip(row, gamma, beta)])
    return out


def add_and_norm(X, sub, gamma, beta):
    return layer_norm([[a + b for a, b in zip(x_row, s_row)] for x_row, s_row in zip(X, sub)], gamma, beta)
