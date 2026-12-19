# Stage 4 starts from your accepted stage 3 program, which the workspace loads
# here. Keep everything so far and add bptt() below it.
import json
import math
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def bptt(params, xs, h0, ys):
    """Gradients of the sequence loss, keyed Wx, Wh, b, Wy, by."""
    raise NotImplementedError("bptt")


def main():
    data = json.loads(sys.stdin.read())
    grads = bptt(data, data["xs"], data["h0"], data["ys"])
    print_matrix(grads["Wx"])
    print("---")
    print_matrix(grads["Wh"])
    print("---")
    print_matrix([grads["b"]])
    print("---")
    print_matrix(grads["Wy"])
    print("---")
    print_matrix([grads["by"]])


main()
