import json
import sys


def build_order(waits_for):
    """The stages in an order where each comes after everything it waits for."""
    order, placed = [], set()

    def place(name):
        if name in placed:
            return
        placed.add(name)
        for other in waits_for[name]:
            place(other)
        order.append(name)

    for name in waits_for:
        place(name)
    return order


def finish_times(order, waits_for, took):
    """When each stage of one checkout finishes."""
    finish = {}
    for name in order:
        finish[name] = took[name] + max([finish[other] for other in waits_for[name]], default=0)
    return finish


def p95(latencies):
    return sorted(latencies)[(95 * len(latencies) + 99) // 100 - 1]


def critical_path(waits_for, finish):
    """Walk back from the last stage to finish, always to the wait that ended last."""
    path, candidates = [], list(finish)
    while candidates:
        name = min(candidates, key=lambda stage: (-finish[stage], stage))
        path.append(name)
        candidates = waits_for[name]
    return path[::-1]


def p95_with(chosen, waits_for, traces):
    """The p95 after applying the chosen fixes."""
    waits = dict(waits_for)
    caps = {}
    for kind, stage, value, _ in chosen:
        if kind == "cache":
            caps[stage] = min(value, caps.get(stage, value))
        else:
            waits[stage] = [other for other in waits[stage] if other != value]
    order = build_order(waits)
    latencies = []
    for took in traces:
        if caps:
            took = {name: min(ms, caps.get(name, ms)) for name, ms in took.items()}
        latencies.append(max(finish_times(order, waits, took).values()))
    return p95(latencies)


def choose_fixes(fixes, target, waits_for, traces):
    """Keep taking the fix with the best gain per day until the target is met."""
    numbers = []
    current = p95_with([], waits_for, traces)
    while current > target:
        best = None
        for number in range(1, len(fixes) + 1):
            if number in numbers:
                continue
            after = p95_with([fixes[n - 1] for n in numbers + [number]], waits_for, traces)
            gain = (current - after) / fixes[number - 1][3]
            if gain > 0 and (best is None or gain > best[0]):
                best = (gain, number, after)
        if best is None:
            return None
        numbers.append(best[1])
        current = best[2]
    return sorted(numbers)


def solve(data):
    """Return the five output lines."""
    names = [name for name, _ in data["stages"]]
    waits_for = {name: list(others) for name, others in data["stages"]}
    traces = [dict(zip(names, row)) for row in data["traces"]]
    fixes = data["fixes"]

    order = build_order(waits_for)
    finishes = [finish_times(order, waits_for, took) for took in traces]
    latencies = [max(finish.values()) for finish in finishes]
    before = p95(latencies)
    path = critical_path(waits_for, finishes[latencies.index(before)])

    numbers = choose_fixes(fixes, data["target"], waits_for, traces)
    applied = list(range(1, len(fixes) + 1)) if numbers is None else numbers
    chosen = [fixes[number - 1] for number in applied]
    label = "impossible" if numbers is None else " ".join(map(str, numbers)) or "none"
    return [
        "before %d" % before,
        "path " + " > ".join(path),
        "fixes " + label,
        "days %d" % sum(fix[3] for fix in chosen),
        "after %d" % p95_with(chosen, waits_for, traces),
    ]


def main():
    print("\n".join(solve(json.loads(sys.stdin.read()))))


main()
