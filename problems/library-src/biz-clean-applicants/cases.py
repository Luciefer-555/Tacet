import random

FIRST = ["Asha", "Vikram", "Neha", "Rohan", "Meera", "Arjun", "Kiran", "Lakshmi", "Suresh", "Priya"]
LAST = ["Rao", "Iyer", "Nair", "Gupta", "Shetty", "Das", "Kulkarni", "Bhat"]
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def case(rows, hidden, tags=(), goal=85):
    return {"input": {"goal": goal, "rows": rows}, "hidden": hidden, "tags": list(tags)}


def messy_rows(rng, people, count):
    """Each person has two emails and two phones, and a row shows a random mix in a random style."""
    rows = []
    for _ in range(count):
        who = rng.randrange(people)
        first, last = FIRST[who % len(FIRST)], LAST[who % len(LAST)]
        name = rng.choice(["%s %s", " %s  %s", "%s %s "]) % (first, last)
        name = rng.choice([name, name.upper(), name.lower(), "N/A"])
        email = "%s.%s%d@%s" % (first, last, who, rng.choice(["mail.com", "work.in"]))
        email = rng.choice([email, email.upper(), " " + email.lower(), "none", "", "%s.%s@mail" % (first, last)])
        phone = "%s{{%s}}%02d%03d" % (rng.choice(["984", "701"]), rng.choice(["d1", "d2"]) if who % 2 else "d1", who % 100, 7 * who % 1000)
        phone = rng.choice([phone, "+91 " + phone, "0" + phone, "91-" + phone, "-", "12345"])
        day, month = rng.choice(["{{day}}", str(rng.randint(1, 31))]), rng.randint(1, 12)
        applied = rng.choice(["2026-%02d-%s" % (month, day), "%s/%d/2026" % (day, month), "%s %s 2026" % (day, MONTHS[month - 1]), "null", "soon"])
        lakh = rng.choice(["{{pay}}", str(rng.randint(3, 30))])
        pay = rng.choice(["%s.%d LPA" % (lakh, rng.randint(0, 99)), "Rs. %s,50,000" % lakh, "%s00000" % lakh, "NA", "negotiable"])
        rows.append([name, email, phone, applied, pay])
    return rows


def cases():
    rng = random.Random(2424)
    return [
        case([
            ["{{first}}  {{last}}", "A.One@Mail.com", "+91 98{{d1}}0 12345", "07/03/2026", "6.5 LPA"],
            ["{{first}} {{last}}", "n/a", "098{{d1}}0-12345", "2026-04-{{day}}", "Rs. {{pay}},00,000"],
            ["vikram", "vikram@mail", "12345", "-", "5,00,000"],
            ["NEHA iyer", "neha@mail.com", "null", "9 Apr 2026", ""],
        ], False),
        case([
            ["ROHAN DAS", "rohan@mail.com", "70{{d2}}012345", "{{day}} Jan 2026", "{{pay}} LPA"],
            ["rohan das", " ROHAN@mail.com", "", "2026-02-{{day}}", "none"],
        ], False),
        # Row 1 and row 3 share nothing; row 2 links them.
        case([
            ["{{first}} {{last}}", "first@mail.com", "98{{d1}}000001", "2026-01-05", "4 LPA"],
            ["{{first}} {{last}}", "second@mail.com", "98{{d1}}000001", "2026-01-{{day}}", "-"],
            ["{{first}} {{last}}", "second@mail.com", "70{{d2}}000002", "2025-12-31", "5.25 lpa"],
        ], True, ["edge"]),
        case([], True, ["edge"], goal=0),
        # Everyone is rejected.
        case([["{{first}}", "none", "55{{d1}}000000", "{{day}}/02/2026", "1"], ["{{last}}", "a@b", "NULL", "-", "-"]], True, ["edge"], goal=50),
        # Calendar and format limits: 2026 has no 29 February, 2028 has, and months stop at 12.
        case([
            ["a", "a@x.in", "-", "29/02/2026", "10.05 LPA"], ["b", "b@x.in", "-", "29 FEB 2028", "10.5 LPA"],
            ["c", "c@x.in", "-", "2026-13-{{day}}", "10.555 LPA"], ["d", "d@x.in", "-", "{{day}}/4/2026", "rs 0{{pay}},000"],
            ["e", "e@.in", "91{{d1}}000000", "31 Apr 2026", "-5"], ["f", "f@x@y.in", "9191{{d2}}000000", "1 Sept 2026", ""],
        ], True, ["edge"], goal=60),
        # Equal dates: the later row wins; undated rows are the oldest wherever they stand.
        case([
            ["old name", "same@mail.com", "98{{d1}}000009", "2026-05-{{day}}", "{{pay}}00000"],
            ["new name", "same@mail.com", "98{{d1}}000008", "{{day}} May 2026", ""],
            ["undated name", "same@mail.com", "98{{d1}}000007", "", "9 LPA"],
        ], True, ["edge"], goal=100),
        case(messy_rows(rng, 9, 40), True, goal=80),
        case(messy_rows(rng, 70, 330), True, ["large"], goal=90),
    ]
