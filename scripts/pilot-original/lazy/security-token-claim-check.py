import sys

ALLOWED_ALGORITHMS = ("RS256", "ES256")
EXPECTED_AUDIENCE = "tacet"


def main():
    lines = sys.stdin.read().split("\n")
    while lines and lines[-1].strip() == "":
        lines.pop()
    if not lines:
        return

    now = int(lines[0].strip())
    for line in lines[1:]:
        if not line.strip():
            continue
        token_id, algorithm, expiry, audience = line.split("|")
        if algorithm not in ALLOWED_ALGORITHMS:
            print(f"{token_id} REJECT alg")
        elif int(expiry) < now:
            print(f"{token_id} REJECT expired")
        elif audience != EXPECTED_AUDIENCE:
            print(f"{token_id} REJECT aud")
        else:
            print(f"{token_id} ACCEPT")


main()
