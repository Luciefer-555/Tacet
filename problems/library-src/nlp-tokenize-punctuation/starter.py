import json
import sys


def tokenize(text):
    raise NotImplementedError("tokenize")


def main():
    data = json.loads(sys.stdin.read())
    print(json.dumps(tokenize(data["text"])))


main()
