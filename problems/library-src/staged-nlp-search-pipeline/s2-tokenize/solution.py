def tokenize(text):
    tokens = []
    for piece in normalise(text).split(" "):
        piece = piece.strip("'")
        if piece.endswith("'s"):
            piece = piece[:-2]
        if piece:
            tokens.append(piece)
    return tokens
