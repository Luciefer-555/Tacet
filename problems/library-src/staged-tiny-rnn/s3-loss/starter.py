# Stage 3 starts from your accepted stage 2 program, which the workspace loads
# here. Keep everything so far and add the two functions below.
import json
import math
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def sequence_outputs(Wy, by, states):
    raise NotImplementedError("sequence_outputs")


def sequence_loss(outputs, targets):
    raise NotImplementedError("sequence_loss")


def main():
    data = json.loads(sys.stdin.read())
    states = rnn_forward(data["Wx"], data["Wh"], data["b"], data["xs"], data["h0"])
    outputs = sequence_outputs(data["Wy"], data["by"], states)
    print(fmt(sequence_loss(outputs, data["ys"])))
    print_matrix(outputs)


main()
