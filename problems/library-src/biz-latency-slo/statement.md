Checkout is slow, and slow checkouts are abandoned. The team promised that 95% of
checkouts finish within a target time ({{slo}} ms in the first example). You have
traces of real checkouts and a list of fixes, each with an estimate in engineering
days. Find what makes the slow checkouts slow, then the cheapest set of fixes that
keeps the promise.

Input: one JSON object on stdin.

- `target`: the p95 target in milliseconds.
- `stages`: a list of `[name, waits_for]`. A stage starts as soon as every stage in
  `waits_for` has finished, or at 0 if the list is empty. Stages that do not wait for
  each other run at the same time. The list is in no particular order.
- `traces`: one list per checkout: the time each stage took in milliseconds, in the
  order of `stages`.
- `fixes`: a list of possible changes, numbered from 1:
  - `["cache", stage, ms, days]`: the stage takes `ms` milliseconds in every
    checkout where it took longer than that;
  - `["parallel", stage, other, days]`: `stage` no longer waits for `other`. What
    `other` waited for does not carry over.

A checkout's latency is the moment its last stage finishes. The p95 of `n`
latencies is the nearest-rank one: sort them in ascending order and take number
`ceil(0.95 * n)`, counting from 1.

**Critical path.** Take the checkout whose latency is the p95 before any fix (the
earliest in the list if several match). Start from the stage that finishes last,
then repeatedly step back to the stage it waited for that finished last, until a
stage waits for nothing. Whenever stages tie, take the alphabetically first name.

**Choice of fixes.** Among all sets of fixes that bring the p95 to `target` or
lower, choose the one with the fewest total days; then the lowest p95; then the
fix numbers, in ascending order, that come first when compared number by number
(`1 3` before `2`). If the p95 is already on target, choose no fixes. If even all
the fixes together are not enough, the answer is `impossible`, and you report the
days and the p95 of applying all of them.

Output: five lines.

```
before <p95 before any fix>
path <stage> > <stage> > ...
fixes <numbers separated by spaces, or none, or impossible>
days <total days>
after <p95 after the fixes>
```

@@EXAMPLE@@

At most 12 stages, 100 traces and 8 fixes. Every fix takes at least one day. The
stages never wait for each other in a circle. Use only the standard library of your language.
