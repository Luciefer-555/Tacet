# TACET: the five-minute demo

One mentor creates a challenge, one student solves it, the mentor reads a ranked
list. That is the whole product in five minutes. Everything else — variants,
hints, the AI round, the skill profile — is a branch off this path and is best
shown only if someone asks.

**Read this before you present:** the ranking panel calls a real model over the
network and takes about **15 to 25 seconds per submission**. Plan for it (see
"If the ranking is slow", below) rather than standing in silence.

---

## Before the room (10 minutes, done in advance)

1. **Accounts.** The demo needs three, and the seeder makes them in one command.
   It refuses any database whose name does not end in `_dev` or `_test`, so point
   `MONGODB_URI` at a development database first.

   ```powershell
   $env:TACET_DEV_SEED_PASSWORD = "<at least 12 characters>"; node scripts/seed-dev-accounts.mjs --allow --set-password
   ```

   Without `--set-password` it gives every account a different random password
   and does not print it, so pass the variable or you will have accounts you
   cannot sign in to.

   It creates, all with email verification already done and the mentor already
   approved:

   | Role | Email | Why it is needed |
   |---|---|---|
   | Mentor | `dev-mentor@example.test` | Creates the challenge and reads the ranked list. |
   | Student | `dev-student@example.test` | Solves it. |
   | Hiring manager | `dev-hiring-manager@example.test` | Only if someone asks what a company sees. |

   Without the seeder: register a mentor by hand and expect to wait — a new
   mentor is `pending` until an admin approves, and an unverified email cannot
   sign in. Do not discover this in front of an audience.

2. **Start the app** and leave it running:

   ```powershell
   npm run dev
   ```

3. **Start the ranking service** in a second terminal. It refuses to start
   without `NVIDIA_API_KEY`, which is the correct behaviour and a bad surprise
   on stage. It also answers **503** to every request unless
   `RANKING_SERVICE_SECRET` is set here and matches the app's, so check both are
   in place before the room:

   ```powershell
   cd ranking-service; ./.venv312/Scripts/python.exe -m uvicorn main:app --port 8001
   ```

   On a machine that has never run this service, create that virtualenv with
   **CPython 3.12 specifically** — `pyautogen==0.2.35` has no distribution for
   3.13, so a venv built from a newer default interpreter cannot install the
   requirements at all:

   ```powershell
   cd ranking-service; py -3.12 -m venv .venv312; ./.venv312/Scripts/python.exe -m pip install -r requirements.txt
   ```

   Both variables belong in `ranking-service/.env` (never in a command you
   paste on a shared screen, and never in a commit).

4. **Two browser windows**, one signed in as the mentor, one as the student
   (use a private window for the second). Switching tabs is faster and calmer
   than signing in and out mid-demo.

5. **Have the solution on your clipboard** (below). Typing it live wastes a
   minute of the five and risks a typo you then have to debug in public.

---

## The demo (five minutes)

### 1. The mentor creates a challenge — 90 seconds

In the mentor window:

1. **Problem Statements** → **+ Add Challenge** → **Coding**.
2. Title: `Count distinct values`.
3. Statement: *Read a line of space-separated integers and print how many
   distinct values it holds.*
4. Sample case — input `4 4 7 1`, expected output `3`. This one the student can
   see.
5. Hidden case — input `9 9 9 9 9`, expected output `1`. Mark it hidden. Say out
   loud: **the student never sees this one, and it is the one that decides the
   score.**
6. Paste the solution under **Verify tests before publishing** → **Verify
   tests**. The panel answers *"All test cases pass. Ready to publish."*

   ```python
   print(len(set(input().split())))
   ```

   Worth saying: *TACET will not publish a challenge whose own answer key has
   not been executed. The model is never asked what the output should be.*

7. **Publish Challenge** → copy the **share link** (and note the eight-character
   code next to it).

### 2. The student solves it — 2 minutes

In the student window:

1. Open the share link (or enter the code).
2. Paste a **deliberately slower** solution — this is what makes the ranked list
   worth looking at:

   ```python
   values = input().split()
   seen = []
   for value in values:
       if value not in seen:
           seen.append(value)
   print(len(seen))
   ```

3. **Run** — the sample case passes, in about a second. Say: *that is real
   execution in a sandbox, not a guess.*
4. **Submit**. The student is told the result straight away: the pass rate
   against every case, hidden ones included. The AI ranking has not run yet, and
   the page says so — *"Ranking in progress — waiting in the queue."*

### 3. The mentor reads the ranked list — 90 seconds

Back in the mentor window, **Problem Statements** → the challenge →
**submissions**.

1. The list is ordered **correctness first**: what the sandbox proved, in tiers
   ("Passes all tests", "Passes most tests", and so on). The AI score only
   orders submissions inside one tier. Say why: *the panel once scored a program
   that crashes on empty input above one that merely has an off-by-one. The
   sandbox settles that, not the model.*
2. Open a submission: per-case results, the student's own code, the panel's
   rationale naming the quadratic scan.
3. **Download CSV** — rank, name, contact, pass rate, attempts, scores.

If a second student submits the fast solution, the two land in the same
correctness tier and the panel is what separates them. That is the demo's whole
argument in one screen, so submit a second solution beforehand if you have 30
seconds spare.

---

## If the ranking is slow

It will sometimes take 20 or 30 seconds, and once in a while longer. Nothing is
broken; say so plainly and keep moving:

> "Grading is instant — that is the sandbox, and the student already has their
> pass rate. What you are waiting on is the AI panel, which is a language model
> over the network. It is a queue on purpose: if the model is rate-limited or
> down, the submission waits and is retried, and no one's work is ever lost. The
> ranked list is already correct without it, because correctness comes first."

Then **do not stare at the screen**. Any of these fills the time honestly:

- Open **the student's own view** and show the same submission with a tier and a
  band ("AI 60-69") instead of a raw number. Explain why: three identical panel
  runs on the same ten submissions moved individual scores by up to 41 points,
  so a precise number would be false precision. Nobody argues about a band.
- Open the **skill profile** on the student's portfolio page: a radar built only
  from graded work, every axis opening to the solves behind it, and "not enough
  data yet" wherever there are fewer than three solves.
- Show the **similarity count** on a reviewer row and say what it is not: a
  count, never a verdict, never shown to a company, and it does not move
  anybody's rank.

Refresh the list once, calmly, and the score appears.

**If it is still not ranked after a minute**, the ranking service is down or
without a key. The demo survives this: the ranked list is already in the right
order, the status says "ranking in progress" rather than lying, and a reviewer
can press **Rank** again later. Say exactly that — it demonstrates the queue —
and move on to the next point rather than debugging live.

---

## What not to promise in the room

- **Judge0 has only ever been a test double here.** Every sandbox test runs
  against our own fake. If you are demoing on a host with a real Judge0, run one
  submission through it before the room, not during it.
- **Rust is wired but unproven end to end**; the two Rust problems are not
  seeded for exactly that reason.
- **No email leaves the machine** unless `RESEND_API_KEY` is set, so do not
  demonstrate a verification email on a seeded account.
- Pac-Man (spec 8) is post-pilot and does not exist.
