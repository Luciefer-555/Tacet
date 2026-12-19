import json
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def leaky_relu(x, alpha):
    raise NotImplementedError("leaky_relu")


def leaky_relu_backward(x, upstream, alpha):
    raise NotImplementedError("leaky_relu_backward")


def main():
    data = json.loads(sys.stdin.read())
    print(" ".join(fmt(v) for v in leaky_relu(data["x"], data["alpha"])))
    print(" ".join(fmt(v) for v in leaky_relu_backward(data["x"], data["upstream"], data["alpha"])))


main()
