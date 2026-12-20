CURLY_APOSTROPHES = "\u2018\u2019"


def normalise(text):
    kept = []
    for char in unicodedata.normalize("NFKD", text.lower()):
        if unicodedata.combining(char):
            continue
        if char in CURLY_APOSTROPHES:
            char = "'"
        kept.append(char if char.isalnum() or char == "'" else " ")
    return " ".join("".join(kept).split())
