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


def rnn_cell(Wx, Wh, b, x, h):
    raise NotImplementedError("rnn_cell")


def main():
    data = json.loads(sys.stdin.read())
    print_matrix([rnn_cell(data["Wx"], data["Wh"], data["b"], data["x"], data["h"])])


main()
