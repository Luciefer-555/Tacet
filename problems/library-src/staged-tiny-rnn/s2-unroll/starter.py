# Stage 2 starts from your accepted stage 1 program, which the workspace loads
# here. Keep rnn_cell() and add rnn_forward() below it.
import json
import math
import sys


def rnn_forward(Wx, Wh, b, xs, h0):
    raise NotImplementedError("rnn_forward")


def main():
    data = json.loads(sys.stdin.read())
    print_matrix(rnn_forward(data["Wx"], data["Wh"], data["b"], data["xs"], data["h0"]))


main()
