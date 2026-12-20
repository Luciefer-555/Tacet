# Stage 3 starts from your accepted stage 2 program, which the workspace loads
# here. Keep everything so far and add stem() below it.
import json
import math
import sys
import unicodedata


def stem(word):
    raise NotImplementedError("stem")


def main():
    data = json.loads(sys.stdin.read())
    for text in data["texts"]:
        print(json.dumps([stem(token) for token in tokenize(text)]))


main()
