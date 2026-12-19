import json
import math
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def print_matrix(rows):
    for row in rows:
        print(" ".join(fmt(v) for v in row))


def read_params(data):
    return {name: data[name] for name in ("W1", "b1", "W2", "b2")}


def forward(params, X):
    """Return a dict with z1, h, z2 and p, each a list of rows."""
    raise NotImplementedError("forward")


def main():
    data = json.loads(sys.stdin.read())
    print_matrix(forward(read_params(data), data["X"])["p"])


main()
