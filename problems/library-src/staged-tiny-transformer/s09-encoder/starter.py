# Stage 9 starts from your accepted stage 8 program, which the workspace loads
# here. Keep everything so far and add encoder_block() below it.
import json
import math
import sys


def encoder_block(X, params, heads, mask):
    raise NotImplementedError("encoder_block")


def main():
    data = json.loads(sys.stdin.read())
    mask = attention_mask(data["key_ids"], len(data["X"]), False)
    print_matrix(encoder_block(data["X"], data["params"], data["heads"], mask))


main()
