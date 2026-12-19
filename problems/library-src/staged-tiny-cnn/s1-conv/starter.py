import json
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def print_matrix(rows):
    for row in rows:
        print(" ".join(fmt(v) for v in row))


def conv2d_valid(image, kernel):
    raise NotImplementedError("conv2d_valid")


def main():
    data = json.loads(sys.stdin.read())
    print_matrix(conv2d_valid(data["image"], data["kernel"]))


main()
