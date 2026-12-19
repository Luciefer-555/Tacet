def predict(params, X):
    """The arg-max class of every row; max() keeps the first, so ties go to the lowest index."""
    return [max(range(len(row)), key=lambda j: row[j]) for row in forward(params, X)["p"]]


def train(params, X, y, lr, epochs, report_every):
    """Return (reported, final_params); reported is a list of (epoch, loss)."""
    reported = []
    for epoch in range(epochs):
        loss, new_params = train_step(params, X, y, lr)
        if epoch % report_every == 0:
            reported.append((epoch, loss))
    return reported, new_params
