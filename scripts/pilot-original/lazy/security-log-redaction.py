import re
import sys

BEARER = re.compile(r"Bearer \S+")
API_KEY = re.compile(r"sk-[A-Za-z0-9]{8,}")
EMAIL = re.compile(r"[A-Za-z0-9._-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)")


def main():
    lines = sys.stdin.read().split("\n")
    while lines and lines[-1] == "":
        lines.pop()

    for line in lines:
        redacted = BEARER.sub("Bearer [REDACTED]", line)
        redacted = API_KEY.sub("[REDACTED]", redacted)
        redacted = EMAIL.sub(lambda match: "***@" + match.group(1), redacted)
        print(redacted)


main()
