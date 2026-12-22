# Problem sweep on the real E2B runner, December 2026

Run on 2026-12-22 against `origin/main` at `04fdf71`, from a Windows laptop, with `scripts/problem-sweep.mjs`. No problem file or app code was changed.

## Result

- 41 problem files in `problems/pilot/`: 37 coding, 4 database.
- 192 E2B runs (one per problem or stage, per solution): 192 behaved as expected, 0 did not, 0 runner errors.
- No case differed in pass or fail between the sandbox and the local run.
- No failures to fix. The gap is coverage: see "What was not covered".
- Sandbox time 2726 s, estimated $0.089 (plus about $0.005 for a two-problem smoke run), under the $0.50 cap.

## How it was run

- Each run calls `gradeCodeAgainstProblem`, the function Submit uses, with the app's `runTests`: one sandbox per run, `allowInternetAccess: false`, every case, hidden ones included. Run uses the same `runTests` on the visible cases only. The routes themselves (auth, database lookups, seeded variants) were not driven.
- At most 4 sandboxes at once. Only `E2B_API_KEY` and `E2B_TEMPLATE` are read from the git-ignored env file; `git check-ignore -v` shows `.gitignore:22:.env*` covers it.
- "pass 12/12" means 12 of 12 cases passed. "fails" and "rejected" mean at least one case failed; the numbers are cases passed. Staged problems add up all stages.
- "Seconds" is the wall time of that problem's sandboxes added together, including start-up.
- The cost is an estimate: E2B's list price for 2 vCPU and 1 GiB ($0.0000325 per second) times measured wall time. It is not a billing figure.
- Local comparison: CPython in `-I` mode and local `rustc`, case by case.

## All 41 problems

| Problem | Language | Reference | Starter | Lazy solution | Seconds | Differs from local |
|---|---|---|---|---|---|---|
| ai-context-window-trim | python | pass 12/12 | fails 2/12 | rejected 10/12 | 66.1 | none |
| ai-embedding-topk | python | pass 12/12 | fails 2/12 | rejected 8/12 | 63.6 | none |
| biz-clean-applicants | python | pass 9/9 | fails 0/9 | rejected 5/9 | 51.6 | none |
| biz-cost-per-ticket | python | pass 8/8 | fails 0/8 | rejected 4/8 | 44.2 | none |
| biz-latency-slo | python | pass 9/9 | fails 0/9 | rejected 7/9 | 48.3 | none |
| biz-llm-bill | python | pass 9/9 | fails 0/9 | rejected 6/9 | 48.5 | none |
| biz-retry-policy | python | pass 9/9 | fails 0/9 | rejected 6/9 | 49.3 | none |
| ds-train-test-normalise | python | pass 7/7 | fails 0/7 | rejected 3/7 | 38.4 | none |
| ml-dropout-seeded-mask | python | pass 7/7 | fails 0/7 | rejected 5/7 | 38.3 | none |
| ml-l1-l2-penalty | python | pass 7/7 | fails 0/7 | rejected 3/7 | 40.1 | none |
| ml-leaky-relu | python | pass 7/7 | fails 0/7 | rejected 3/7 | 38.6 | none |
| ml-logistic-gd-step | python | pass 7/7 | fails 0/7 | rejected 4/7 | 38.6 | none |
| ml-mse-gradient | python | pass 7/7 | fails 0/7 | rejected 4/7 | 39.8 | none |
| ml-relu | python | pass 7/7 | fails 0/7 | rejected 4/7 | 39.5 | none |
| ml-sigmoid-stable | python | pass 7/7 | fails 0/7 | rejected 3/7 | 39.9 | none |
| ml-softmax-stable | python | pass 7/7 | fails 0/7 | rejected 3/7 | 39.4 | none |
| mongo-duplicate-contacts | mongodb | pass (not E2B) | rejected (not E2B) | none authored | n/a | not compared (local only) |
| mongo-slow-endpoints | mongodb | pass (not E2B) | rejected (not E2B) | none authored | n/a | not compared (local only) |
| nlp-bag-of-words | python | pass 7/7 | fails 0/7 | rejected 6/7 | 38.9 | none |
| nlp-ngram-counts | python | pass 8/8 | fails 0/8 | rejected 5/8 | 43.0 | none |
| nlp-stopword-filter | python | pass 8/8 | fails 0/8 | rejected 5/8 | 42.5 | none |
| nlp-suffix-stemmer | python | pass 7/7 | fails 0/7 | rejected 3/7 | 39.2 | none |
| nlp-tfidf | python | pass 7/7 | fails 0/7 | rejected 5/7 | 41.4 | none |
| nlp-tokenize-punctuation | python | pass 8/8 | fails 0/8 | rejected 4/8 | 43.9 | none |
| python-ingest-feed-report | python | pass 11/11 | fails 0/11 | rejected 7/11 | 56.0 | none |
| python-retry-backoff-schedule | python | pass 11/11 | fails 1/11 | rejected 9/11 | 55.0 | none |
| rust-caret-range-pick | rust | pass 12/12 | fails 0/12 | rejected 8/12 | 75.3 | none |
| rust-fixed-window-rate-limit | rust | pass 12/12 | fails 1/12 | rejected 9/12 | 84.6 | none |
| security-log-redaction | python | pass 11/11 | fails 1/11 | rejected 8/11 | 59.2 | none |
| security-token-claim-check | python | pass 9/9 | fails 1/9 | rejected 6/9 | 48.9 | none |
| sql-refund-rate-by-plan | sql | pass (not E2B) | rejected (not E2B) | none authored | n/a | not compared (local only) |
| sql-stalled-signups | sql | pass (not E2B) | rejected (not E2B) | none authored | n/a | not compared (local only) |
| staged-nlp-search-pipeline (8 stages) | python | pass 57/57 | fails 0/57 | rejected 24/57 | 309.8 | none |
| staged-tiny-cnn (5 stages) | python | pass 36/36 | fails 0/36 | rejected 15/36 | 193.3 | none |
| staged-tiny-neural-net (5 stages) | python | pass 32/32 | fails 0/32 | rejected 14/32 | 176.6 | none |
| staged-tiny-rnn (4 stages) | python | pass 24/24 | fails 0/24 | rejected 7/24 | 136.0 | none |
| staged-tiny-transformer (10 stages) | python | pass 74/74 | fails 0/74 | rejected 23/74 | 400.2 | none |
| staged-token-predictor (3 stages) | python | pass 24/24 | fails 0/24 | none authored | 82.9 | none |
| tacet-hint-leak-check | python | pass 8/8 | fails 1/8 | none authored | 27.7 | none |
| tacet-shared-fingerprints | python | pass 6/6 | fails 0/6 | none authored | 21.6 | none |
| tacet-stable-ranks | python | pass 7/7 | fails 0/7 | none authored | 25.8 | none |

