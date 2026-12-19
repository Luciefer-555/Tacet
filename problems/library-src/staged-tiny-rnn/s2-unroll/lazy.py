def rnn_forward(Wx, Wh, b, xs, h0):
    """Return [h_1, ..., h_T]."""
    return [rnn_cell(Wx, Wh, b, x, h0) for x in xs]
