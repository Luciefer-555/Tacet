import json
import sys


def remove_stopwords(tokens, stopwords, keep):
    """Return (remaining_tokens, removed_count)."""
    raise NotImplementedError("remove_stopwords")


def main():
    data = json.loads(sys.stdin.read())
    remaining, removed = remove_stopwords(data["tokens"], data["stopwords"], data["keep"])
    print(json.dumps(remaining))
    print(removed)


main()
