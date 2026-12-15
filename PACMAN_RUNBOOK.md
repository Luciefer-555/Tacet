# Pac-Man round: runbook

One page. Variable **names** only; no values appear in this file and none
should ever be added to it.

## Three modes

The round has three working states, and each needs strictly more than the last.

| Mode | What works | What is missing |
|---|---|---|
| **Off** (default) | nothing; `/pacman` is a 404 | the flag |
| **Text only** | the full debate, typed | no voice, no microphone, no call panel |
| **Full voice** | everything above plus spoken ghosts, barge-in, speech to text | nothing |

A missing key never breaks the round. It demotes it one level and the UI says
nothing about why - a candidate is never shown a message about configuration.

## Starting the app

```powershell
npm install
```

```powershell
npm run dev
```

Then open `/pacman` signed in as a student whose account is confirmed 18 or over.
Anything less than 18 is refused by the age gate before consent.

### Off

Set nothing. `PACMAN_ENABLED` unset means the route 404s and no Pac-Man code
runs. This is the default and is what production has until you change it.

### Text only

In `.env.local`:

```
PACMAN_ENABLED
NVIDIA_API_KEY
```

`NVIDIA_API_KEY` is the one the whole app already uses for the ranking service
and the AI-assisted round; the debate round shares it and takes a reserved
slice of its rate limit.

### Ghost reply settings

The following optional settings apply only to ghost replies. The model defaults
to the shared NIM model, and reasoning defaults to on.

- **PACMAN_GHOST_MODEL** selects the NIM model for the ghosts.
- **PACMAN_GHOST_THINKING** can turn off reasoning for a ghost model that supports
  NVIDIA’s documented chat template switch. Set it to `off`; `false` and `0` are
  accepted as aliases. Leave it unset to keep reasoning on, which is the default.
  Any other value leaves reasoning on and logs one warning at startup naming the
  variable. The Judge, AI-round assistant and ranking service retain their usual
  settings and token budgets.

  Measured on 2026-12-15 against `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`,
  over 36 replies per setting: time to first content fell from a median 7,277ms
  to 358ms, and the empty replies - 4 of 36 with reasoning on - went to none.
  Reasoning off is **not** the default: the same run showed it answering in one
  sentence rather than two, which is why the prompt now states the shape of the
  reply and not only its length.

### When a ghost returns nothing

The model caps its hidden reasoning and its visible content under one
`max_tokens`, so a long think can leave nothing for the reply. The debate path
handles that itself: an empty or truncated ghost reply is retried once with the
reasoning off, and if that is also empty the ghost says a fixed in-character
line that carries no number, currency or company. A provider that refuses,
times out or cannot be reached is **not** covered by this and still surfaces as
an error, because a ghost talking with nothing behind it is worse than an honest
failure.

Two counters record it, as counts and never as content:

- `ghostReplyRetries` - replies that needed a second attempt.
- `ghostReplyFallbacks` - replies that ended in the fixed line.

A fallback count that climbs is the signal to look at `PACMAN_GHOST_THINKING`
and the ghost token budget. A retry is a second request, so it is also counted
in `modelCalls` and charged against the daily cap.

Ghost replies use the exact scenario figures and units, with two short
sentences and at most one question. The round engine still decides concessions.

### Manual ghost evaluation

Run only after approving live NIM calls. Provide **NVIDIA_API_KEY** through the
process environment. The script compares thinking off with thinking on using
the selected ghost model. It makes at most 20 calls per minute, calls no
voice provider and writes its results to a private local plain-text report.
CI tests its scoring and stream parsing with fixtures and never runs the live
entry point.

```powershell
node --import ./scripts/register-loader.mjs --experimental-strip-types scripts/ghost-eval.mjs --live
```

