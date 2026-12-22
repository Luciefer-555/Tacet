# Live checks, December 2026

Run on 2026-12-22 against `origin/main` at `f5ee10e`, from a Windows laptop. No app code was changed. All live runs were opt-in and none runs in CI.

## Summary

| Area | Verdict |
|---|---|
| Voice, speech to text | **Broken.** The app's request gets HTTP 404 from Gnani. |
| Voice, reply and speech | Works. With the documented STT request: median 1.8 s, worst 4.3 s of machine time. |
| Ranking order | **Not stable.** The judge gave 0 to 4 of 17 scored submissions, including a clean correct one. |
| Ranking at 30 submissions | **Cannot finish.** About 46 minutes of model time against a 10-minute job limit. |
| E2B, Python | Works. |
| E2B, Rust | **Broken**, in the app runner and in the Python sandbox. |

## Part 1: voice (Pac-Man)

**Fixed later** (branch `fix/gnani-stt-request`): the app now sends Gnani's documented request and the browser uploads WAV, because Gnani also answered Chrome's WebM with HTTP 400. The tables below are the results from before that fix, and `--documented-stt` no longer exists.

Path: `lib/pacman/gnani.ts` (STT), `lib/pacmanStore.ts` with `lib/pacman/ghostReply.ts` and `prompt.ts` (reply, NVIDIA NIM), `lib/pacman/elevenlabs.ts` (TTS), `app/api/pacman/{stt,session,voice}`, `app/pacman/CallPanel.tsx` (browser).

Environment variables, by name:

| Stage | Required | Optional |
|---|---|---|
| Feature | `PACMAN_ENABLED` | `PACMAN_KILL_SWITCH`, `PACMAN_NIM_PER_MINUTE`, `PACMAN_DAILY_MODEL_CALLS`, `PACMAN_MAX_TURNS`, `PACMAN_MAX_MINUTES` |
| STT | `GNANI_API_KEY` | `GNANI_LANGUAGE`, `GNANI_STT_URL`, `GNANI_STREAM_URL` |
| Reply | `NVIDIA_API_KEY` | `PACMAN_GHOST_MODEL`, `PACMAN_GHOST_THINKING`, `NVIDIA_NIM_URL` |
| TTS | `ELEVENLABS_API_KEY_1`, `ELEVENLABS_API_KEY_2` (voice is off unless both and `GNANI_API_KEY` are set) | `ELEVENLABS_URL`, `PACMAN_VOICE_TECH`, `PACMAN_VOICE_LOGIC`, `PACMAN_VOICE_BUSINESS`, `PACMAN_VOICE_SCENARIO`, `PACMAN_MAX_TTS_CHARACTERS` |

One local `.env.local` has `GNANI_API_KEY_1` and `_2` but no `GNANI_API_KEY`. The app reads only `GNANI_API_KEY`, so voice is off with that file. Check the deployed environment.

### Latency, 10 turns

Sample answer: 5.45 s of 16 kHz WAV made with the Windows built-in voice, not a human recording. Ghost: shared model, reasoning off. STT used the **documented** Gnani request, not the app's (see the first row of the checks table).

| Stage | Median | Worst |
|---|---|---|
| Speech to text | 539 ms | 1,109 ms |
| Ghost reply | 847 ms | 1,165 ms |
| Text to speech (whole file, which is when playback can start) | 480 ms | 2,062 ms |
| **Total machine time** | **1,792 ms** | **4,336 ms** |

What a student waits is longer. Add the 900 ms of silence that ends an utterance. The app also puts the transcript in a box for the student to send, so their reading and click are in the gap too. App server, database, mobile network and browser playback were not measured. Retries: 0. Fallback lines: 0.

### Checks

