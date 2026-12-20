# Stage 2 starts from your accepted stage 1 program, which the workspace loads
# here. Keep everything so far and add tokenize() below it.
import json
import math
import sys
import unicodedata


def tokenize(text):
    raise NotImplementedError("tokenize")


def main():
    data = json.loads(sys.stdin.read())
    for text in data["texts"]:
        print(json.dumps(tokenize(text)))


main()
