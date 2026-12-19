Build a two-layer classifier from scratch in pure Python lists, one building
block per stage: the forward pass, the cross-entropy loss, the backward pass,
one gradient-descent step, and a full training loop. Each stage starts from
your accepted code for the stage before, so you extend one program rather than
rewriting it.

The network is `h = relu(X W1 + b1)`, `p = softmax(h W2 + b2)`, for a batch `X`
with one example per row. Matrices are lists of rows. No NumPy: the point is to
see every multiplication. Use only the Python standard library.
