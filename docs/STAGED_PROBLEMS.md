# Staged problems

Problems may carry an ordered `stages` array. Omitting it preserves the existing single-stage behavior. The current authoring surface is the problem create/edit API; the student workspace provides the stage stepper.

Each stage has `title`, `description`, `starterCode`, visible and hidden `testCases`, `referenceSolution`, and `referenceLanguage`. Optional `unlockThreshold` is a hidden-test pass fraction from 0.01 to 1, defaulting to 1. Optional `independent: true` uses that stage's starter instead of the previous accepted code. Optional `hints` contains `enabled` and consecutive `{ tier, text }` entries; hints remain practice-only.

The parent controls languages, timing, attempt limits, access, and seeded-variant slots. Each stage uses the same parent/student seed with separate cached cases. The existing policy keeps seeded variants on restricted assessments. Stage definitions are private, and authors cannot replace them after a submission exists.

Student problem reads accept a zero-based `stageIndex` query parameter. Run, submit, and timed draft requests accept `stageIndex` in their JSON body. An omitted index selects stage zero. `lib/access.ts` refuses locked stages before their content or grading can be used. Safe responses expose stage titles, states, tiers, and attempt counts; they omit future statements, references, and hidden cases.

Attempts are counted per stage. A timed challenge shares one clock across stages. Ranking compares stages completed, deepest-stage correctness tier, stage index, AI score, then submission time. The stage index confines AI comparisons to the same stage and tier. Reviewers receive completion/depth and per-stage tiers through the existing blind-review projection; raw AI scores retain the existing owner-only policy. Explain-your-code opens once after all stages pass or attempts on the deepest unfinished stage are exhausted.

## Sample and dry-run

`problems/pilot/staged-token-predictor.json` is one original three-stage exercise: tokenize ASCII words/numbers, count adjacent token pairs, then predict the most frequent next token with a lexical tie-break. It uses only Python's standard library. Each stage has three visible and five hidden cases, for 24 executions in total. This is not the deferred numeric mini-transformer track.

Run from the repository root:

```powershell
npm run seed:open -- --file=problems/pilot/staged-token-predictor.json
```

The verified seeder executes every stage reference against that stage's cases, reports only verdicts for hidden cases, and defaults to dry-run. No `--apply` was used for this work. The observed result was 24 passing cases, zero created, zero updated, and no database connection.

## Evidence

- Explain-your-code investigation: three sequential Windows API reruns passed the explain probe. Full-suite counts were 241/0, 239/2, and 241/0 (passed/failed). The middle run failed two other probes, one with the same HTML parse symptom. The original log retained only the parse error, so its request, status, full prefix, and emitting line could not be recovered. On clean main, Next dev twice failed to open `.next/dev/server/pages/_app/build-manifest.json` during startup. An unauthenticated GET to the explain endpoint during the second startup failure returned HTTP 500 with `Internal Server Error`. This reproduced an environment failure on main, with no evidence tying that particular manifest error to the original HTML. The explain probe now checks status and content type before decoding and identifies the request and step on failure.

- Direct bypass: `scripts/test-api.mjs`, “stages refuse direct bypass, preserve hidden cases, and unlock from graded attempts,” calls Run, Submit, and problem GET for stage 2 before passing stage 1. Each must return generic 404; Run and Submit bodies must be exactly `{success:false,error:'Problem not found.'}`.
- Legacy behavior: `scripts/staged-problems.test.mjs`, “legacy problems are a single stage without changing their content,” checks `stageList(legacy)` equals the original object in a one-element array, stage 0 is accessible, and stage 1 is refused.
- Pre-unlock content: `scripts/test-api.mjs`, “staged responses never reveal locked content or current hidden cases,” plants distinct statement, starter, visible-case, hidden-case, and hint sentinels in three stages. It serializes student problem, share-code, draft, Run, Submit, hint, submission, ranking, and export responses before and after stage 1 passes. Later-stage sentinels and current-stage hidden input/output must stay absent; the current stage's statement and visible cases must be present. There is no separate student variant-read route: the problem and share-code routes materialize variants. The student review/export route is included and must refuse access. `e2e/staged-problems.spec.ts` also checks that stage 2's statement sentinel is absent from HTML, captured API responses, and local and session storage before unlock. A deliberate temporary change to `/api/challenges/[code]` returning `stages` made the mentor browser test fail on the sentinel; the change was reverted.
- Ranking: `scripts/staged-grading.test.mjs`, “ranking prioritizes completed stages and deepest tier; AI cannot compare different stages,” asserts completion, tier, and AI ordering; `ranking-service/tests/test_staged_ranking.py` checks stage-specific scoring context.
- E2E count: 80 is the full `playwright test` suite (`playwright.config.ts` matches all `e2e/**/*.spec.ts`). Roughly 20 was an earlier mentor/student subset. The staged addition contributes two journeys; the final focused demo runs those plus the original pilot smoke (3 tests).

