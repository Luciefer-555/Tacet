import json
import sys


def per_ticket(total, tickets):
    """Rupees per ticket with two decimals, halves rounded up; 0.00 when there are no tickets."""
    paise = (total * 200 + tickets) // (2 * tickets) if tickets else 0
    return "%d.%02d" % divmod(paise, 100)


def cheapest_booking(saved, shifts):
    """Return the lowest (cost, shifts booked), where an empty hour h costs saved[h]."""
    # best[h] settles hours 0..h-1. A shift booked from hour `start` settles any
    # hour up to its end, so the next shift may begin before this one is over.
    best = [(0, 0)]
    for hour in range(1, len(saved) + 1):
        choices = [(best[hour - 1][0] + saved[hour - 1], best[hour - 1][1])]
        choices += [(best[start][0] + cost, best[start][1] + 1) for start, end, cost in shifts if start < hour <= end]
        best.append(min(choices))
    return best[-1]


def solve(data):
    """Return the four output lines."""
    tickets, rate, penalty = data["tickets"], data["rate"], data["penalty"]
    saved = [min(count, rate) * penalty for count in tickets]
    unavoidable = sum(max(count - rate, 0) * penalty for count in tickets)
    cost, booked = cheapest_booking(saved, data["shifts"])
    total = unavoidable + cost
    return [
        "total %d" % total,
        "per ticket " + per_ticket(total, sum(tickets)),
        "shifts %d" % booked,
        "target " + ("met" if total <= data["target"] * sum(tickets) else "missed"),
    ]


def main():
    print("\n".join(solve(json.loads(sys.stdin.read()))))


main()
