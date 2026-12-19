Dropout zeroes a random fraction `p` of activations during training so a
network cannot rely on any one unit. Inverted dropout scales the survivors by
`1 / (1 - p)` so the expected activation is unchanged, which means evaluation
needs no rescaling at all. To make the randomness reproducible here, the mask
comes from a fixed generator.

Input: one JSON object on stdin:
`{"x": [...], "p": 0.5, "seed": 42, "training": true}`. `0 <= p <= 1`, `seed` is
a whole number from 0 to 2147483646, and there is at least one activation.

Mask generator (the `Lcg` class in the starter code implements it): start with
`state = seed`. For each activation, in order, set
`state = (1103515245 * state + 12345) mod 2147483648` and take
`u = state / 2147483648`. The activation is kept when `u >= p` and dropped
otherwise.

Rules:

- When `training` is `false`, dropout does nothing: print the activations
  unchanged and a mask of all `1`.
- When `training` is `true`, a kept activation becomes `x / (1 - p)` and a
  dropped one becomes `0`. When `p` is `1` every activation is dropped, and the
  output is all zeros; do not divide by zero.

Output: two lines, the output activations printed with the `fmt` helper, then
the mask as `0`/`1` integers, both separated by single spaces.

@@EXAMPLE@@

At most 5,000 activations. Use only the Python standard library.
