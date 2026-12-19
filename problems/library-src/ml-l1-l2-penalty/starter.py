import json
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def penalty(weights, biases, l1, l2):
    raise NotImplementedError("penalty")


def penalty_gradient(weights, l1, l2):
    raise NotImplementedError("penalty_gradient")


def main():
    data = json.loads(sys.stdin.read())
    print(fmt(penalty(data["weights"], data["biases"], data["l1"], data["l2"])))
    for row in penalty_gradient(data["weights"], data["l1"], data["l2"]):
        print(" ".join(fmt(v) for v in row))


main()
