import sys


def main():
    base, cap, deadline, max_attempts = (int(value) for value in sys.stdin.read().split())

    moment = 0
    wait = base
    for _attempt in range(max_attempts):
        if moment > deadline:
            return
        print(moment)
        moment += wait
        wait = min(wait * 2, cap)


main()
