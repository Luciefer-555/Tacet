import json
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def mse_and_gradient(X, y, w, b):
    """Return (loss, grad_w, grad_b)."""
    raise NotImplementedError("mse_and_gradient")


def main():
    data = json.loads(sys.stdin.read())
    loss, grad_w, grad_b = mse_and_gradient(data["X"], data["y"], data["w"], data["b"])
    print(fmt(loss))
    print(" ".join(fmt(v) for v in grad_w))
    print(fmt(grad_b))


main()
