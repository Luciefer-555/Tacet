def bag_of_words(terms, vocabulary):
    index = {term: i for i, term in enumerate(vocabulary)}
    counts = [0] * len(vocabulary)
    for term in terms:
        if term in index:
            counts[index[term]] += 1
    return counts
