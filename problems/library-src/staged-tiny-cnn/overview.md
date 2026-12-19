Build a small convolutional network from scratch in pure Python lists, one
building block per stage: a valid 2D convolution, padding and stride, pooling,
flattening, and finally the whole forward pass of a one-layer CNN classifier.
Each stage starts from your accepted code for the stage before.

Images and feature maps are lists of rows; a stack of channels is a list of
such matrices. As in every deep-learning library, "convolution" here slides the
kernel without flipping it. Use only the Python standard library.
