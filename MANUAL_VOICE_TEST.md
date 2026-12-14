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
over. Go to `/pacman`.

The call lives on the round screen and appears only when two things are true:
the candidate ticked the voice box, and the server reports that the keys are
configured. Either one missing and the round is a text round with nothing on
screen hinting otherwise - which is itself one of the checks below.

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
- [ ] With voice consented and keys set, the round screen shows the call panel:
      an orb, the status line, a timer at `0:00`, and four character tiles each
      reading `waiting`.
- [ ] Press **Start the call**. *Now* the browser asks for the microphone - not
      when the round started, and not on the consent screen.

## 2. The call panel itself

- [ ] The timer counts up from `0:00` and keeps counting while a character
      speaks.
- [ ] The level meter under the orb moves when you talk and settles when you
      stop. This is also how you confirm the microphone is really live.
- [ ] **Mute**: the meter stops, the button reads `Unmute`, and talking no
      longer interrupts anybody.
- [ ] While muted, the **Interrupt** button still stops a speaking character.
      That is the fallback the button exists for.
- [ ] **End call**: the microphone indicator in the browser's tab or title bar
      goes **out**. If it stays lit, the stream was not stopped - that is a bug,
      not a cosmetic one.
- [ ] Leave the page mid-call. The indicator goes out then too.
- [ ] Each tile reads `waiting`, `thinking`, `speaking` or `has conceded`, as a
      **word**, not only as a colour. A character that has conceded stays on
      screen rather than disappearing.
- [ ] Captions of what you said appear under the tiles, and the same text lands
      in the answer box for you to edit. It is **not** sent on its own.

## 3. The ghosts have four distinct voices

- [ ] Play one line from each of the four. They sound like four different
      people. If two are indistinguishable, set `PACMAN_VOICE_TECH` and the
      others to voice ids from your own ElevenLabs account.
- [ ] A line is spoken once per press, not twice.

## 4. Echo calibration

This is the one most likely to be wrong on a given machine.

- [ ] In a quiet room, with **laptop speakers, not headphones**, let a ghost
      speak a full line without saying anything. The ghost finishes. It must
      not interrupt itself. If it does, the echo window or the noise floor is
      wrong for this machine.
- [ ] Repeat with headphones. Same result.
- [ ] Repeat in a noisy room — a fan, a corridor, other people. The ghost still
      finishes.

## 5. Barge-in

- [ ] While a ghost is mid-sentence, start talking. The ghost stops within
      about a quarter of a second. It does not talk over you.
- [ ] The panel shows `You cut in after: "..."` with only the words that were
      actually spoken before you interrupted.
- [ ] Check the transcript afterwards: the interrupted line shows **only what
      you actually heard**, marked as cut off. A transcript showing the whole
      line is a bug — the Judge reads that transcript.
- [ ] Cough, or knock the desk, while a ghost speaks. The ghost does **not**
      stop. A cough is not an interruption.

## 6. Endpointing

- [ ] Give a long answer with a pause for breath in the middle. It stays one
      answer. It is not cut into two at the pause.
- [ ] Stop talking and wait. Your turn ends within about a second, and a ghost
      replies.
- [ ] Say "umm" and pause, several times. You are not cut off mid-thought.

## 7. Indian accents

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

## 8. Failures, on purpose

- [ ] Unset `ELEVENLABS_API_KEY_1` and restart. **The call panel does not
      appear at all** - the server reports voice as not configured - and the
      round works in text.
- [ ] Unset `GNANI_API_KEY` and restart. Same: no panel, text still works.
- [ ] Consent to the model but **not** to voice. No panel, no microphone
      prompt, text round works. This one is also a Playwright test.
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

## 9. What to write down

For each of sections 4 to 7, note the machine, the browser, the room and
whether it passed. A pass on one laptop in one quiet room is not a pass.

## 10. The transcript and the PDF

- [ ] On the end screen, **Read the transcript** shows the whole round.
- [ ] **Save it as a PDF** opens `/pacman/transcript`; the browser's print
      dialog has a "Save as PDF" destination.
- [ ] The printed page shows a **band**, never a number and never an axis, and
      says in words that the band decides nothing.
- [ ] Print it. The buttons do not appear on the paper.

## Known gaps

- Streaming is not implemented. An utterance is uploaded whole once the browser
  decides it has ended, so there is a pause between finishing a sentence and
  seeing it. A WebSocket relay would remove that pause and is deliberately left
  until after the pilot; a route handler cannot upgrade a connection, so it
  needs a second process.
- Echo calibration uses the median of the frames captured before the first
  word. A room whose noise changes mid-round is not re-measured.
- The orb, the level meter and the tiles are SVG and CSS rather than the
  ElevenLabs React components. `TACET_STATUS.md` records why: that package
  pulls `livekit-client`, a WebRTC stack this round does not use, for about
  22 MB across 15 packages.
- Ghost playback progress is estimated at roughly 15 characters a second rather
  than read from the audio, so the truncation point in a barge-in is close but
  not exact. Real speech-mark timings from the provider would fix it.
