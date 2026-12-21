import heapq
import json
import sys
from collections import deque


def replay(data, policy):
    """Replay every job under one policy; return (jobs delivered, seconds at which calls were made)."""
    base, cap, attempts = policy
    limit, window = data["limit"], data["window"]
    affordable = data["budget"] // data["price"]
    # (second at which the job wants a call, job index)
    wants = [(arrival, index) for index, (arrival, _) in enumerate(data["jobs"])]
    heapq.heapify(wants)
    tries = [0] * len(wants)
    calls, recent, delivered = [], deque(), 0
    while wants:
        t, index = heapq.heappop(wants)
        arrival, patience = data["jobs"][index]
        if t > arrival + patience or len(calls) == affordable:
            continue
        while recent and recent[0] // window < t // window:
            recent.popleft()
        if len(recent) >= limit:
            heapq.heappush(wants, ((t // window + 1) * window, index))
            continue
        calls.append(t)
        recent.append(t)
        tries[index] += 1
        if not any(start <= t < end for start, end in data["outages"]):
            delivered += 1
        elif tries[index] < attempts:
            heapq.heappush(wants, (t + min(cap, base * 2 ** (tries[index] - 1)), index))
    return delivered, calls


def solve(data):
    """Return the output lines."""
    lines, best = [], None
    for number, policy in enumerate(data["policies"], start=1):
        delivered, calls = replay(data, policy)
        lines.append("policy %d delivered %d calls %d" % (number, delivered, len(calls)))
        if delivered * 100 >= data["goal"] * len(data["jobs"]) and (best is None or len(calls) < best[0]):
            best = (len(calls), number)
    lines.append("choose none" if best is None else "choose %d cost %d" % (best[1], best[0] * data["price"]))
    return lines


def main():
    print("\n".join(solve(json.loads(sys.stdin.read()))))


main()
