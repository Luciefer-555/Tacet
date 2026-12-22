import re
import sys


def reason_for(row):
    if len(row) != 3:
        return "fields"
    identifier, email, amount = row
    if not identifier.isdigit() or int(identifier) <= 0:
        return "id"
    if email.count("@") != 1:
        return "email"
    if not re.match(r"[0-9]+\.[0-9]{2}", amount):
        return "amount"
    return None


def main():
    lines = sys.stdin.read().split("\n")
    while lines and lines[-1].strip() == "":
        lines.pop()

    passed = 0
    for number, line in enumerate(lines[1:], start=1):
        reason = reason_for(line.split(","))
        if reason is None:
            passed += 1
        else:
            print(f"row {number}: {reason}")
    print(f"ok {passed}")


main()
