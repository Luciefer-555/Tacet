import random

CHECKOUT = [["auth", []], ["cart", ["auth"]], ["stock", ["cart"]], ["price", ["cart", "stock"]], ["pay", ["price"]]]


def case(target, stages, traces, fixes, hidden, tags=()):
    return {"input": {"target": target, "stages": stages, "traces": traces, "fixes": fixes}, "hidden": hidden, "tags": list(tags)}


def large(rng):
    names = ["gateway", "auth", "cart", "stock", "price", "tax", "coupons", "fraud", "shipping", "pay", "email"]
    waits = {"gateway": [], "auth": ["gateway"], "cart": ["auth"], "stock": ["cart"], "price": ["cart", "stock"],
             "tax": ["price"], "coupons": ["price", "tax"], "fraud": ["auth", "cart"], "shipping": ["stock", "coupons"],
             "pay": ["fraud", "shipping", "coupons"], "email": ["pay"]}
    order = names[:]
    rng.shuffle(order)
    stages = [[name, waits[name]] for name in order]
    traces = [["#{{%s}}%d" % (rng.choice(["s1", "s2", "s3", "s4"]), rng.randint(0, 9)) if rng.random() < 0.7 else rng.randint(20, 160)
               for _ in names] for _ in range(100)]
    fixes = [["cache", "stock", 15, 3], ["parallel", "price", "stock", 2], ["parallel", "coupons", "tax", 2], ["cache", "tax", 10, 4],
             ["parallel", "shipping", "coupons", 3], ["cache", "fraud", 30, 5], ["cache", "pay", 40, 6], ["cache", "cart", 12, 2]]
    return case("#{{slo}}", stages, traces, fixes, True, ["large"])


def cases():
    rng = random.Random(2222)
    twins = [["api", []], ["ads", ["api"]], ["recs", ["api"]], ["render", ["recs", "ads"]]]
    return [
        case("#{{slo}}", CHECKOUT,
             [[40, 60, 200, 150, 90], [50, "#{{s2}}0", "#{{s1}}00", 180, 110], [45, 70, 260, 160, 100]],
             [["cache", "stock", 20, 3], ["parallel", "price", "stock", 2], ["cache", "price", 30, 1]], False),
        case(400, [["search", ["login"]], ["login", []], ["filters", ["login"]], ["results", ["search", "filters"]]],
             [["#{{s1}}10", 50, 90, 60], [180, 40, "#{{s2}}5", 70]],
             [["cache", "search", 40, 2], ["cache", "results", 25, 3]], False),
        # Two equal branches: caching either one alone changes nothing.
        case(420, twins, [[50, "#4{{s1}}0", "#4{{s1}}0", 120], [40, "#4{{s2}}0", "#4{{s2}}0", 110]],
             [["cache", "render", 60, 3], ["cache", "ads", 80, 2], ["cache", "recs", 80, 2], ["cache", "api", 20, 9]], True, ["edge"]),
        # Already on target: no fixes.
        case(5000, CHECKOUT, [["#{{s1}}0", "#{{s2}}0", 30, 20, 10]], [["cache", "stock", 5, 1]], True, ["edge"]),
        # Not reachable, even with everything applied.
        case(60, CHECKOUT, [[70, "#{{s3}}5", "#{{s1}}00", 90, 80]], [["parallel", "price", "stock", 2], ["cache", "stock", 10, 4]], True, ["edge"]),
        # One slow checkout in twenty sits above the p95 and must not drive the choice.
        case("#{{slo}}", [["db", []], ["page", ["db"]]], [["#{{s3}}9%d" % (i % 10), 40 + i] for i in range(19)] + [[9000, 60]],
             [["cache", "db", 100, 4], ["cache", "page", 10, 1]], True, ["edge"]),
        # Three choices take 2 days; the pair of 1-day fixes leaves the lowest p95.
        case("#{{s1}}50", twins, [[35, "#{{s1}}05", "#{{s1}}05", 40]],
             [["cache", "render", 10, 2], ["cache", "api", 5, 2], ["cache", "ads", 90, 1], ["cache", "recs", 90, 1]], True, ["edge"]),
        # Two fixes tie on days and on p95: the lower number wins.
        case("#{{s1}}50", twins, [[35, "#{{s1}}05", "#{{s1}}05", 40]], [["cache", "ads", 5, 1], ["cache", "render", 10, 2], ["cache", "api", 5, 2]], True, ["edge"]),
        large(rng),
    ]
