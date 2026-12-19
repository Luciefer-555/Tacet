import json
import sys


def build_vocabulary(train, min_df):
    document_frequency = {}
    for document in train:
        for word in set(document):
            document_frequency[word] = document_frequency.get(word, 0) + 1
    return sorted(word for word, df in document_frequency.items() if df >= min_df)


def vectorize(document, vocabulary):
    counts = {}
    for word in document:
        counts[word] = counts.get(word, 0) + 1
    return [counts.get(word, 0) for word in vocabulary]


def main():
    data = json.loads(sys.stdin.read())
    vocabulary = build_vocabulary(data["train"], data["min_df"])
    print(json.dumps(vocabulary))
    for document in data["test"]:
        print(" ".join(str(count) for count in vectorize(document, vocabulary)))


main()
