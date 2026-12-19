import json
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def sign(value):
    return (value > 0) - (value < 0)


def penalty(weights, biases, l1, l2):
    # Biases are deliberately ignored: they are not regularised.
    absolute = sum(abs(w) for row in weights for w in row)
    squares = sum(w * w for row in weights for w in row)
    return l1 * absolute + (l2 / 2.0) * squares


def penalty_gradient(weights, l1, l2):
    return [[l1 * sign(w) + l2 * w for w in row] for row in weights]


def main():
    data = json.loads(sys.stdin.read())
    print(fmt(penalty(data["weights"], data["biases"], data["l1"], data["l2"])))
    for row in penalty_gradient(data["weights"], data["l1"], data["l2"]):
        print(" ".join(fmt(v) for v in row))


main()
