import json
import math
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def sigmoid(z):
    return 1.0 / (1.0 + math.exp(-z))


def softplus(z):
    return max(z, 0.0) + math.log1p(math.exp(-abs(z)))


def logits(X, w, b):
    return [sum(xj * wj for xj, wj in zip(row, w)) + b for row in X]


def loss(X, y, w, b):
    total = 0.0
    for z, label in zip(logits(X, w, b), y):
        p = sigmoid(z)
        total -= label * math.log(p) + (1 - label) * math.log(1 - p)
    return total / len(X)


def gd_step(X, y, w, b, lr):
    """Return (new_w, new_b)."""
    n = len(X)
    errors = [sigmoid(z) - label for z, label in zip(logits(X, w, b), y)]
    grad_w = [sum(e * row[j] for e, row in zip(errors, X)) / n for j in range(len(w))]
    grad_b = sum(errors) / n
    return [wj - lr * gj for wj, gj in zip(w, grad_w)], b - lr * grad_b


def main():
    data = json.loads(sys.stdin.read())
    X, y, w, b = data["X"], data["y"], data["w"], data["b"]
    print(fmt(loss(X, y, w, b)))
    new_w, new_b = gd_step(X, y, w, b, data["lr"])
    print(" ".join(fmt(v) for v in new_w))
    print(fmt(new_b))
    print(fmt(loss(X, y, new_w, new_b)))


main()
