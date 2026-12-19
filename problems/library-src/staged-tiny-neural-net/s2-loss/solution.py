def logsumexp(row):
    top = max(row)
    return top + math.log(sum(math.exp(v - top) for v in row))


def cross_entropy(z2, y):
    """Mean cross-entropy over the batch, from the logits."""
    return sum(logsumexp(row) - row[label] for row, label in zip(z2, y)) / len(y)
