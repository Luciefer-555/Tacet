import random


def case(jobs, outages, policies, hidden, tags=(), budget=1000, goal=90, limit="#{{limit}}", window="#{{window}}"):
    return {"input": {"limit": limit, "window": window, "price": "#{{price}}", "budget": budget, "goal": goal,
                      "outages": outages, "policies": policies, "jobs": jobs}, "hidden": hidden, "tags": list(tags)}


def large(rng):
    jobs = [["#{{%s}}%03d" % (rng.choice(["a1", "a2"]), rng.randint(0, 999)), rng.randint(20, 400)] for _ in range(420)]
    jobs += [[rng.randint(0, 999), rng.randint(5, 90)] for _ in range(30)]
    return case(jobs, [["#{{a1}}200", "#{{a1}}420"], ["#{{a2}}600", "#{{a2}}790"], [100, 160]],
                [[1, 8, 3], [2, 64, 5], [5, 40, 4], [10, 120, 6], [30, 30, 2]], True, ["large"], budget=9000, goal=70)


def cases():
    rng = random.Random(2323)
    return [
        case([[0, 40], [0, 40], ["#{{a1}}", 40]], [[0, "#{{end}}"]], [[1, 8, 3], [8, 24, 3]], False),
        case([[0, 30], [20, 30], ["#{{a2}}0", 30]], [[20, 23]], [[1, 4, 2], [4, 16, 2]], False),
        # A burst on both sides of second `window`: a limit that resets on the clock lets it through.
        case([["#{{window}}", 60] for _ in range(9)] + [[7, 60] for _ in range(9)], [], [[1, 1, 1]], True, ["edge"]),
        # No jobs: every policy is good enough and costs nothing.
        case([], [[0, 5]], [[1, 1, 1], [2, 2, 2]], True, ["edge"]),
        # The last useful second counts, the one after does not.
        case([[0, 4], [0, 3]], [[0, 4]], [[4, 4, 2], [1, 4, 2]], True, ["edge"], goal=50),
        # The budget runs out long before the retries do.
        case([["#{{a1}}", 90], ["#{{a2}}", 90], [40, 90], [41, 90], [42, 90]], [[0, 12]], [[2, 32, 5], [16, 16, 3]], True, ["edge"], budget=36),
        # Nobody reaches the goal.
        case([[0, 10], ["#{{a1}}", 10]], [[0, 500]], [[1, 8, 4], [3, 3, 2]], True, ["edge"]),
        case([[rng.randint(0, 60), rng.randint(5, 80)] for _ in range(40)], [["#{{a1}}", "#3{{a2}}"]],
             [[1, 16, 4], [4, 32, 4], [9, 9, 5]], True, budget=600, goal=50),
        large(rng),
    ]
