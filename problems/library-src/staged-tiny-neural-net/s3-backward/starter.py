# Stage 3 starts from your accepted stage 2 program, which the workspace loads
# here. Keep forward() and cross_entropy() and add backward() below them.
import json
import math
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def backward(params, X, y, cache):
    """Gradients of the mean loss, keyed W1, b1, W2, b2."""
    raise NotImplementedError("backward")


def print_gradients(grads):
    print_matrix(grads["W1"])
    print("---")
    print(" ".join(fmt(v) for v in grads["b1"]))
    print("---")
    print_matrix(grads["W2"])
    print("---")
    print(" ".join(fmt(v) for v in grads["b2"]))


def main():
    data = json.loads(sys.stdin.read())
    params = read_params(data)
    cache = forward(params, data["X"])
    print_gradients(backward(params, data["X"], data["y"], cache))


main()
