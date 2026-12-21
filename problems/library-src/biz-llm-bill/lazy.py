import json
import sys


def dollars(units):
    """Print an amount held in millionths of a cent as dollars, exactly."""
    return "$%d.%08d" % divmod(units, 10 ** 8)


def request_cost(price, prompt, cached, output, retries):
    """Cost in millionths of a cent: every attempt pays for the prompt, one pays for the output."""
    fresh_price, cached_price, output_price = price
    return (1 + retries) * ((prompt - cached) * fresh_price + cached * cached_price) + output * output_price


def sent_to_model(log, ttl):
    """The requests the answer cache cannot serve."""
    last_sent, sent = {}, []
    for row in log:
        t, key = row[0], row[1]
        if key in last_sent and t - last_sent[key] <= ttl:
            continue
        last_sent[key] = t
        sent.append(row)
    return sent


def options(row, prices):
    """Every (points, cost) choice for one request, cheapest in points first."""
    _, _, model, prompt, cached, output, retries, trim, route_loss, trim_loss = row
    found = [(0, request_cost(prices[model], prompt, cached, output, retries)),
             (trim_loss, request_cost(prices[model], prompt - trim, cached, output, retries))]
    if model == "large":
        found.append((route_loss, request_cost(prices["small"], prompt, cached, output, retries)))
        found.append((route_loss + trim_loss, request_cost(prices["small"], prompt - trim, cached, output, retries)))
    return found


def choose_plan(choices, budget, limit):
    """Take the best saving per quality point until the target is met."""
    bill = sum(found[0][1] for found in choices)
    ranked = []
    for index, found in enumerate(choices):
        for points, cost in found[1:]:
            saving = found[0][1] - cost
            if saving > 0:
                ranked.append((-saving / points, points, index, saving))
    spent, done = 0, set()
    for _, points, index, saving in sorted(ranked):
        if bill * 100 <= limit:
            break
        if index in done or spent + points > budget:
            continue
        done.add(index)
        spent += points
        bill -= saving
    return spent, bill


def solve(data):
    """Return the five output lines."""
    prices, log = data["prices"], data["log"]
    today = sum(request_cost(prices[row[2]], row[3], row[4], row[5], row[6]) for row in log)
    sent = sent_to_model(log, data["ttl"])
    after_cache = sum(request_cost(prices[row[2]], row[3], row[4], row[5], row[6]) for row in sent)
    limit = today * (100 - data["cut"])
    points, bill = choose_plan([options(row, prices) for row in sent], data["budget"], limit)
    return [
        "today " + dollars(today),
        "cache " + dollars(after_cache),
        "plan " + dollars(bill),
        "points %d" % points,
        "target " + ("met" if bill * 100 <= limit else "missed"),
    ]


def main():
    print("\n".join(solve(json.loads(sys.stdin.read()))))


main()
