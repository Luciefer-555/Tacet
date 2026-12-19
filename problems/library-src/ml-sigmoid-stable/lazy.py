import json
import math
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def sigmoid(x):
    return 1.0 / (1.0 + math.exp(-x))


def log_sigmoid(x):
    return math.log(sigmoid(x))


def main():
    data = json.loads(sys.stdin.read())
    print(" ".join(fmt(sigmoid(v)) for v in data["x"]))
    print(" ".join(fmt(log_sigmoid(v)) for v in data["x"]))


main()
