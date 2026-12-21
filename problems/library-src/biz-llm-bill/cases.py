import random

PRICES = {"large": [300, 30, 1500], "small": [80, 8, 400]}
CUT = "#{{cut}}"


def case(log, budget, hidden, tags=(), ttl=600, cut=CUT):
    return {"input": {"prices": PRICES, "ttl": ttl, "budget": budget, "cut": cut, "log": log}, "hidden": hidden, "tags": list(tags)}


def large_log(rng, count):
    log, t = [], 0
    for _ in range(count):
        t += rng.randint(1, 40)
        prompt = "#{{%s}}%03d" % (rng.choice(["p1", "p2", "p3"]), rng.randint(0, 999))
        output = "#{{%s}}%02d" % (rng.choice(["o1", "o2"]), rng.randint(0, 99))
        model = "large" if rng.random() < 0.8 else "small"
        log.append([t, "q%d" % rng.randint(1, 260), model, prompt, rng.choice([0, 0, 500, 1200]), output,
                    rng.choice([0, 0, 0, 1, 2]), rng.choice([0, 300, 900, 1800]), rng.randint(1, 9), rng.randint(1, 4)])
    return log


def cases():
    rng = random.Random(2121)
    return [
        case([
            [0, "refund", "large", "#{{p1}}000", 0, "#{{o1}}00", 0, 0, 2, 1],
            [60, "refund", "large", "#{{p1}}000", 0, "#{{o1}}00", 0, 0, 2, 1],
            [90, "summary", "large", "#{{p2}}000", 1000, "#{{o2}}00", 1, 2000, 4, 1],
        ], 5, False),
        case([
            [0, "order-status", "large", "#{{p1}}200", 1000, "#{{o1}}20", 0, 500, 1, 1],
            [30, "invoice", "small", "#{{p2}}100", 0, "#{{o2}}10", 0, 1500, 9, 2],
            [45, "warranty", "large", "#{{p3}}500", 0, "#{{o1}}50", 2, 1000, 3, 1],
        ], 8, False),
        # Hits do not restart the clock: 0 is sent, 600 is a hit, 601 is sent again, 1201 is a hit.
        case([[t, "hours", "large", "#{{p1}}000", 0, "#{{o1}}00", 0, 0, 5, 1] for t in (0, 600, 601, 1201)], 0, True, ["edge"]),
        case([], 4, True, ["edge"]),
        # No budget at all: only the free answer cache can help.
        case([[0, "a", "large", "#{{p2}}000", 0, "#{{o2}}00", 1, 1000, 1, 1], [5, "b", "large", "#{{p3}}000", 0, "#{{o1}}00", 0, 900, 1, 1]], 0, True, ["edge"]),
        # Knapsack trap: the 3-point request has the best saving per point but blocks
        # the two 2-point ones that together save more within 4 points.
        case([
            [0, "x", "large", "#{{p1}}300", 0, "#{{o1}}00", 1, 0, 3, 1],
            [1, "y", "large", "#{{p1}}900", 0, "#{{o1}}00", 0, 0, 2, 1],
            [2, "z", "large", "#{{p1}}900", 0, "#{{o1}}00", 0, 0, 2, 1],
        ], 4, True, ["edge"], cut=95),
        # The cheapest single change that reaches the target is not the one with the best ratio.
        case([
            [0, "m", "large", "#{{p1}}000", 0, "#{{o1}}00", 0, 1500, 7, 2],
            [1, "n", "large", "#{{p2}}000", 0, "#{{o1}}00", 1, 1000, 5, 3],
            [2, "o", "large", "#{{p3}}000", 0, "#{{o2}}00", 0, 2500, 6, 1],
            [3, "p", "small", "#{{p2}}500", 500, "#{{o2}}00", 3, 2000, 1, 2],
        ], 20, True),
        case(large_log(rng, 60), 60, True),
        case(large_log(rng, 330), 300, True, ["large"]),
    ]
