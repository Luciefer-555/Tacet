# Manual voice test

What a person has to check by hand before the voice round is shown to a
candidate, and why each step cannot be a test.

Everything in `scripts/pacman-voice.test.mjs` and `scripts/pacman-turn-taking.test.mjs`
runs against local fake servers and an injected clock. Those cover the rules.
They cannot cover a microphone, a speaker, a room, or an accent — and every one
of those is where a voice interface actually fails. This file is the part that
needs ears.

Run through it on real hardware, in a real room, with a real voice.

## Before you start

Voice is off unless all three keys are set. Set them in `.env.local`
(`ELEVENLABS_API_KEY_1`, `ELEVENLABS_API_KEY_2`, `GNANI_API_KEY`) and set
`PACMAN_ENABLED=true`. Never paste a key into a terminal that is being
recorded, into a commit, or into this file.

Confirm the keys are loaded without printing them:

```powershell
node -e "for (const n of ['ELEVENLABS_API_KEY_1','ELEVENLABS_API_KEY_2','GNANI_API_KEY']) console.log(n, Boolean(process.env[n]))"
```

Then `npm run dev` and sign in as a student whose account is confirmed 18 or
over.

## 1. Consent comes before the microphone

- [ ] Open `/pacman`. The consent screen appears before anything asks for the
      microphone. **The browser must not show its microphone prompt on this
      screen.** If it does, stop: consent is being asked after the fact.
- [ ] All three providers are named: NVIDIA NIM, ElevenLabs, Gnani.
- [ ] "Agree and continue" is disabled until the required box is ticked.
- [ ] Tick only the required box, continue, and start a round. **The
      microphone is still not requested** — a text round needs none.
- [ ] Go back, tick voice and recording, and start a round. **Now** the browser
      asks for the microphone, and not before.
- [ ] Decline the browser prompt. The round keeps working in text and says so.

## 2. The ghosts have four distinct voices

- [ ] Play one line from each of the four. They sound like four different
      people. If two are indistinguishable, set `PACMAN_VOICE_TECH` and the
      others to voice ids from your own ElevenLabs account.
- [ ] A line is spoken once per press, not twice.

## 3. Echo calibration

This is the one most likely to be wrong on a given machine.

- [ ] In a quiet room, with **laptop speakers, not headphones**, let a ghost
      speak a full line without saying anything. The ghost finishes. It must
      not interrupt itself. If it does, the echo window or the noise floor is
      wrong for this machine.
- [ ] Repeat with headphones. Same result.
- [ ] Repeat in a noisy room — a fan, a corridor, other people. The ghost still
      finishes.

## 4. Barge-in

- [ ] While a ghost is mid-sentence, start talking. The ghost stops within
      about a quarter of a second. It does not talk over you.
- [ ] Check the transcript afterwards: the interrupted line shows **only what
      you actually heard**, marked as cut off. A transcript showing the whole
      line is a bug — the Judge reads that transcript.
- [ ] Cough, or knock the desk, while a ghost speaks. The ghost does **not**
      stop. A cough is not an interruption.

## 5. Endpointing

- [ ] Give a long answer with a pause for breath in the middle. It stays one
      answer. It is not cut into two at the pause.
- [ ] Stop talking and wait. Your turn ends within about a second, and a ghost
      replies.
- [ ] Say "umm" and pause, several times. You are not cut off mid-thought.

## 6. Indian accents

The reason Gnani is the provider. Test with the voices that will actually use
this.

- [ ] Tamil-accented English. Transcript is usable.
- [ ] Hindi-accented English. Transcript is usable.
- [ ] Code-mixed speech — English with Tamil or Hindi words in it. The English
      survives.
- [ ] Technical words come through: "cache", "p99", "lakh", "throughput",
      "latency", "stampede".
- [ ] Numbers come through as numbers: "twelve lakh", "two hundred requests a
      second".
- [ ] A mis-heard sentence appears **in the text box for you to edit**, and is
      not submitted as a turn on its own. This is the whole reason the
      transcript is returned rather than acted on.

## 7. Failures, on purpose

- [ ] Unset `ELEVENLABS_API_KEY_1` and restart. Voice output fails cleanly and
      the round still works in text.
- [ ] Unset `GNANI_API_KEY` and restart. The microphone is not offered; text
      still works.
- [ ] Set `PACMAN_KILL_SWITCH=true` and restart. The whole feature is gone, and
      `/pacman` is a 404.
- [ ] Turn off the network mid-round. The candidate is told to try again in a
      moment, and nothing says anything about a key.
- [ ] Check the server log for the whole session. **No key appears in it.**
      Search for the first six characters of each key:

      ```powershell
      Select-String -Path .\dev.log -Pattern 'xi-api-key|x-api-key-id' -SimpleMatch
      ```

      Header names may appear. Values must not.

## 8. What to write down

For each of sections 3 to 6, note the machine, the browser, the room and
whether it passed. A pass on one laptop in one quiet room is not a pass.

## Known gaps

- Streaming is not implemented. An utterance is uploaded whole once the browser
  decides it has ended, so there is a pause between finishing a sentence and
  seeing it. A WebSocket relay would remove that pause and is deliberately left
  until after the pilot; a route handler cannot upgrade a connection, so it
  needs a second process.
- Echo calibration uses the median of the frames captured before the first
  word. A room whose noise changes mid-round is not re-measured.