Full output is saved under the ignored `output/staged-problems/` directory. Each phase has recorded red tests before implementation and a green mentor/student demo before its commit. Final logs use the `final-` prefix; `sample-dry-run.log` records the actual reference executions.

Final counts: 569 unit tests, 240 API checks, 80 full-suite browser tests, and 61 pytest tests passed. TypeScript passed; ESLint reported zero errors and 267 existing warnings. After the final hint fix, a fresh production build and all three focused demo checks passed in `final-demo-reviewed.log`.

Review added a red/green regression ensuring a stage with no hints does not inherit the parent's hints. The full browser run also exposed company-isolation fixtures without company approval; those fixtures now explicitly approve their test companies. The authorization policy was preserved.

The API and browser suites exercise real Next.js handlers, authorization, local MongoDB, persistence, and Chromium. Their Judge0 and ranking services are deterministic local doubles. Python ranking tests mock AI calls. The sample verifier executes real Python subprocesses. Live Judge0, NVIDIA inference, deployed services, and production databases were not contacted. Browser checks build Next.js with webpack and substitute local font responses; no dependencies were added.

## Problem library

`problems/pilot/` also holds a ladder of 25 original problems, tiny to staged, built from sources in `problems/library-src/` by `scripts/problem-library/build.py`. All four planned layers are built.

| Layer | Problems | Stages |
|---|---|---|
| 1. Tiny, single problems | `ml-relu`, `ml-leaky-relu`, `ml-sigmoid-stable`, `ml-softmax-stable`, `ml-dropout-seeded-mask`, `ml-l1-l2-penalty`, `ml-mse-gradient`, `ml-logistic-gd-step`, `ds-train-test-normalise`, `nlp-tokenize-punctuation`, `nlp-suffix-stemmer`, `nlp-stopword-filter`, `nlp-ngram-counts`, `nlp-bag-of-words`, `nlp-tfidf` | none |
| 2. Small models | `staged-tiny-neural-net` | forward pass, cross-entropy loss, backward pass, one training step, training loop |
| | `staged-tiny-rnn` | one cell, unrolled forward pass, loss over a sequence, backward through time |
| | `staged-tiny-cnn` | valid 2D convolution, padding and stride, pooling, flatten, forward pass |
| 3. Big concepts | `staged-tiny-transformer` | tokenization, embeddings, positional encoding, scaled dot-product attention, masking, multi-head attention, feed-forward block, residual and layer norm, one encoder block, full forward pass |
| | `staged-nlp-search-pipeline` | normalise, tokenize, stem, vocabulary, bag of words, TF-IDF, cosine similarity, tiny search |
| 4. Business scenarios, single problems | `biz-llm-bill`, `biz-latency-slo`, `biz-retry-policy`, `biz-clean-applicants`, `biz-cost-per-ticket` | none |

**Constraints.** Every problem is Python 3.8 standard library only and offers Python alone: the references only run locally in Python, there is no local Java, C, C++ or Rust compiler, and Judge0 was unavailable. Inputs are one JSON object on stdin; numbers print through a `fmt` helper given in the starter (six decimals, never `-0.000000`). Every case input is under the 32 KiB stage limit. `ds-train-test-normalise` is marked `needsCustomImage: "pandas/numpy"`, with the DataFrame version recorded as its v2 variant; it teaches the concept with lists of dicts and a `Table` class in the starter.

**Format.** Each file is an ordinary seed problem. Staged ones follow the staged sample: the parent mirrors stage one, every stage has `unlockThreshold: 1` and `independent: false`, so a later stage starts from the student's accepted code. Stage k's reference is the track's `header.py`, the `solution.py` of stages 1 to k, and stage k's `main.py`. A `library` block carries the layer, track, ladder order, lazy-wrong-solution fixture and its bug, and the edge and large case indexes. The seeder's Zod schema strips it, so it never reaches the database.

**Authoring.** Edit the sources, then run `python scripts/problem-library/build.py`. The builder runs each reference on every input and writes what it printed as the expected output, fills the statement's `@@EXAMPLE@@` marker from the first visible case, and refuses an input over 32 KiB, an empty output, or a case slower than 0.6 s locally. `--check` fails when a seed file differs from a fresh build.

**Layer 3 design.** Each stage's `solution.py` adds only that stage's functions and calls the earlier ones, so stage 10 of the transformer runs the student's own tokenizer, embedding, attention and encoder code. The transformer follows the original post-norm encoder (embeddings scaled by `sqrt(d)`, `<pad>` embedding forced to zero, interleaved sinusoidal positions, masking before the softmax, contiguous head split, ReLU feed-forward) and classifies by mean-pooling non-padding tokens. The pipeline reuses layer 1's stemmer rules and uses raw-count TF with smoothed IDF and L2 normalisation, as scikit-learn's `TfidfVectorizer` does by default.

