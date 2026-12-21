import json
import sys


def solve(data):
    """Return the five output lines."""
    raise NotImplementedError("solve")


def main():
    print("\n".join(solve(json.loads(sys.stdin.read()))))


main()
