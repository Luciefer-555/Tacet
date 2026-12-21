A support product sends every customer question to a large language model, and
the monthly bill has outgrown the feature's revenue. Finance wants the bill cut by
at least {{cut}}% for the first request log below. The quality team will accept a few weaker
answers, but only up to a fixed number of quality points. Work out the bill, then
find the plan that reaches the target while giving up as little quality as possible.

Input: one JSON object on stdin.

- `prices`: for `large` and `small`, `[fresh, cached, output]`: the price of one
  million fresh prompt tokens, cached prompt tokens and output tokens, in US cents.
- `ttl`: how many seconds your own answer cache may keep an answer.
- `budget`: the most quality points the plan may spend.
- `cut`: the percentage to cut from today's bill.
- `log`: the requests in time order, each
  `[t, key, model, prompt, cached, output, retries, trim, route_loss, trim_loss]`.
  `prompt` counts all prompt tokens, and `cached` of them are billed at the cached
  price. `trim` is how many fresh prompt tokens could be removed.

**Today's bill.** A failed attempt is billed for its prompt but produces no
output, so a request costs `(1 + retries) * prompt cost + output cost`.

**Step 1, answer cache (free).** Two requests with the same `key` get the same
answer. A request costs nothing if a request with the same key was sent to a model
at most `ttl` seconds before it. A request answered from the cache is not sent to a
model, so it does not restart the clock.

**Step 2, choose per request.** Each request that is still sent to a model takes
exactly one of these:

- stay as it is, for 0 points;
- trim: remove its `trim` fresh prompt tokens, for `trim_loss` points;
- route: send it to `small`, for `route_loss` points (only if its model is `large`);
- trim and route, for `trim_loss + route_loss` points.

The plan's points may not exceed `budget`. The target is met when
`new bill * 100 <= today's bill * (100 - cut)`.

- If some plan meets the target, choose one with the fewest points, and among
  those the lowest bill.
- Otherwise choose the lowest bill within `budget`, and among those the fewest points.

Output: five lines, with every bill printed by the `dollars` helper in the starter code.

```
today <today's bill>
cache <bill after step 1>
plan <bill after step 2>
points <points spent>
target <met or missed>
```

@@EXAMPLE@@

At most 500 requests and a `budget` of at most 300. Losses are whole numbers of at
least 1. `cached + trim` never exceeds `prompt`. Work in whole numbers: a price in
cents per million tokens, times tokens, is a whole number of millionths of a cent.
Use only the Python standard library.
