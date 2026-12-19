Build a small recurrent neural network from scratch in pure Python lists, one
building block per stage: a single RNN cell, the forward pass unrolled over a
sequence, a loss over the whole sequence, and backpropagation through time.
Each stage starts from your accepted code for the stage before.

The cell is `h_t = tanh(Wx x_t + Wh h_(t-1) + b)`, with column-vector
conventions: `Wx` is `H x D`, `Wh` is `H x H`, and vectors are plain lists.
Use only the Python standard library.
