import sys


def main():
    lines = sys.stdin.read().split("\n")
    while lines and lines[-1] == "":
        lines.pop()
    if not lines:
        return

    budget = int(lines[0].strip())
    messages = []
    for line in lines[1:]:
        role, _, text = line.partition(":")
        messages.append((line, role, len(text.split())))

    kept = [False] * len(messages)
    remaining = budget
    oldest = 0
    if messages and messages[0][1] == "system":
        kept[0] = True
        remaining -= messages[0][2]
        oldest = 1

    for index in range(len(messages) - 1, oldest - 1, -1):
        cost = messages[index][2]
        if cost > remaining:
            continue
        kept[index] = True
        remaining -= cost

    for index, (line, _role, _cost) in enumerate(messages):
        if kept[index]:
            print(line)


main()
