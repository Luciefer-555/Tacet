# Stage 5 starts from your accepted stage 4 program, which the workspace loads
# here. Keep everything so far and add the functions below it.
import json
import math
import sys


def padding_mask(ids):
    raise NotImplementedError("padding_mask")


def attention_mask(key_ids, n_queries, causal):
    raise NotImplementedError("attention_mask")


def masked_softmax(row, keep):
    raise NotImplementedError("masked_softmax")


def masked_attention(Q, K, V, mask):
    raise NotImplementedError("masked_attention")


def main():
    data = json.loads(sys.stdin.read())
    mask = attention_mask(data["key_ids"], len(data["Q"]), data["causal"])
    output, weights = masked_attention(data["Q"], data["K"], data["V"], mask)
    print("mask")
    for row in mask:
        print(" ".join("1" if keep else "0" for keep in row))
    print("weights")
    print_matrix(weights)
    print("output")
    print_matrix(output)


main()
