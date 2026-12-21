import json
import sys


def per_ticket(total, tickets):
    """Rupees per ticket with two decimals, halves rounded up; 0.00 when there are no tickets."""
    paise = (total * 200 + tickets) // (2 * tickets) if tickets else 0
    return "%d.%02d" % divmod(paise, 100)


def cheapest_booking(saved, shifts):
    """Keep booking the shift with the best saving per rupee while one pays for itself."""
    empty = set(range(len(saved)))
    cost, booked, left = 0, 0, list(shifts)
    while True:
        worth = []
        for shift in left:
            gain = sum(saved[hour] for hour in range(shift[0], shift[1]) if hour in empty)
            if gain > shift[2]:
                worth.append((gain / max(shift[2], 1), shift))
        if not worth:
            return cost + sum(saved[hour] for hour in empty), booked
        _, shift = max(worth)
        left.remove(shift)
        empty -= set(range(shift[0], shift[1]))
        cost += shift[2]
        booked += 1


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
