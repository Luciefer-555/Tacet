# Stage 8 starts from your accepted stage 7 program, which the workspace loads
# here. Keep everything so far and add the functions below it.
import json
import math
import sys


def layer_norm(X, gamma, beta, eps=1e-5):
    raise NotImplementedError("layer_norm")


def add_and_norm(X, sub, gamma, beta):
    raise NotImplementedError("add_and_norm")


def main():
    data = json.loads(sys.stdin.read())
    print_matrix(add_and_norm(data["X"], data["sub"], data["gamma"], data["beta"]))


main()
