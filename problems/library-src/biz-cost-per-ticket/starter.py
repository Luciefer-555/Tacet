import json
import sys


def per_ticket(total, tickets):
    """Rupees per ticket with two decimals, halves rounded up; 0.00 when there are no tickets."""
    paise = (total * 200 + tickets) // (2 * tickets) if tickets else 0
    return "%d.%02d" % divmod(paise, 100)


def solve(data):
    """Return the four output lines."""
    raise NotImplementedError("solve")


def main():
    print("\n".join(solve(json.loads(sys.stdin.read()))))


main()