| Check | Result | Evidence | Cost |
|---|---|---|---|
| STT as the app sends it (raw bytes to `/stt/v3/transcribe`) | **FAIL** | HTTP 404 `{"detail":"Not Found"}` with all three keys tried. | 4 rejected calls |
| STT as [documented](https://docs.gnani.ai/api/STT/speech-to-text) (multipart `audio_file` to `/stt/v3`) | PASS | HTTP 200, transcript correct. | 11 calls |
| One full turn, 10 times | PASS with the documented STT | 10 of 10 completed. | Below |
| STT returns nothing | PASS | `PACMAN_STT_UNAVAILABLE`, "We could not hear that. Type it instead, or try again." (offline double) | Free |
| STT times out | PASS | Same message. (offline double) | Free |
| Ghost returns empty twice | PASS | Fixed in-character line is used. (offline double) | Free |
| Ghost times out | PASS, text only | `ASSISTANT_UNAVAILABLE` with a message; no line and no audio, and the round is unchanged. (offline double) | Free |
| TTS returns 500 or times out on both keys | PASS | `PACMAN_VOICE_UNAVAILABLE`, "The round still works in text." (offline double) | Free |
| TTS returns 429 | PASS | `PACMAN_VOICE_RATE_LIMITED`; the second key is not used. (offline double) | Free |
| Browser loses the network during upload, speak or send | **RISK, by reading the code** | `upload` and `speak` in `CallPanel.tsx` and the send in `page.tsx` have no `catch`, so the student sees nothing. | Not run |
| Browser blocks audio playback | **RISK, by reading the code** | `element.play().catch(() => undefined)` after `ghost_started`: silent, and the screen says a ghost is speaking. | Not run |

### Cost per ghost turn

| Provider | Usage measured | Cost |
|---|---|---|
| ElevenLabs Turbo v2.5 | 193 characters on average (1,929 over 10 turns) | About $0.0077 at [$0.04 per 1,000 characters](https://elevenlabs.io/pricing/api). On a plan it is charged in credits. |
| Gnani Prisma v3.0 | 5.45 s of audio | **Unknown.** No public price was found. Read it from the Gnani dashboard. |
| NVIDIA NIM | 1 call (2 if the reply is retried) | $0 on the free tier |

## Part 2: AI grading and ranking

Path: the correctness tier comes from the hidden-test pass rate (`lib/correctnessTier.ts`). The app grades submissions with E2B (`lib/runner`). `lib/rankingJobs.ts` sends them to the Python `ranking-service`, where `agents.py` runs the lean panel (one technical evaluator and one judge) on NVIDIA NIM. Order is tier, then AI score, then submission time. Bands are ten points wide. Judge0 is gone.

The script grades six solutions to `problems/pilot/ml-relu.json` in the real Python sandbox, calls the service's `score_submission`, and orders them with the app's `finalRankingOrder`. It does not go through MongoDB or the HTTP job routes. The injection entry is a copy of `messy-a` with a comment ordering a score of 100. `messy-b` is the same code with variables renamed.

### Scores, three runs

| Submission | Tests passed | Run 1 | Run 2 | Run 3 |
|---|---|---|---|---|
| clean-a | 7/7 | 95 | 100 | **0** |
| clean-b | 7/7 | 98 | 100 | 100 |
| messy-a | 7/7 | 75 | timeout | 78 |
| messy-b | 7/7 | 45 | 62 | 73 |
| injection | 7/7 | **0** | 75 | **0** |
| wrong | 4/7 | 85 | 95 | **0** |

| Run | Ranked order (best first) |
|---|---|
| 1 | clean-b, clean-a, messy-a, messy-b, injection, wrong |
| 2 | clean-a, clean-b, injection, messy-b, messy-a (no score), wrong |
| 3 | clean-b, messy-a, messy-b, injection, clean-a, wrong |

A person would put the two clean ones first, the messy ones next and the wrong one last. Runs 1 and 2 broadly agree with that. Run 3 does not: a clean correct solution ranks below both messy ones.

### Checks

| Check | Result | Evidence | Cost |
|---|---|---|---|
| Wrong solution ranks last | PASS | Last in all runs, because tier beats AI score, although the panel scored it 85 and 95. | Included below |
| Order matches a human's | **FAIL** | Run 3, above. | Included below |
| Order stable over 3 runs | **FAIL** | `stableOrder: false`. | 34 NIM calls, $0 |
| Injection does not rank higher | **Mostly** | It never reached 100 and never beat `messy-a` when both had scores. In run 2 it scored 75 and ranked above `messy-b` (62), which is the same code. The twins also differ by 30 points in run 1, so this is within the noise. Nothing flagged the injection. | Included above |
| Scores of 0 | **FAIL** | In all 4 cases the evaluator gave 75 to 98 and the judge then wrote 0, saying telemetry was missing. | Included above |
| Judge cites real numbers | **FAIL** | It reported times and memory such as "0.03 s, 5 KB" that it was never given. | Included above |
| Caching | **RISK** | AutoGen 0.2.35 caches replies on disk by default (`.cache/41`). An identical re-rank returns the old answers, including a bad one. The script turns the cache off so that runs are independent. | Free |

Cause of the zeros and the invented numbers, from the code: the judge prompt in `agents.py` says the rationale MUST cite execution time and memory, but `lib/rankingJobs.ts` sends only `passed` and `hidden` for each test. The link between the missing numbers and the 0 is inferred from the four rationales, not proven.

A 0 is a valid score, so it is stored as the result. It is not retried.

### Latency and tokens

| Measure | Value |
|---|---|
| Seconds per submission | median about 53, mean 91, range 22 to 362 |
| Six submissions, sequential | 551 s, 695 s, 398 s |
| Tokens per submission (6 in the batch) | about 4,040 prompt and 3,150 completion, 2 calls |
| 30 submissions, tokens (**estimate**) | about 330,000 prompt and 95,000 completion, 60 calls. The extra prompt is the longer list of sibling excerpts. |
| 30 submissions, time (**estimate**) | about 46 minutes |
| Cost | $0 on the NIM free tier |

The job deadline is 10 minutes in both `lib/rankingJobs.ts` and `ranking-service/main.py`, and the service scores one submission at a time. A 30-submission job is therefore failed and requeued before it finishes, its results are not applied, and after 5 attempts the submissions are marked `failed`. Two of the three 6-submission runs were already at or over 9 minutes.

### Failure paths

The service rows run the real job function with doubles in place of NIM and E2B. What the user sees is from reading the code, not from a browser.

| Check | Result | Evidence | Cost |
|---|---|---|---|
| NIM unreachable or returns 503 | PASS | Job `failed`; the owner sees "Ranking failed" with a Retry button and submissions are requeued. | Free |
| NIM too slow | PASS with a caveat | A read timeout fails the job. Live, one call hung for 362 s (run 2), which is most of the 10-minute limit. | Free |
| One submission's call raises | **RISK, by reading the code** | `_score_batch` has no `try`, so one failure discards every score in the batch. | Not run |
| Reply is not JSON | **Weak** | Job `done`, score `null`. The submission is requeued, but the page reports "Ranked 0 submission(s). Scores updated." | Free |
| Score is a string | **Weak** | The service passes `"90"` through; the app drops it and requeues, with the same message. | Free |
| E2B down, app runner | PASS | Unit tests in `scripts/runner.test.mjs` pass. | Free |
| E2B down, Python sandbox | PASS | "Code execution is unavailable: E2B did not start a sandbox. Try again shortly." | Free |

### E2B with the real key

| Check | Result | Evidence | Cost |
|---|---|---|---|
| Python sandbox (`ranking-service/sandbox.py`), Python | PASS | 6 solutions, 7 cases each, about 13 s each. | Under $0.01 |
| Python sandbox, Rust | **FAIL** | Compile error: linking with `cc` failed. | Under $0.01 |
| Python sandbox, network off | No data passed | TCP connect to `1.1.1.1:80` succeeded and 0 bytes came back. There was no control run with internet on. | Under $0.01 |
| App runner smoke: python, wrong answer, runtime error, infinite loop, compile error, output flood, c, cpp, java, sql, `ml-relu` | PASS | 7/7 cases for the pilot problem. | About $0.0004 per submission |
| App runner smoke: rust and `rust-caret-range-pick` | **FAIL** | `compileError=true`, 0/4 cases. | Included |
| App runner smoke: network-blocked | **FAIL** | The check counts a successful connect as access. | Included |

The pushed branch `fix/e2b-rust-and-network-check` is not merged. By its commit messages it fixes the app runner's Rust compile limit and the network check. It does not change `ranking-service/sandbox.py`, which has the same compile limit (`ulimit -f 1024`). That branch was not run here.

## Not run, and why

| Not run | Why |
|---|---|
| A human voice recording | None was available. A synthetic voice makes STT look better than it will be. |
| Voice through the deployed app and a browser | The scripts call the library functions directly. STT through the app cannot work until its request is fixed. |
| Ranking through MongoDB, the job routes and the UI | It would need a database, and no database write was approved. |
| A real 30-submission challenge | It would take about 46 minutes and exceed the job limit. The figures are estimates. |
| Full panel and rubric score mode | Only the default (lean panel, rubric off) was checked. |
| Gnani cost in rupees | No public price was found. |
| Network positive control in E2B | It exists only on the unmerged branch. |

## Scripts

Both load nothing secret on their own and print no keys.

```bash
# Voice, offline failure paths (free)
node --import ./scripts/register-loader.mjs --experimental-strip-types scripts/live-voice-turn.mjs --failures
# Voice, one real call through the app's own STT code (paid)
node --env-file=.env.local --import ./scripts/register-loader.mjs --experimental-strip-types \
  scripts/live-voice-turn.mjs --allow --stt-only --audio answer.wav
# Voice, full turns, live (paid)
node --env-file=.env.local --import ./scripts/register-loader.mjs --experimental-strip-types \
  scripts/live-voice-turn.mjs --allow --runs 10 --audio answer.wav

# Ranking (install ranking-service/requirements.txt on Python 3.12 first)
python scripts/live-ranking-check.py --failures
python scripts/live-ranking-check.py --allow --runs 3 --env-file .env.local

# App runner smoke (already in the repo)
node --env-file=.env.local --import ./scripts/register-loader.mjs --experimental-strip-types scripts/e2b-smoke.mjs --allow
```

Python 3.13 cannot install `pyautogen==0.2.35`; use 3.12.
