import json
import sys


def remove_stopwords(tokens, stopwords, keep):
    """Return (remaining_tokens, removed_count)."""
    drop = set(stopwords) - set(keep)
    remaining = [token for token in tokens if token not in drop]
    return remaining, len(tokens) - len(remaining)


def main():
    data = json.loads(sys.stdin.read())
    remaining, removed = remove_stopwords(data["tokens"], data["stopwords"], data["keep"])
    print(json.dumps(remaining))
    print(removed)


main()
