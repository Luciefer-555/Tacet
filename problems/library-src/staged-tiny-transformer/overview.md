Build the encoder of a transformer from scratch in pure Python lists, one
building block per stage, in the order the model uses them: tokenization,
embeddings, positional encoding, scaled dot-product attention, masking,
multi-head attention, the feed-forward block, residual connections with layer
norm, one whole encoder block, and finally the forward pass of a tiny
text classifier. Each stage starts from your accepted code for the stage
before, and later stages call the functions you already wrote.

Matrices are lists of rows. The model follows "Attention Is All You Need"
(post-norm encoder, sinusoidal positions, ReLU feed-forward). Use only the
Python standard library.
