"""Hidden hardening cases for the original pilot problems.

Only inputs live here. build.py runs each problem's reference to get the
expected output. Random inputs are seeded, so the files rebuild byte for byte.
"""

import random


def edge(text):
    return {"input": text, "hidden": True, "tags": ["edge"]}


def hidden(text):
    return {"input": text, "hidden": True}


def large(text):
    return {"input": text, "hidden": True, "tags": ["large"]}


def lines(*parts):
    return "".join(part + "\n" for part in parts)


WORDS = "index vector prompt token cache recall chunk model query answer".split()


def context_trim():
    rng = random.Random(901)
    transcript = ["400", "system:answer from the retrieved passages only"]
    for _ in range(180):
        role = rng.choice(["user", "assistant"])
        transcript.append(role + ":" + " ".join(rng.choice(WORDS) for _ in range(rng.randint(1, 12))))
    return [
        edge(lines("5")),
        edge(lines("3", "user:one two three")),
        edge(lines("4", "user:same words", "user:same words", "user:same words", "user:same words", "user:same words")),
        edge(lines("3", "System:keep me not", "user:ratio 3:1 now")),
        edge(lines("1000000000", "system:be brief", "user:hello there", "assistant:hello")),
        hidden(lines("4", "user:small", "user:very long message of many words right here", "user:last one")),
        hidden(lines("3", "user:a b", "system:c d e f", "user:g h")),
        large(lines(*transcript)),
    ]


def embedding_topk():
    rng = random.Random(902)
    dimensions = 8
    vectors = [[rng.randint(-9, 9) for _ in range(dimensions)] for _ in range(200)]
    vectors += [list(vectors[index]) for index in range(0, 40)]
    rng.shuffle(vectors)
    query = [rng.randint(1, 9) for _ in range(dimensions)]
    corpus = ["25", " ".join(map(str, query))]
    corpus += ["d%d %s" % (number, " ".join(map(str, vector))) for number, vector in enumerate(vectors)]
    return [
        edge(lines("3", "1 0")),
        edge(lines("0", "1 0", "a 1 0")),
        edge(lines("3", "1 2", "b 2 4", "B 2 4", "a10 2 4", "a2 2 4")),
        edge(lines("2", "0 0", "b 1 1", "a 5 5")),
        edge(lines("2", "1000000 -1000000", "far -1000000 1000000", "axis 7 0", "up 0 999999999")),
        hidden(lines("1", "1 0", "long 100 100", "aligned 1 0")),
        hidden(lines("10", "1 1", "x 1 0", "y 0 1", "z -1 -1")),
        large(lines(*corpus)),
    ]


def feed_report():
    rng = random.Random(903)
    rows = ["id,email,amount"]
    for number in range(1, 301):
        rows.append(rng.choice([
            "%d,user%d@shop.example,%d.%02d" % (number, number, rng.randint(0, 9999), rng.randint(0, 99)),
            "%d,user%d@shop.example,%d.%02d" % (number, number, rng.randint(0, 9999), rng.randint(0, 99)),
            "%d,user%d@shop.example" % (number, number),
            "-%d,user%d@shop.example,1.00" % (number, number),
            "%d,user%d.shop.example,1.00" % (number, number),
            "%d,@shop.example,1.00" % number,
            "%d,user%d@shop.example,%d.%d" % (number, number, rng.randint(0, 99), rng.randint(0, 9)),
            "%d,user%d@shop.example,%d.%03d" % (number, number, rng.randint(0, 99), rng.randint(0, 999)),
        ]))
    return [
        edge(lines("id,email,amount", "5,a@b.com,1.00")),
        edge(lines("id,email,amount", "5,a@b.com,1.00", "5,a@b.com,1.00")),
        edge(lines("id,email,amount", "123456789012345678901234567890,a@b.com,999999999999999999.99",
                   "007,a@b.com,0.00", "00,a@b.com,1.00")),
        hidden(lines("id,email,amount", "1,a@b.com,1.000", "2,a@b.com,12.00x", "3,a@b.com,.50",
                     "4,a@b.com,5.", "5,a@b.com,1,234.00")),
        hidden(lines("id,email,amount", "1,a@b.com,1.00", "", "2,a@b.com,2.00")),
        hidden(lines("id,email,amount", "1,@,1.00", "2,,1.00", "x,bad,bad", ",,")),
        large(lines(*rows)),
    ]


def backoff():
    return [
        edge(lines("1 8 20 0")),
        edge(lines("2 100 14 10")),
        edge(lines("7 7 0 5")),
        edge(lines("1000000000000 4000000000000 10000000000000 20")),
        hidden(lines("30 4 12 10")),
        hidden(lines("3 60 3600 1000000000")),
        large(lines("1 1 100000 1500")),
    ]


