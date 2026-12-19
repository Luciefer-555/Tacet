def cross_entropy(z2, y):
    """Mean cross-entropy over the batch, from the logits."""
    probabilities = softmax_rows(z2)
    return -sum(math.log(p[label]) for p, label in zip(probabilities, y)) / len(y)
