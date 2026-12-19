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
