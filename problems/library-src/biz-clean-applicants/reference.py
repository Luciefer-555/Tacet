import json
import re
import sys
from datetime import date

EMPTY = {"", "-", "na", "n/a", "null", "none"}
MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]


def clean_name(text):
    return " ".join(word[0].upper() + word[1:].lower() for word in text.split())


def clean_email(text):
    email = text.lower()
    if email.count("@") != 1 or " " in email:
        return None
    local, domain = email.split("@")
    return email if local and "." in domain[1:-1] else None


def clean_phone(text):
    digits = re.sub(r"[^0-9]", "", text)
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    return digits if len(digits) == 10 and digits[0] in "6789" else None


def clean_date(text):
    match = re.fullmatch(r"([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})", text)
    if match:
        year, month, day = map(int, match.groups())
    else:
        match = re.fullmatch(r"([0-9]{1,2})/([0-9]{1,2})/([0-9]{4})", text)
        if match:
            day, month, year = map(int, match.groups())
        else:
            match = re.fullmatch(r"([0-9]{1,2}) +([a-z]{3}) +([0-9]{4})", text.lower())
            if not match or match.group(2) not in MONTHS:
                return None
            day, month, year = int(match.group(1)), MONTHS.index(match.group(2)) + 1, int(match.group(3))
    try:
        return date(year, month, day).isoformat()
    except ValueError:
        return None


def clean_pay(text):
    text = re.sub(r"[, ]", "", text.lower())
    match = re.fullmatch(r"([0-9]+)(?:\.([0-9]{1,2}))?lpa", text)
    if match:
        # Whole numbers only: 6.5 lakh is 650 hundredths of a lakh, 1000 rupees each.
        return str((int(match.group(1)) * 100 + int((match.group(2) or "").ljust(2, "0"))) * 1000)
    match = re.fullmatch(r"(?:rs\.?)?([0-9]+)", text)
    return str(int(match.group(1))) if match else None


CLEANERS = [clean_name, clean_email, clean_phone, clean_date, clean_pay]


def clean_row(row):
    """The five fields cleaned to the specification, None where empty or not valid."""
    fields = [text.strip() for text in row]
    return [None if text.lower() in EMPTY else clean(text) for clean, text in zip(CLEANERS, fields)]


def group_people(rows):
    """Group row indexes by person: rows linked by an email or a phone, directly or through others."""
    parent = list(range(len(rows)))

    def find(index):
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    owner = {}
    for index, row in enumerate(rows):
        for key in (("email", row[1]), ("phone", row[2])):
            if key[1] is None:
                continue
            if key in owner:
                # The smaller index stays the root, so a root is its person's first row.
                a, b = sorted((find(owner[key]), find(index)))
                parent[b] = a
            else:
                owner[key] = index
    groups = {}
    for index in range(len(rows)):
        groups.setdefault(find(index), []).append(index)
    return [groups[root] for root in sorted(groups)]


def merge(rows, group):
    """One person's fields, each from the latest row that has it."""
    newest_first = sorted(group, key=lambda index: (rows[index][3] or "", index), reverse=True)
    return [next((rows[index][field] for index in newest_first if rows[index][field] is not None), None) for field in range(5)]


def solve(data):
    """Return the output lines."""
    cleaned = [clean_row(row) for row in data["rows"]]
    kept = [row for row in cleaned if row[1] or row[2]]
    people = [merge(kept, group) for group in group_people(kept)]
    filled = sum(value is not None for person in people for value in person)
    complete = filled * 100 // (5 * len(people)) if people else 0
    return ["|".join(value or "-" for value in person) for person in people] + [
        "rows %d" % len(cleaned),
        "rejected %d" % (len(cleaned) - len(kept)),
        "people %d" % len(people),
        "complete %d%%" % complete,
        "goal " + ("met" if complete >= data["goal"] else "missed"),
    ]


def main():
    print("\n".join(solve(json.loads(sys.stdin.read()))))


main()
