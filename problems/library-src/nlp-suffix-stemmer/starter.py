import json
import sys

VOWELS = "aeiou"


def stem(word):
    raise NotImplementedError("stem")


def main():
    data = json.loads(sys.stdin.read())
    print(json.dumps([stem(word) for word in data["words"]]))


main()
