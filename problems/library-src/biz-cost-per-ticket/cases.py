import random

PENALTY = "#{{penalty}}"


def case(tickets, rate, shifts, hidden, tags=(), target=40, penalty=PENALTY):
    return {"input": {"tickets": tickets, "rate": rate, "penalty": penalty, "target": target, "shifts": shifts}, "hidden": hidden, "tags": list(tags)}


def roster(rng, hours, count):
    """Shifts of 1 to 9 hours, priced close to what they save so that the choice is not obvious."""
    shifts = []
    for _ in range(count):
        length = rng.randint(1, 9)
        start = rng.randint(0, hours - length)
        shifts.append([start, start + length, length * rng.randint(150, 420) + rng.randint(0, 200)])
    return shifts


def volumes(rng, hours):
    return [rng.choice(["#{{t1}}", "#{{t2}}", "#{{t3}}", "#1{{t1}}", "#1{{t3}}", rng.randint(0, 12)]) for _ in range(hours)]


def cases():
    rng = random.Random(2525)
    return [
        case(["#{{t1}}", "#{{t2}}", 10, "#{{t3}}"], 8, [[0, 2, "#{{c1}}50"], [1, 4, 600], [2, 3, 300]], False),
        case(["#{{t2}}", 0, "#{{t1}}", 7, 3], 10, [[0, 1, "#{{c1}}00"], [2, 5, 500], [3, 4, 100]], False, target=30),
        # Nothing on offer: every ticket goes unanswered.
        case(["#{{t1}}", "#{{t2}}", "#{{t3}}"], 9, [], True, ["edge"]),
        # No tickets at all: any paid shift is a waste.
        case([0, 0, 0], 5, [[0, 3, "#{{c1}}00"]], True, ["edge"]),
        # The best ratio is the middle shift, but two shifts that skip it cost less in total.
        case([10, 10, 10, 10], 10, [[1, 3, 401], [0, 2, "#4{{c1}}0"], [2, 4, "#4{{c1}}0"]], True, ["edge"], penalty=100),
        # Equal totals: one long shift beats two short ones, and overlaps add no capacity.
        case(["#1{{t1}}", "#1{{t2}}", "#1{{t1}}", "#1{{t2}}"], 10, [[0, 2, 300], [2, 4, 300], [0, 4, 600], [1, 3, 299]], True, ["edge"]),
        case(volumes(rng, 24), 8, roster(rng, 24, 30), True, target=35),
        case(volumes(rng, 168), 9, roster(rng, 168, 300), True, ["large"], target=35),
    ]
