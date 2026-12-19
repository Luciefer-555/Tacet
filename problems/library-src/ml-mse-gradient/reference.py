import json
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def mse_and_gradient(X, y, w, b):
    """Return (loss, grad_w, grad_b)."""
    n = len(X)
    residuals = [sum(xj * wj for xj, wj in zip(row, w)) + b - target for row, target in zip(X, y)]
    loss = sum(r * r for r in residuals) / n
    grad_w = [2.0 * sum(r * row[j] for r, row in zip(residuals, X)) / n for j in range(len(w))]
    grad_b = 2.0 * sum(residuals) / n
    return loss, grad_w, grad_b


def main():
    data = json.loads(sys.stdin.read())
    loss, grad_w, grad_b = mse_and_gradient(data["X"], data["y"], data["w"], data["b"])
    print(fmt(loss))
    print(" ".join(fmt(v) for v in grad_w))
    print(fmt(grad_b))


main()
