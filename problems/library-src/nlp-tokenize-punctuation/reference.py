import json
import sys


def joins_word(text, j):
    """Whether text[j] continues the word that ends at text[j - 1]."""
    char = text[j]
    if char.isalnum():
        return True
    if j + 1 >= len(text):
        return False
    before, after = text[j - 1], text[j + 1]
    if char == "'":
        return before.isalpha() and after.isalpha()
    if char in ".,":
        return before.isdigit() and after.isdigit()
    return False


def tokenize(text):
    tokens = []
    i = 0
    while i < len(text):
        char = text[i]
        if char.isspace():
            i += 1
        elif char.isalnum():
            j = i + 1
            while j < len(text) and joins_word(text, j):
                j += 1
            tokens.append(text[i:j])
            i = j
        else:
            tokens.append(char)
            i += 1
    return tokens


def main():
    data = json.loads(sys.stdin.read())
    print(json.dumps(tokenize(data["text"])))


main()
