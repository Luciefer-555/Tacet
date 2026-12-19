def rnn_forward(Wx, Wh, b, xs, h0):
    """Return [h_1, ..., h_T]."""
    states = []
    h = h0
    for x in xs:
        h = rnn_cell(Wx, Wh, b, x, h)
        states.append(h)
    return states
