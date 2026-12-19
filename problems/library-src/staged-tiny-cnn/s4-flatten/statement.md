Flatten a stack of feature maps into one vector, ready for a dense layer, and
map vector positions back to where they came from.

Input: `{"maps": [[[...]]], "queries": [...]}`. `maps` is `C x H x W`: `C >= 1`
channels, each an `H x W` matrix. Each query is an index into the flat vector,
from `0` to `C * H * W - 1`; there may be none.

Flatten in channel-major order (the order PyTorch uses): every value of channel
`0` row by row, then channel `1`, and so on. Then, for each query index `q`,
give the channel, row and column of the value at position `q`.

Write `flatten(maps)` and `locate(q, channels, height, width)`.

Output: the flat vector on one line, values printed with `fmt`, then one line
`c h w` per query.

@@EXAMPLE@@

At most 8 channels of 16 x 16.
