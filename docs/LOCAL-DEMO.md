# Local demo

The whole app on your own machine, to click through by hand.

## Start it

From the repository root, after `npm ci`:

```powershell
npm run demo:local
```

It builds the app, starts a local MongoDB, the ranking service and the app, fills
in demo data the first time, then prints the address, the logins and the
challenge links. Leave the window open. Ctrl+C stops everything it started.

To run the last build again without rebuilding:

```powershell
npm run demo:local -- --skip-build
```

Address: **http://localhost:3200** (use `localhost`, not `127.0.0.1`).

It needs:

- `E2B_API_KEY` and `NVIDIA_API_KEY` in an env file. It looks in `.env.local`,
  `.env` and `ranking-service/.env`, in this checkout and then in the other git
  worktrees. It prints which file each came from, never the value.
- A Python with `ranking-service/requirements.txt` installed, in
  `ranking-service/.venv` of any worktree, or `python` on the path.

## Demo logins

These are throwaway logins for a database that exists only on this machine.

| Who | Profile ID | Password | Email |
| --- | --- | --- | --- |
| Admin | `tacet@ADM001` | `Demo-Admin-2027` | admin@demo.edu |
| Company (TACET) | `tacet@CMP001` | `Demo-Company-2027` | hiring@tacet.test |
| Mentor | `tacet@MEN001` | `Demo-Mentor-2027` | mentor@demo.edu |
| Student, has submitted | `tacet@STU001` | `Demo-Student-2027` | asha@demo.edu |
| Student, has submitted | `tacet@STU002` | `Demo-Student-2027` | bala@demo.edu |
| Student, nothing submitted | `tacet@STU003` | `Demo-Student-2027` | chitra@demo.edu |

TACET has five challenges, one of each enabled kind: coding, SQL, MongoDB, fix
the bug, and code review. Asha and Bala have submitted to the coding challenge
(ranked and released already) and to the fix-the-bug one (not ranked yet).

A student gets a company challenge by opening its link while logged in. The
links are printed at the end of the start-up output, and each challenge has
**Share Link** on the company's page.

Use a separate browser profile or a private window to be two people at once.

## Emails

No email is sent. Every verification link and Profile ID is printed in the
terminal, and the latest twenty messages are in `.tacet-demo/latest-emails.txt`
(git-ignored). Open the link from there.

The stand-in cannot run in production: it refuses to start when `NODE_ENV` is
`production`, and a production server refuses a mail sender that is not HTTPS.

## Click-through checklist

1. **Company signup, blocked on a Gmail address.** Log out. Go to Sign up, pick
   **Hiring Team**, use any `@gmail.com` address. It asks for your work email.
2. **Company signup with a work email.** Use something like `hr@acme.test`. Open
   the verification link from the terminal or the mail file, and note the Profile
   ID it shows.
3. **Approval.** Log in as the admin, open `/admin`, press **Approve** for the new
   company. Log in as that company.
4. **Logo and banner.** On the company page press **Edit profile**, choose a PNG
   or JPEG (up to 1 MB) for each, then **Save profile**. Without a logo the TACET
   logo is shown.
5. **Post a problem.** As the company, press **Create challenge**. Step 1: title,
   kind, description, tests and your solution, then **Check my solution**. Step 2:
   who and when. Step 3: review, then **Publish**.
6. **The AI-assisted option.** Do step 5 again with **Fix the bug** and tick
   **Let students use an AI assistant**. Open its Share Link as Chitra, press
   **Start stage 2 and open the assistant**, ask something, then **Start stage 3**
   to close it.
7. **A student solving.** As Chitra, open a challenge link. **Run** uses the
   visible tests, **Submit** uses them all. Try the SQL and MongoDB ones too.
8. **Integrity notes.** While solving, paste some code into the editor and switch
   to another tab and back. Submit. As the company, **Inspect Submissions**, then
   **Details**: the Integrity note counts both. It does not change the score.
9. **Ranking and release.** As TACET, **Inspect Submissions** on "Fix the bug: a
   retry schedule that ignores its cap", press **Rank submissions** (up to a few
   minutes), read the draft results, then **Release results**. Before release the
   students see no score.
10. **Explanation and quiz.** As Asha, open the coding challenge link ("Which
    ranks survived every run?"), **My Submissions**, write how your code works,
    **Send and get my questions**, then send your answers. It is offered once.
11. **Shortlisting and blind review.** As TACET, inspect the same challenge:
    candidates are "Candidate #1", "#2". Press **Shortlist** on one and their name
    appears.

## What does not work locally

- **Neo4j is off.** The log shows "Neo4j graph sync failed" on signup, posting
  and submitting. Nothing you see depends on it.
- **No email is sent** (see above).
- **The rank-sweep schedule does not run**, so a ranking cut off by stopping the
  demo is not retried by itself. Press **Retry ranking**.
- **It is not quite production.** The build is the production build, but the
  server runs with `NODE_ENV=test`, because production mode needs HTTPS, a real
  mail sender and Neo4j. Rate limits are kept on.
- **A test with empty expected output cannot be posted.** The app answers "The
  challenge could not be created". This happens outside the demo too. The demo's
  copy of the security problem leaves that one test out.
- Not tried in this demo: Pac-Man, hints, the prompt-injection round, password
  reset and mentor challenges.

## Spend

E2B sandboxes and model calls are real. A running count is printed
(`[spend] E2B sandboxes: 3/200`), and past the cap the demo refuses more. Caps are
per run: `DEMO_MAX_SANDBOXES` and `DEMO_MAX_MODEL_CALLS` (200 each).

## Data and reset

The database lives in `.tacet-demo/mongo` and survives restarts. It is never a
real database: the seed refuses anything but the demo database on `127.0.0.1`.
To start over, stop the demo, then:

```powershell
Remove-Item -Recurse -Force .tacet-demo
```

## Checking the demo data

With the demo running, in a second window:

```powershell
npm run demo:smoke
```

A browser logs in as each person and looks at the seeded data. It runs no code and
calls no model. Run it on freshly seeded data: it expects the five challenges and
nobody shortlisted.

## Settings

All optional: `DEMO_PORT` (3200), `DEMO_RANKING_PORT` (8210), `DEMO_MONGO_PORT`
(27391), `DEMO_ENV_FILES` (env files to read keys from, separated by `;`),
`DEMO_PYTHON` (path to the Python to use).
