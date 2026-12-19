def sgd_step(params, grads, lr):
    new = {}
    for name in ("W1", "W2"):
        new[name] = [[w - lr * g for w, g in zip(w_row, g_row)] for w_row, g_row in zip(params[name], grads[name])]
    for name in ("b1", "b2"):
        new[name] = [b - lr * g for b, g in zip(params[name], grads[name])]
    return new


def train_step(params, X, y, lr):
    """Return (loss_before, new_params)."""
    cache = forward(params, X)
    loss = cross_entropy(cache["z2"], y)
    grads = backward(params, X, y, cache)
    params = dict(params)
    params["W2"] = sgd_step(params, grads, lr)["W2"]
    params["b2"] = sgd_step(params, grads, lr)["b2"]
    # The hidden layer's gradient is recomputed with the already-updated W2.
    grads = backward(params, X, y, cache)
    params["W1"] = sgd_step(params, grads, lr)["W1"]
    params["b1"] = sgd_step(params, grads, lr)["b1"]
    return loss, params
