import json
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def relu_with_mask(rows):
    """Return (activations, mask), both lists of rows shaped like `rows`."""
    activations = [[value if value > 0 else 0.0 for value in row] for row in rows]
    mask = [[1 if value >= 0 else 0 for value in row] for row in rows]
    return activations, mask


def main():
    data = json.loads(sys.stdin.read())
    activations, mask = relu_with_mask(data["x"])
    for row in activations:
        print(" ".join(fmt(value) for value in row))
    print("---")
    for row in mask:
        print(" ".join(str(bit) for bit in row))


main()