def redaction():
    rng = random.Random(905)
    templates = [
        "GET /orders/{n} status=200 took={n}ms",
        "Authorization: Bearer tok{n}.payload.sig",
        "rotated sk-key{n:08d} by admin{n}@corp.example.in",
        "mail bounced for first.last+{n}@mail.example.com, retrying",
        "disk at {n}% on worker-{n}",
        "",
    ]
    log = [rng.choice(templates).format(n=rng.randint(1, 99)) for _ in range(220)]
    log.append("end of log")
    return [
        edge(""),
        edge(lines("a@b.co", "a@b.co", "a@b.co")),
        edge(lines("a sk-abcdefg b", "a sk-abcdefgh b", "sk-ABCDEFGH12-tail")),
        hidden(lines("bearer abc", "root@localhost", "to a@b.co,c@d.io")),
        hidden(lines("a", "", "Bearer x")),
        hidden(lines("x.y_z+1@sub-domain.example.org said Bearer t@b.co ok")),
        large(lines(*log)),
    ]


def claim_check():
    rng = random.Random(906)
    records = ["1700000000"]
    for number in range(250):
        records.append("tk%d|%s|%d|%s" % (
            number,
            rng.choice(["RS256", "RS256", "ES256", "ES256", "HS256", "none", "rs256", "RS512"]),
            1700000000 + rng.choice([-86400, -1, 0, 1, 3600]),
            rng.choice(["tacet", "tacet", "tacet", "Tacet", "tacet-admin", ""]),
        ))
    return [
        edge(lines("1700000000")),
        edge(lines("100", "d|ES256|101|tacet", "d|ES256|101|tacet")),
        edge(lines("100", "big|RS256|99999999999999|tacet", "zero|RS256|0|tacet", "now|RS256|100|tacet")),
        hidden(lines("100", "p|none|1|x", "q|RS256|1|x")),
        hidden(lines("100", "e|RS256|101|", "f|RS256|101|tacet2")),
        large(lines(*records)),
    ]


def caret_range():
    rng = random.Random(907)
    candidates = ["%d.%d.%d" % (rng.choice([0, 1, 2, 3, 30]), rng.randint(0, 40), rng.randint(0, 40)) for _ in range(700)]
    return [
        edge(lines("^1.0.0")),
        edge(lines("^4.5.6", "4.5.6")),
        edge(lines("^1.2.3", "1.3.0", "1.3.0", "1.2.9", "1.3.0")),
        edge(lines("^0.0.0", "0.0.1", "0.0.0")),
        edge(lines("^18446744073709551615.0.0", "18446744073709551615.18446744073709551615.1", "18446744073709551614.9.9")),
        hidden(lines("^1.2.3", "1.9.0", "1.10.0", "10.0.0")),
        hidden(lines("^0.2.0", "0.10.0", "0.2.10", "0.2.9", "1.2.0")),
        large(lines("^1.20.0", *candidates)),
    ]


def rate_limit():
    rng = random.Random(908)
    moment, requests = 0, ["60 5"]
    for _ in range(800):
        moment += rng.choice([0, 0, 0, 1, 2, 7])
        requests.append("%d %s" % (moment, rng.choice(["ana", "bob", "chen", "devi", "eli"])))
    return [
        edge(lines("5 2")),
        edge(lines("5 1", "3 ana")),
        edge(lines("5 3", "4 ana", "4 ana", "4 ana", "4 ana", "4 ana")),
        edge(lines("1000000000 1000000000", "0 ana", "9000000000000000000 ana")),
        hidden(lines("10 1", "7 ana", "12 ana")),
        hidden(lines("10 2", "0 a", "0 a", "0 a", "0 b")),
        hidden(lines("10 1", "9 a", "10 a", "10 a")),
        large(lines(*requests)),
    ]


PROBLEMS = {
    "ai-context-window-trim": {
        "track": "ai",
        "cases": context_trim,
        "lazyBug": "Skips a message that does not fit and keeps an older, smaller one instead of stopping.",
    },
    "ai-embedding-topk": {
        "track": "ai",
        "cases": embedding_topk,
        "lazyBug": "Ranks by dot product and never divides by the vector lengths.",
    },
    "python-ingest-feed-report": {
        "track": "python",
        "cases": feed_report,
        "lazyBug": "Matches the amount at the start only, and checks for an @ without checking both sides.",
    },
    "python-retry-backoff-schedule": {
        "track": "python",
        "cases": backoff,
        "lazyBug": "Applies the cap when doubling but not to the first wait.",
    },
    "rust-caret-range-pick": {
        "track": "rust",
        "cases": caret_range,
        "lazyBug": "Only requires the same major version, ignoring the narrower ranges when the major is zero.",
    },
    "rust-fixed-window-rate-limit": {
        "track": "rust",
        "cases": rate_limit,
        "lazyBug": "Starts each user's window at their first request instead of at second 0.",
    },
    "security-log-redaction": {
        "track": "security",
        "cases": redaction,
        "lazyBug": "Leaves the plus sign out of the characters allowed before the @.",
    },
    "security-token-claim-check": {
        "track": "security",
        "cases": claim_check,
        "lazyBug": "Treats a token that expires exactly now as still valid.",
    },
}
