import json
import math
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def sigmoid(x):
    # Only ever exponentiate a non-positive number, so exp cannot overflow.
    if x >= 0:
        return 1.0 / (1.0 + math.exp(-x))
    e = math.exp(x)
    return e / (1.0 + e)


def softplus(z):
    """log(1 + e^z) without overflow."""
    return max(z, 0.0) + math.log1p(math.exp(-abs(z)))


def log_sigmoid(x):
    return -softplus(-x)


def main():
    data = json.loads(sys.stdin.read())
    print(" ".join(fmt(sigmoid(v)) for v in data["x"]))
    print(" ".join(fmt(log_sigmoid(v)) for v in data["x"]))


main()
