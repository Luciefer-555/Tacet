# Stage 2 starts from your accepted stage 1 program, which the workspace loads
# here. Keep everything so far and add embed() below it.
import json
import math
import sys


def embed(ids, table):
    raise NotImplementedError("embed")


def main():
    data = json.loads(sys.stdin.read())
    ids = encode(data["text"], data["vocab"], data["max_len"])
    print_matrix(embed(ids, data["table"]))


main()
