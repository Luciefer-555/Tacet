import json
import sys


def remove_stopwords(tokens, stopwords, keep):
    """Return (remaining_tokens, removed_count)."""
    drop = {word.lower() for word in stopwords} - {word.lower() for word in keep}
    remaining = [token for token in tokens if token.lower() not in drop]
    return remaining, len(tokens) - len(remaining)


def main():
    data = json.loads(sys.stdin.read())
    remaining, removed = remove_stopwords(data["tokens"], data["stopwords"], data["keep"])
    print(json.dumps(remaining))
    print(removed)


main()
