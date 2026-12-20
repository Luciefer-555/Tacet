PAD_ID = 0
UNK_ID = 1
WORD_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"


def tokenize(text):
    tokens, word = [], ""
    for char in text:
        if char in WORD_CHARS:
            word += char
            continue
        if word:
            tokens.append(word)
            word = ""
        if not char.isspace():
            tokens.append(char)
    if word:
        tokens.append(word)
    return tokens


def encode(text, vocab, max_len):
    index = {token: i for i, token in enumerate(vocab)}
    ids = [index.get(token, UNK_ID) for token in tokenize(text)][:max_len]
    return ids + [PAD_ID] * (max_len - len(ids))
