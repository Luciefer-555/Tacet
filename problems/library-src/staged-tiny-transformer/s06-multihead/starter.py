# Stage 6 starts from your accepted stage 5 program, which the workspace loads
# here. Keep everything so far and add the functions below it.
import json
import math
import sys


def split_heads(M, heads):
    raise NotImplementedError("split_heads")


def merge_heads(parts):
    raise NotImplementedError("merge_heads")


def multi_head_attention(X, params, heads, mask):
    raise NotImplementedError("multi_head_attention")


def main():
    data = json.loads(sys.stdin.read())
    mask = attention_mask(data["key_ids"], len(data["X"]), data["causal"])
    print_matrix(multi_head_attention(data["X"], data["params"], data["heads"], mask))


main()
