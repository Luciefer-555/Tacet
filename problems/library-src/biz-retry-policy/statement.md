Every order confirmation goes out through a paid messaging provider. The provider
bills every call at {{price}} paise, even a call that fails, and refuses to be called faster
than its rate limit. When it has an outage, retrying too eagerly burns money and
retrying too slowly misses the moment the customer still cares. Replay last week's
jobs against each candidate retry policy and pick the cheapest one that still
delivers enough of them.

Input: one JSON object on stdin.

- `limit`, `window`: at most `limit` calls may be made in any `window` seconds in a
  row: a call at second `t` is allowed only if fewer than `limit` calls were made at
  seconds later than `t - window`.
- `price`, `budget`: the price of one call and the most that may be spent on the
  whole replay, both in paise.
- `goal`: the percentage of jobs that must be delivered.
- `outages`: a list of `[start, end]`. A call at second `t` fails if
  `start <= t < end` for some outage. Every other call succeeds at once.
- `jobs`: a list of `[arrival, patience]`, numbered from 1. A job is worthless after
  second `arrival + patience`; a call at exactly that second still counts.
- `policies`: a list of `[base, cap, attempts]`, numbered from 1.

**Replaying one policy.** Each job wants its first call at its arrival. In each
second, the jobs that want a call are handled in job order:

1. If the job is past its last useful second, or one more call would take the spend
   over `budget`, the job is lost.
2. If the rate limit allows no call now, the job waits until the earliest second at
   which it would, and wants a call again then. Waiting is not an attempt.
3. Otherwise the call is made. If it succeeds, the job is delivered. If it was the
   job's `attempts`-th call and it failed, the job is lost. If the job's `k`-th call
   failed and it has attempts left, it wants its next call `min(cap, base * 2^(k-1))`
   seconds later.

Each policy is replayed from scratch with the full budget.

**Choosing.** A policy is good enough when
`delivered * 100 >= goal * number of jobs`. Choose the good enough policy with the
fewest calls, and the lowest number if several match.

Output: one line per policy, `policy <number> delivered <count> calls <count>`,
then `choose <number> cost <paise>`, or `choose none` if no policy is good enough.

@@EXAMPLE@@

At most 500 jobs and 5 policies. All times are whole seconds; `base`, `cap`,
`attempts`, `limit` and `window` are at least 1. Use only the standard library of your language.
