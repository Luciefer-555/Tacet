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
    means, stds = [], []
    for name in columns:
        present = [value for value in train.column(name) if value is not None]
        mean = sum(present) / len(present)
        variance = sum((value - mean) ** 2 for value in present) / len(present)
        means.append(mean)
        stds.append(math.sqrt(variance))
    return means, stds


def transform(test, columns, means, stds):
    """Return the normalised test rows, one list per record."""
    rows = []
    for record in test.records:
        row = []
        for name, mean, std in zip(columns, means, stds):
            value = record.get(name)
            if value is None:
                value = mean
            row.append(0.0 if std == 0 else (value - mean) / std)
        rows.append(row)
    return rows


def main():
    data = json.loads(sys.stdin.read())
    columns = data["columns"]
    train, test = Table(data["train"]), Table(data["test"])
    means, stds = fit(Table(data["train"] + data["test"]), columns)
    print(" ".join(["mean"] + [fmt(v) for v in means]))
    print(" ".join(["std"] + [fmt(v) for v in stds]))
    for row in transform(test, columns, means, stds):
        print(" ".join(fmt(v) for v in row))


main()
