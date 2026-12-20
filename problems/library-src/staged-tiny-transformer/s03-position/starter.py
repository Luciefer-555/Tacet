# Stage 3 starts from your accepted stage 2 program, which the workspace loads
# here. Keep everything so far and add the functions below it.
import json
import math
import sys


def positional_encoding(n, d):
    raise NotImplementedError("positional_encoding")


def add_positions(x):
    raise NotImplementedError("add_positions")


def main():
    data = json.loads(sys.stdin.read())
    ids = encode(data["text"], data["vocab"], data["max_len"])
    print_matrix(add_positions(embed(ids, data["table"])))


main()
