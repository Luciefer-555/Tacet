import json
import sys

VOWELS = "aeiou"


def strip_plural(word):
    if word.endswith("sses"):
        return word[:-2]
    if word.endswith("ies"):
        return word[:-3] + "y"
    if word.endswith(("ss", "us", "is")):
        return word
    if word.endswith("s"):
        return word[:-1]
    return word


def strip_suffix(word):
    """Return (word, removed) after the -ing/-ed/-ly step."""
    for suffix in ("ing", "ed", "ly"):
        if word.endswith(suffix):
            return word[: -len(suffix)], True
    return word, False


def stem(word):
    word = word.lower()
    if len(word) <= 3:
        return word
    word = strip_plural(word)
    word, removed = strip_suffix(word)
    return word


def main():
    data = json.loads(sys.stdin.read())
    print(json.dumps([stem(word) for word in data["words"]]))


main()
