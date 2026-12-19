import json
import math
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def loss(X, y, w, b):
    raise NotImplementedError("loss")


def gd_step(X, y, w, b, lr):
    """Return (new_w, new_b)."""
    raise NotImplementedError("gd_step")


def main():
    data = json.loads(sys.stdin.read())
    X, y, w, b = data["X"], data["y"], data["w"], data["b"]
    print(fmt(loss(X, y, w, b)))
    new_w, new_b = gd_step(X, y, w, b, data["lr"])
    print(" ".join(fmt(v) for v in new_w))
    print(fmt(new_b))
    print(fmt(loss(X, y, new_w, new_b)))


main()
