def tokenize(text):
    # Splits, but leaves quotes and possessives on the words.
    return normalise(text).split()
