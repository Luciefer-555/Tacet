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
    """Strips the suffix unconditionally."""
    for suffix in ("ing", "ed", "ly"):
        if word.endswith(suffix):
            return word[: -len(suffix)], True
    return word, False


def stem(word):
    if len(word) <= 3:
        return word
    word = strip_plural(word)
    word, removed = strip_suffix(word)
    return word
