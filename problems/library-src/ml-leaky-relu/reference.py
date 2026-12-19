import json
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def leaky_relu(x, alpha):
    return [value if value > 0 else alpha * value for value in x]


def leaky_relu_backward(x, upstream, alpha):
    return [grad if value > 0 else alpha * grad for value, grad in zip(x, upstream)]


def main():
    data = json.loads(sys.stdin.read())
    print(" ".join(fmt(v) for v in leaky_relu(data["x"], data["alpha"])))
    print(" ".join(fmt(v) for v in leaky_relu_backward(data["x"], data["upstream"], data["alpha"])))


main()