**Layer 4 design.** Each problem is a business situation with real units and a goal the program must report as met or missed. The statement gives every rule and tie-break but never names the algorithm.

| Problem | Goal | Algorithm inside | Lazy wrong solution |
|---|---|---|---|
| `biz-llm-bill` | Cut the bill by a percentage, spending the fewest quality points: answer cache, route to a small model, trim prompts | Multiple-choice knapsack | Greedy by saving per point |
| `biz-latency-slo` | Bring the p95 under a target in the fewest engineering days: critical path, then cache or parallelise | Longest path in a DAG, nearest-rank percentile, subset search | Greedy by gain per day |
| `biz-retry-policy` | Deliver a percentage of jobs through an outage with the fewest paid calls: rolling rate limit, backoff, spend budget | Event simulation with a heap and a sliding window | Fixed-window counter |
| `biz-clean-applicants` | Reach a completeness percentage: nulls, formats, invalid values, duplicates | Parsing, then union-find | One key per person, so indirect matches are missed |
| `biz-cost-per-ticket` | Reach a cost per ticket: which shifts to book, which hours to leave empty | Weighted interval covering by dynamic programming | Greedy by saving per rupee |

**Per-student variants (layer 4).** Each layer 4 problem also carries a variant in its `library` block, for the existing mechanism in `lib/seededVariants.ts`: 5 or 6 slots, a statement template and one input template per case. Slots sit inside the data (`"#{{p1}}450"` in a source becomes the number `{{p1}}450`), so each student gets a different dataset of the same shape, hidden cases included, and the expected outputs come from running the reference on it. It ships with `enabled: false`. The published problem has the `defaults` from `problem.json` filled in, the seeder strips the block, and the app refuses variants on open practice. To use one, create the problem as a ranked (restricted) challenge with its reference solution, then send the block's `slots`, `statement` and `inputs` through the challenge edit API as `seededVariants`, `description` and `testCases`, with `enabled: true`. Each test case takes its `hidden` flag from the published case at the same position, and an empty `expectedOutput`.

**Tests.** `scripts/problem-library-layer1.test.mjs` to `-layer4.test.mjs` check, for every problem and every stage: the reference passes through the seeder's verifier; the starter fails; the lazy fixture passes at least one visible case and fails at least one hidden case; there are tagged edge cases and a hidden case of at least 4 KiB; the sources parse as Python 3.8 and avoid standard-library names added after 3.8. `scripts/problem-library-build.test.mjs` fails on drift. `scripts/problem-library-gradcheck.test.mjs` compares the analytic gradients in seven references with central finite differences and requires the same check to reject the four lazy fixtures whose bug is a wrong gradient, because a reference with wrong calculus would otherwise pass its own generated tests. `scripts/problem-library-knownvalues.test.mjs` does the same for twelve non-gradient references (softmax in layer 1 and the transformer; attention, masked attention and layer norm; the stemmer and TF-IDF in layer 1 and the pipeline; cosine similarity; the CNN's convolution, padding and stride, and pooling): `scripts/problem-library/knownvalues.py` checks them against inputs small enough to work out by hand, with the arithmetic in a comment beside each value, and against invariants on seeded random inputs (softmax and attention rows sum to 1, attention output is a convex mix of `V` and ignores key order, masked weights are exactly 0, layer-norm rows have mean 0 and variance 1, cosine is symmetric and scale-free, convolution is linear). Each of the twelve lazy fixtures must fail the same checks, and does, on its real bug. For the five business scenarios it checks the first visible case against a result worked by hand in a comment, then compares the reference with a slower second method on small random inputs: every combination of choices (bill, latency, tickets), a second-by-second replay (retries), or a flood fill (duplicates). `scripts/problem-library/variantSuite.mjs` proves the variants with the app's own code and local Python: off by default, refused for open practice, accepted for a ranked challenge, three students with three datasets of one shape and three sets of answers, the starter and the lazy solution rejected for each student, and the reference clean at both ends of every slot's range.

**Dry run.** `npm run seed:open -- --file=problems/pilot/<slug>.json` for each of the 25 files executed 375 cases (270 hidden), all passing. Every run reported `created=0 updated=0 skipped=1` with no database connection. No `--apply` was used.

**Not verified.** Nothing ran on Judge0 (since replaced by E2B, D-56), in a real E2B sandbox or on a Python 3.8 interpreter; Python 3.8 support is a grammar and standard-library-name check. Judge0 CPU time is estimated from local timings (slowest case 0.25 s including interpreter start-up, against Judge0's 2 s). The layer 4 variants have run only through the app's variant code with local Python standing in for the sandbox; no ranked challenge uses one yet. Layers 1 to 3 have no variants.
