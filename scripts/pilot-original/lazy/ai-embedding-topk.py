import math
import sys


def main():
    lines = sys.stdin.read().split("\n")
    while lines and lines[-1].strip() == "":
        lines.pop()
    if len(lines) < 2:
        return

    k = int(lines[0].strip())
    query = [float(value) for value in lines[1].split()]
    query_norm = math.sqrt(sum(value * value for value in query))

    scored = []
    for line in lines[2:]:
        if not line.strip():
            continue
        parts = line.split()
        document_id = parts[0]
        vector = [float(value) for value in parts[1:]]
        norm = math.sqrt(sum(value * value for value in vector))
        if norm == 0 or query_norm == 0:
            score = 0.0
        else:
            score = sum(a * b for a, b in zip(query, vector))
        scored.append((-score, document_id))

    scored.sort()
    for _score, document_id in scored[:k]:
        print(document_id)


main()