## The original eight

| Problem | Language | Reference | Starter | Lazy solution | Seconds | Differs from local |
|---|---|---|---|---|---|---|
| ai-context-window-trim | python | pass 12/12 | fails 2/12 | rejected 10/12 | 66.1 | none |
| ai-embedding-topk | python | pass 12/12 | fails 2/12 | rejected 8/12 | 63.6 | none |
| python-ingest-feed-report | python | pass 11/11 | fails 0/11 | rejected 7/11 | 56.0 | none |
| python-retry-backoff-schedule | python | pass 11/11 | fails 1/11 | rejected 9/11 | 55.0 | none |
| rust-caret-range-pick | rust | pass 12/12 | fails 0/12 | rejected 8/12 | 75.3 | none |
| rust-fixed-window-rate-limit | rust | pass 12/12 | fails 1/12 | rejected 9/12 | 84.6 | none |
| security-log-redaction | python | pass 11/11 | fails 1/11 | rejected 8/11 | 59.2 | none |
| security-token-claim-check | python | pass 9/9 | fails 1/9 | rejected 6/9 | 48.9 | none |

## Database problems

These never reach E2B: `app/api/db-submissions` grades them elsewhere, so each was graded locally with that path's grading function.

- MongoDB: `gradeMongoQuery` against a temporary `mongodb-memory-server`.
- SQL: `grade_sql_endpoint` from `ranking-service/main.py`, called directly as a function with the unrelated AI imports stubbed. The HTTP service was not started.
- "Starter" is an empty query; these files have no starter.
- These eight checks were run by hand and are not part of the script. The script checks only the reference queries.

## What was not covered

No lazy wrong solution exists for these, so nothing here shows that their cases reject a plausible wrong answer:

| Problem | Recommendation |
|---|---|
| staged-token-predictor (3 stages) | Add `library.stages[].lazySolution` for each stage. |
| tacet-hint-leak-check | Add `library.lazySolution`. |
| tacet-shared-fingerprints | Add `library.lazySolution`. |
| tacet-stable-ranks | Add `library.lazySolution`. |
| mongo-duplicate-contacts, mongo-slow-endpoints, sql-refund-rate-by-plan, sql-stalled-signups | Add a plausible wrong query and check it is rejected. Each has one fixture set, so a query that returns the expected rows by hard-coding them might pass. That is unverified. |

Adding these means editing problem files, which needs approval first.