See the [NVIDIA model card](https://build.nvidia.com/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning/modelcard)
for the supported reasoning switch.

### Full voice

Everything above, plus all three of:

```
ELEVENLABS_API_KEY_1
ELEVENLABS_API_KEY_2
GNANI_API_KEY
```

All three must be non-empty or voice stays off. `ELEVENLABS_API_KEY_2` is the
fallback, used only on an authentication failure or a provider outage - never on
a 429, where the round backs off instead. It may hold the same value as key 1;
it may not be blank.

Optional, only when a default is wrong:

```
ELEVENLABS_URL
GNANI_STREAM_URL
GNANI_STT_URL
GNANI_LANGUAGE
PACMAN_VOICE_TECH
PACMAN_VOICE_LOGIC
PACMAN_VOICE_BUSINESS
PACMAN_VOICE_SCENARIO
```

The four `PACMAN_VOICE_*` names each take an ElevenLabs voice id, one per
character, overriding the built-in presets.

### Limits and the kill switch

```
PACMAN_KILL_SWITCH
PACMAN_NIM_PER_MINUTE
PACMAN_DAILY_MODEL_CALLS
PACMAN_MAX_TURNS
PACMAN_MAX_MINUTES
PACMAN_MAX_TTS_CHARACTERS
```

`PACMAN_KILL_SWITCH` beats `PACMAN_ENABLED`: set it and the feature is gone
even where the flag is on. That is the one to reach for during an incident.
`PACMAN_NIM_PER_MINUTE` is the share of the model's 40-a-minute this round may
take, default 10, so ranking never starves.

### Checking configuration without printing anything

Restart `npm run dev`, then as a signed-in student:

```powershell
curl.exe -s http://localhost:3000/api/pacman/consent
```

`voiceConfigured: true` means all three voice keys are set. It is a boolean
about configuration and names no variable and no value. The startup
configuration check behaves the same way: where something required is missing it
names the variable and never the value.

## The ranking service

Separate process, port 8001. The app reaches it at `RANKING_SERVICE_URL`.

```powershell
cd ranking-service; .\.venv312\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8001
```

It refuses to start without the configuration it cannot work without, and every
route - `/health` included - requires the `X-Ranking-Service-Secret` header
matching `RANKING_SERVICE_SECRET`.

## live-smoke

One real call per provider. **Manual only, never in CI.** Keys are read from the
environment and never printed.

NIM and the ranking service only - no voice spend:

```powershell
bash -lc 'set -a; . ./ranking-service/.env; . ./.env.local; set +a; export RANKING_SERVICE_URL=http://127.0.0.1:8001; node --import ./scripts/register-loader.mjs --experimental-strip-types scripts/live-smoke.mjs'
```

With the two billed voice calls, capped at 80 characters of speech and one
second of audio:

```powershell
bash -lc 'set -a; . ./ranking-service/.env; . ./.env.local; set +a; export RANKING_SERVICE_URL=http://127.0.0.1:8001 PACMAN_LIVE_VOICE=true; node --import ./scripts/register-loader.mjs --experimental-strip-types scripts/live-smoke.mjs'
```

One JSON line per check. `"ok": true` answered, `false` failed, `null` not run.
A run with the voice checks off still exits 0.

## What a failure means

### live-smoke

| Line | Meaning | Do |
|---|---|---|
| `NVIDIA_API_KEY is not set. Nothing was called.` | the env did not load | check the `set -a` line actually sourced the file |
| `EMPTY REPLY - the budget does not cover this prompt` | the model spent its whole budget on hidden reasoning and wrote nothing | raise that call site's `maxTokens`; this is the failure the script exists to catch |
| `threw: AssistantUnavailableError` | timeout, a network failure, or a non-2xx from NIM | if it is the Judge, suspect the 90 s timeout before the budget |
| `routed a cost question to "tech"` | the router changed behaviour | a real regression; local, free, nothing to do with the network |
| `the reply did not parse as a judge payload` | the model answered, but not with four ghosts and four axes | prompt drift; the round degrades to unscored, not to a wrong score |
| `GET /health returned 401: RANKING_SERVICE_SECRET is not set or does not match` | the header, not the service | the service is probably fine |
| `unreachable: TypeError` | nothing is listening on `RANKING_SERVICE_URL` | start uvicorn |
| `ELEVENLABS_API_KEY_1 is not set; skipped` | voice checks asked for without keys | set them or drop `PACMAN_LIVE_VOICE` |
| `off; set PACMAN_LIVE_VOICE=true...` | not a failure | nothing |

### In the browser

Every one of these comes from the server; the UI never invents a reason.

| Code | Status | Meaning |
|---|---|---|
| `PACMAN_CONSENT_REQUIRED` | 403 | consent not given, or given against an older version |
| `PACMAN_BUSY` | 409 | the candidate already has a round open; one at a time |
| `PACMAN_BUDGET_REACHED` | 429 | the per-minute share or the daily budget is spent |
| `PACMAN_VOICE_OFF` | 409 | voice keys are not configured; the round continues in text |
| `PACMAN_VOICE_RATE_LIMITED` | 429 | ElevenLabs 429; backs off, and deliberately does **not** try key 2 |
| `PACMAN_VOICE_UNAVAILABLE` | 503 | ElevenLabs auth failure or outage; key 2 was tried |
| `PACMAN_TTS_BUDGET_REACHED` | 409 | the round's spoken-character cap is spent; text continues |
| `PACMAN_TURN_NOT_FOUND` | 404 | asked to speak a turn that does not exist |
| `PACMAN_AUDIO_EMPTY` | 400 | the recording had no bytes |
| `PACMAN_AUDIO_TOO_LARGE` | 413 | over 90 seconds of audio |
| `PACMAN_AUDIO_TYPE` | 415 | not an audio recording this accepts |
| `PACMAN_STT_UNAVAILABLE` | 503 | Gnani outage |
| `PACMAN_ROUND_NOT_ENDED` | 409 | asked for notes on a round still running |
| `PACMAN_JUDGE_NOT_READY` | 202 | another request is already scoring; retry after 15 s |
| `PACMAN_JUDGE_UNAVAILABLE` | 503 | scoring failed; the round stays unscored and nothing else is affected |
| `PACMAN_MIC_CONSENT_REQUIRED` | — | client-side; a microphone was asked for without voice consent. Should be unreachable from the UI, so treat it as a bug |
| `PACMAN_MIC_UNAVAILABLE` | — | client-side; no microphone, or the browser prompt was declined. Not retried; that was an answer |

A 404 on `/pacman` or any `/api/pacman/*` route means the flag is off or the
kill switch is on. It is deliberately indistinguishable from a route that does
not exist.

## Before believing voice works

Nothing automated has ever called ElevenLabs or Gnani with a real key. Work
through `MANUAL_VOICE_TEST.md` on real hardware, in a real room, with a real
voice. Sections 4 to 7 - echo calibration, barge-in, endpointing, Indian
accents - cannot be tested any other way.
