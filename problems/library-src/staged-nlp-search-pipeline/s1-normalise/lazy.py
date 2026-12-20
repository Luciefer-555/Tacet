CURLY_APOSTROPHES = "\u2018\u2019"


def normalise(text):
    # Never folds accents, so "café" and "cafe" stay different words.
    kept = []
    for char in text.lower():
        if char in CURLY_APOSTROPHES:
            char = "'"
        kept.append(char if char.isalnum() or char == "'" else " ")
    return " ".join("".join(kept).split())
