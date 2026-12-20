# Stage 7 starts from your accepted stage 6 program, which the workspace loads
# here. Keep everything so far and add the functions below it.
import json
import math
import sys


def add_bias(M, b):
    raise NotImplementedError("add_bias")


def feed_forward(X, W1, b1, W2, b2):
    raise NotImplementedError("feed_forward")


def main():
    data = json.loads(sys.stdin.read())
    print_matrix(feed_forward(data["X"], data["W1"], data["b1"], data["W2"], data["b2"]))


main()
