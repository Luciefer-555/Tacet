import json
import re
import sys


def tokenize(text):
    return re.findall(r"\w+|[^\w\s]", text)


def main():
    data = json.loads(sys.stdin.read())
    print(json.dumps(tokenize(data["text"])))


main()
