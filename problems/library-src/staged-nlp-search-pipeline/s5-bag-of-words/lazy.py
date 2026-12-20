def bag_of_words(terms, vocabulary):
    # Records presence, not counts.
    present = set(terms)
    return [1 if term in present else 0 for term in vocabulary]
