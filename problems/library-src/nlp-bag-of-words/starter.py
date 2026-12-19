import json
import sys


def build_vocabulary(train, min_df):
    raise NotImplementedError("build_vocabulary")


def vectorize(document, vocabulary):
    raise NotImplementedError("vectorize")


def main():
    data = json.loads(sys.stdin.read())
    vocabulary = build_vocabulary(data["train"], data["min_df"])
    print(json.dumps(vocabulary))
    for document in data["test"]:
        print(" ".join(str(count) for count in vectorize(document, vocabulary)))


main()
