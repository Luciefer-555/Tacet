import json
import sys


def dollars(units):
    """Print an amount held in millionths of a cent as dollars, exactly."""
    return "$%d.%08d" % divmod(units, 10 ** 8)


def solve(data):
    """Return the five output lines."""
    raise NotImplementedError("solve")


def main():
    print("\n".join(solve(json.loads(sys.stdin.read()))))


main()
