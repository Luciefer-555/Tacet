import json
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


class Lcg:
    """The mask generator from the statement. Call next_uniform() once per activation."""

    def __init__(self, seed):
        self.state = seed

    def next_uniform(self):
        self.state = (1103515245 * self.state + 12345) % 2147483648
        return self.state / 2147483648


def dropout(x, p, seed, training):
    """Return (outputs, mask)."""
    if not training:
        return list(x), [1] * len(x)
    rng = Lcg(seed)
    mask = [1 if rng.next_uniform() >= p else 0 for _ in x]
    if p >= 1:
        return [0.0] * len(x), mask
    scale = 1.0 / (1.0 - p)
    return [value * scale if keep else 0.0 for value, keep in zip(x, mask)], mask


def main():
    data = json.loads(sys.stdin.read())
    outputs, mask = dropout(data["x"], data["p"], data["seed"], data["training"])
    print(" ".join(fmt(v) for v in outputs))
    print(" ".join(str(bit) for bit in mask))


main()
