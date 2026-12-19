The sigmoid `s(x) = 1 / (1 + e^(-x))` squashes a logit into a probability. Its
logarithm, `log s(x)`, is what a binary cross-entropy loss actually needs. Both
must work for logits far outside the usual range: a badly scaled model can
produce `x = -1000`, and `e^1000` does not fit in a float.

Input: one JSON object on stdin, `{"x": [...]}`, with at least one logit. Logits
lie between -2000 and 2000.

Output: two lines. The first holds `s(x)` for every logit, the second holds the
natural logarithm `log s(x)`. Values are separated by single spaces and printed
with the `fmt` helper in the starter code. Your program must not raise for any
logit in range, and `log s(x)` must stay accurate when `s(x)` is too small to
store (for `x = -1000` it is `-1000.000000`).

Hint for the maths, not the code: `log s(x) = -log(1 + e^(-x))`, and
`log(1 + e^z) = max(z, 0) + log(1 + e^(-|z|))`.

@@EXAMPLE@@

At most 5,000 logits. Use only the Python standard library (`math` is fine).
