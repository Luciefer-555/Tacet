# Stage 2 starts from your accepted stage 1 program, which the workspace loads
# here. Keep forward() and add cross_entropy() below it.
import json
import math
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def cross_entropy(z2, y):
    """Mean cross-entropy over the batch, from the logits."""
    raise NotImplementedError("cross_entropy")


def main():
    data = json.loads(sys.stdin.read())
    cache = forward(read_params(data), data["X"])
    print(fmt(cross_entropy(cache["z2"], data["y"])))


main()
