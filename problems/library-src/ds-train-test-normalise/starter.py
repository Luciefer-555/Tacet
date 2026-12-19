import json
import math
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


class Table:
    """A tiny stand-in for a DataFrame: a list of records, one dict per row."""

    def __init__(self, records):
        self.records = records

    def column(self, name):
        """Every value in a column, None where it is missing or null."""
        return [record.get(name) for record in self.records]


def fit(train, columns):
    """Return (means, stds) from the training table, one per column."""
    raise NotImplementedError("fit")


def transform(test, columns, means, stds):
    """Return the normalised test rows, one list per record."""
    raise NotImplementedError("transform")


def main():
    data = json.loads(sys.stdin.read())
    columns = data["columns"]
    train, test = Table(data["train"]), Table(data["test"])
    means, stds = fit(train, columns)
    print(" ".join(["mean"] + [fmt(v) for v in means]))
    print(" ".join(["std"] + [fmt(v) for v in stds]))
    for row in transform(test, columns, means, stds):
        print(" ".join(fmt(v) for v in row))


main()
