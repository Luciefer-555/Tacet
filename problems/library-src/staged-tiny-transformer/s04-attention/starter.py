# Stage 4 starts from your accepted stage 3 program, which the workspace loads
# here. Keep everything so far and add the functions below it.
import json
import math
import sys


def transpose(m):
    raise NotImplementedError("transpose")


def matmul(a, b):
    raise NotImplementedError("matmul")


def softmax(row):
    raise NotImplementedError("softmax")


def attention_scores(Q, K):
    raise NotImplementedError("attention_scores")


def attention(Q, K, V):
    raise NotImplementedError("attention")


def main():
    data = json.loads(sys.stdin.read())
    output, weights = attention(data["Q"], data["K"], data["V"])
    print("weights")
    print_matrix(weights)
    print("output")
    print_matrix(output)


main()
