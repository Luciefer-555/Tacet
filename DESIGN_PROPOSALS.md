# Design proposals

**Status:** proposals. Four of the open questions now have answers, recorded
below as **Decided**; what they called for is built and committed. The rest is
still proposal only and should not be built until the remaining questions have
answers.
**Written:** 10 December 2026, against `feat/seeded-variants` at step 8.
**Updated:** 10 December 2026, with the decisions in "Decisions taken" below.

Two things are proposed: a read-only dashboard for a college's placement
officer, and a data-consent screen with a privacy policy to stand behind it.
They are in that order on the page but not in importance: **the consent screen
is the one that cannot wait**, because the placement-officer dashboard shows a
third party data that no student has yet agreed to share with them.

### Decisions taken

| # | Decision | State |
|---|---|---|
| 1 | Remove the dead "Privacy Policy" text; add no real link until the policy exists | **Built** — `76ed232`, with a guard test |
| 2 | Retention: deletion on request, and automatically 12 months after last activity | **Built** — `fa0f496`, sweep is dry-run only and has been run against no database |
| 3 | Admit 18+ only; collect a date of birth to check, store only the result | **Built** — `1ea8bb7` |
| 4 | The privacy policy below is a DRAFT pending legal review, and is not published | Marked below |
| — | Retention period, minors, third-party disclosure, named contact | Answered in part; what is still open is listed under B |

What decision 2 means in practice, and is worth your eye: **deletion means the
row leaves a company's ranked list.** A shortlisted candidate who deletes their
account disappears from the list the company was working from. That is what
deleting a submission is, and the alternative — keeping the work under a
pseudonym — was not what you asked for.

What decision 3 means in practice: the signup form now asks for a date of
birth, uses it once, and does not store it. The account keeps only
`adultVerifiedAt`. Nobody can later re-derive an age from the record, which is
the point and also the cost.

---

## A. Placement-officer dashboard, read-only, one college

### What it is for

A placement officer at SVCE is accountable for the department's placement
numbers. Today they would have to ask a mentor to export a CSV per challenge
and add it up by hand. The dashboard answers the three questions they actually
have: who in my department is doing the work, what are they good at, and which
companies are looking here.

It is **read-only**. The officer cannot set work, cannot grade, cannot change a
score, cannot shortlist, and cannot message a student through it. Every
counter-argument to building this at all is really an argument about what it
shows, so the writes are not on the table.

### The new role

A fifth role, `placement_officer`, alongside `student`, `mentor`,
`hiring_manager` and `admin`. It needs its own role rather than reusing
`mentor`, because a mentor can create challenges, grade, see raw panel scores
and read a student's name on every row — all four of which this role must not
do.

Approval works like the other two gated roles: an admin approves a placement
officer before it sees anything, through the same `requireAuth` gate that
`lib/companyApproval.ts` added for companies. An officer is bound to exactly
one `collegeId`, set by the admin at approval time and **never** read from the
client, exactly as `companyId` is today.

Scoping goes in `lib/scope.ts` as a new branch of `submissionsVisibleTo` and
`problemsVisibleTo`, not as a new check in a route. One access layer. If the
proposal cannot be expressed in `lib/scope.ts` and `lib/access.ts`, that is a
signal the scoping is not actually well defined, and the right response is to
stop rather than to add a second check somewhere.

### What it shows

Four panels. Every number below is already computed somewhere in the codebase,
which is deliberate: this proposal adds a reader, not a new source of truth.

**1. Department activity.** Challenges started against submitted, the
correctness-tier distribution, and the drop-off, for this college only. This is
`lib/pilotMetrics.ts` with a `collegeId` filter. Counts only, no student rows.

**2. Skills across the cohort.** For each skill axis, how many students in the
department have graded evidence on it, as a count per tier band. Built from the
same per-axis evidence as the student skill profile (`lib/skillProfile.ts`),
aggregated so no individual is identifiable in it.

**3. Company interest in this college.** Which companies have set challenges
that target this college, how many students each one reached, and how many it
shortlisted. The company's name is shown — a company posting a challenge to a
college is doing so openly, and the placement officer is the college's own
representative. Nothing about which students, at this level.

**4. A named student list — the contested panel.** Name, tier band per
challenge, attempts used, and whether they have been shortlisted. **No raw
panel score, no panel rationale, no similarity flag, no code.** Raw scores stay
owner-only as decided in D-47; a similarity flag is a count for the problem's
owner and never a verdict, and an officer acting on one would make it a verdict.

### Risks, honestly

**This is a surveillance surface.** Panel 4 turns "I practised a challenge and
did badly" into something a member of staff can see, by name, next to a
tier. A student who knows that is a student who stops practising, which
destroys the only thing that makes the tier meaningful. This is the single
largest risk in the proposal and it is not solved by an access check.

Three mitigations, none sufficient alone:

- **Consent, per student, opt-in, revocable.** Proposal B. A student who has
  not opted in appears in panels 1 to 3 as a number and does not appear in
  panel 4 at all.
- **Practice is never shown.** Only submissions to a mentor's or a company's
  challenge appear anywhere. Open practice problems — which exist precisely so
  a student can be bad at something in private — are excluded from all four
  panels, including the counts.
- **The student sees what the officer sees.** A page on the student's own
  profile that says, in plain words, exactly which rows about them a placement
  officer can read. If we are not willing to show a student that page, we
  should not be building panel 4.

**A tier becomes a grade.** A tier is "passed most hidden tests", which is a
fact about one attempt at one problem. Shown in a staff dashboard next to a
name it will be read as an evaluation of the person, and will end up in a
conversation the student is not in. Partly answered by labelling: the panel
shows the tier's own sentence ("Passes most tests") rather than a number or a
letter, and shows attempts used beside it so a reader sees effort and not just
outcome.

**Scope creep into writes.** The first request after this ships will be "can
the officer nudge the students who have not started". That is a messaging
feature with its own consent question, and it should be refused as part of this
proposal rather than negotiated later.

**One college is not one department.** `collegeId` is the unit the codebase
has; the pilot is one department. An officer scoped to the college sees every
department in it. Either the pilot accepts that, or a department field has to
exist first — and inventing one now, before any real deployment, is how we end
up migrating it twice.

### What I need from you

1. **Is panel 4 in or out for the pilot?** My recommendation: **out.** Ship
   panels 1 to 3, which need no student consent because they are counts, prove
   the dashboard is useful, and add panel 4 only if a placement officer tells
   us the counts are not enough. The cost of being wrong in that direction is
   an officer asking for more; in the other direction it is a student who stops
   practising.
2. **Is a placement officer appointed by us or by the college?** It decides
   whether the admin approval screen is enough, or whether a college needs a
   way to nominate one and we need a way to verify them.
3. **College or department?** If the pilot needs department-level scoping, the
   field has to exist before this is built, not after.
4. **Who answers a student who disputes what the officer sees?** Not a feature
   question, a process one, and the page in proposal B has to name a real
   person or role.

---

## B. Data consent and a privacy policy

### Why this is first in importance

Right now the platform stores a student's name, email, phone number, college,
every line of code they submit, their hint use, their attempt history, their
panel scores and rationales, and their similarity comparisons against other
students' work. Companies read some of it. Mentors read more. The footer of
`app/signup/page.tsx` renders the words "Privacy Policy" as a `<span>` that
links to nothing, and no student has agreed to anything.

That is not a legal position I can defend for you and I am not a lawyer. It is
also the easiest thing on this list to fix badly — a checkbox that says "I
agree to the terms" is worse than nothing, because it manufactures a record of
consent to a document that does not exist.

### The consent screen

Shown once at signup, after the account form and before the account is usable,
and reachable afterwards from the profile at any time. Not a modal, not a
checkbox in a footer: a page the student scrolls through, in the same plain
language as the rest of the product.

**Three separate decisions, three separate switches.** Bundling them into one
"I agree" is the thing that makes consent meaningless.

| | What it covers | Default | Needed to use TACET? |
|---|---|---|---|
| **1. The platform itself** | Account, submissions, grading, the tier, the panel score and the hint history — everything needed to set, grade and rank work | On, and not optional | Yes. Without it there is no product, and the screen says so plainly rather than pretending it is a choice |
| **2. Companies** | A company whose challenge you submit to sees your work and your skills, and your name and email **only if it shortlists you** | **Off** | No |
| **3. Your college** | A placement officer at your college sees your name beside your tier for college and company challenges — never practice | **Off** | No |

Switch 2 deserves a note: it is already how the product behaves after step 8,
and that is the point. The screen is not asking for new permission, it is
telling the student the rule that already applies and letting them decline it
by not submitting to company challenges.

**Revocation has to mean something.** Turning switch 3 off removes the student
from the placement-officer list on the next request, the same way removing a
shortlist re-blinds a company immediately: every response is built from the
current flag, never from a cached copy. Turning switch 2 off cannot un-tell a
company what it already saw, and the screen must say exactly that rather than
implying otherwise.

**What the screen must not do.** No pre-ticked optional boxes. No "recommended"
beside a switch. No dark pattern where declining is a smaller, greyer button.
No bundling. No consent collected from a student under 18 without a separate
answer to the guardian question below.

### The privacy policy draft

> ## DRAFT — PENDING LEGAL REVIEW. NOT PUBLISHED.
>
> This is an outline of what the policy must cover, not a policy. It has not
> been reviewed by a lawyer and must not be published, linked, shown to a
> student, or referred to as existing until it has been. The interface
> currently names no privacy policy at all, which is deliberate (`76ed232`).
>
> Every `[NAME/CONTACT TO FILL]` below is a placeholder a human must replace.
>
> **Two things the policy must say plainly, in its own words, not in a footnote.**
>
> **Age is self-declared and is not verified.** TACET asks for a date of birth
> at registration, refuses anyone who enters a date under eighteen, and does
> not store the date. That is all it does. Nobody checks the date against any
> record, so a person under eighteen who enters a false date will be admitted,
> and TACET will not know. The policy must not describe this as age
> verification, age assurance, or a guarantee that users are adults. If the
> department needs real assurance, it has to come from the department's own
> enrolment records.
>
> **Deleting a submission removes it from any company's ranked list.** When a
> student deletes their account or their data is deleted after twelve months
> idle, their submissions are deleted too. A company that had ranked or
> shortlisted that student loses the row: the ranked list is shorter, the
> shortlist is shorter, and the company is not asked first. The policy must say
> this to the student, because it is the consequence they are choosing, and to
> the company, because it is the behaviour they must expect. What a company
> already saw or exported before the deletion cannot be recalled, and the
> policy must say that too.

Written in the same voice as the rest of the product and short enough that a
student reads it. Sections:

1. **What we collect, by name.** Account details, submissions and the code in
   them, run and attempt history, hint use, grading results, panel scores and
   rationales, similarity comparisons, and the technical fields that come with
   a request. Each with one line on why it exists.
2. **How we check age.** We ask for a date of birth, refuse a date under
   eighteen, and do not keep the date. **We do not verify it against anything.**
   A false date is accepted, and we will not know.
3. **Who sees what.** The four existing roles and the proposed fifth, each with
   what they can read — the table above, written out, including that a mentor
   sees names and raw panel scores on their own challenges and a company does
   not until it shortlists.
4. **What leaves the platform, and where.** Submitted code is sent to Judge0 to
   be run, and to NVIDIA's hosted model for ranking. **This is the disclosure
   most likely to surprise a student and it has to be unmissable**, including
   that the ranking provider is a third party outside the college and the
   country. Name the providers.
5. **What we do not do.** No selling, no advertising, no sharing with a company
   the student has not submitted to, no using submissions to train a model.
   Each of those is a commitment, so each needs your explicit agreement before
   it is written down.
6. **How long we keep it, and what deletion reaches.** **Decided.** A student's submissions and account
   are deleted when they ask, and automatically twelve months after their last
   activity — last login, last logout, or last submission, whichever is most
   recent. Deletion removes the account, its submissions, its unlocks, hints,
   AI rounds, explain sessions, test sessions and progress. It does not reach
   the append-only grading audit, where a student id survives with no account
   behind it; the policy must say so in these words rather than claim deletion
   reaches everything. It also removes the submission from any company's ranked
   list and shortlist, without asking that company, and it cannot recall what
   the company had already seen or exported. Data controller of record:
   `[NAME/CONTACT TO FILL]`.
7. **A student's rights.** See their own data, export it (the portfolio export
   already does much of this), correct it, withdraw consent for switches 2 and
   3, and delete the account — with a plain statement of what deletion does and
   does not reach.
8. **Who to contact.** `[NAME/CONTACT TO FILL]` at `[NAME/CONTACT TO FILL]`,
   answering within `[NAME/CONTACT TO FILL]` working days. A student who
   disputes what a placement officer can see writes to the same address. A
   policy with no human in it is not a policy, so these three placeholders
   block publication on their own.
9. **Security, without overclaiming.** What is actually true: passwords hashed,
   answer keys and hidden tests withheld by default, student code run in a
   sandbox with no network, every route authenticated and scoped. Not a word
   more, and nothing in the present tense that is only true after the Judge0
   deployment is real.

### Risks

**Writing a policy that describes an intention rather than the system.** Every
sentence has to be checkable against the code, and some of today's claims
would not survive: the fresh-clone check in `TACET_STATUS.md` records that
Judge0 has never actually run a student's code, so a sentence about sandbox
isolation describes a design and not an observed fact until a real Judge0 runs.

**Consent as theatre.** If switch 3 is off by default and the placement-officer
dashboard needs it, there will be pressure to default it on "for the pilot".
That pressure is the whole reason to write the default down now.

**Minors. Decided: 18+ only, and the gate is built (`1ea8bb7`).** Some
first-year students will be 17; India's DPDP Act treats a child's data
differently and requires verifiable guardian consent, which this platform has
no way to obtain. Registration now asks for a date of birth, refuses anyone
under eighteen before writing anything, and stores only `adultVerifiedAt` — not
the date. A refused registration leaves no record of the person refused.

The residual risk is honest and unsolved: **a 17-year-old who types a false
date gets in, and nothing here detects that.** This is an age gate, not age
verification, and the policy must not claim otherwise. If the department needs
real assurance, it has to come from the department's own enrolment records, not
from this form.

**Deletion is harder than it looks. Decided and built (`fa0f496`).** A
student's code sits inside a problem's submission history that a mentor has
graded and a company may have ranked. The decision was deletion, so the row
leaves the ranked list and the shortlist shrinks — visibly, not silently. The
append-only grading audit is the one thing deletion does not reach, and the
reason is recorded in code beside the exception rather than only here.

### What I need from you

1. **Does a lawyer read this before any of it is published?** **Still open,
   and now the blocking one.** My recommendation: yes, and before the pilot
   opens to real students, not after. Everything else here can be built and
   reviewed internally; this cannot. The draft is marked DRAFT — PENDING LEGAL
   REVIEW and is not published or linked anywhere.
2. ~~**Retention.**~~ **Answered: deletion on request, and twelve months after
   last activity.** Built; the sweep is dry-run by default and has been run
   against no database. Two things still need you: who runs the sweep and on
   what schedule, and whether a student is warned before an automatic deletion.
   My recommendation on the second is yes, by email, thirty days ahead.
3. ~~**The minor question.**~~ **Answered: 18+ only.** Built. Still open: this
   is a gate, not verification — a 17-year-old who types a false date gets in.
   Whether the department cross-checks its own enrolment records is yours to
   decide, and the policy must not claim more assurance than the form gives.
4. **The third-party disclosure.** Are you comfortable telling students plainly
   that their code is sent to NVIDIA's hosted model to be ranked? If not, the
   answer is to change the architecture, not to soften the sentence.
5. **Who is the named contact?** **Still open, and it blocks publication.**
   Four `[NAME/CONTACT TO FILL]` placeholders are waiting in the draft: the data
   controller, the contact name, the contact address, and the response time.
6. ~~**Does the dead "Privacy Policy" text in the signup footer get removed
   now?**~~ **Answered: removed (`76ed232`).** It was in the login footer too,
   which nobody had noticed. A guard test now fails if the interface names any
   document the product does not have.

---

## What I would do next, if it were my call

1. ~~Remove the dead "Privacy Policy" span.~~ **Done** (`76ed232`), in both
   footers.
2. **Get the lawyer question answered.** It gates the pilot and nothing else
   here gates on it, so it is now the first thing.
3. Build the consent screen with all three switches, switches 2 and 3 off by
   default — it is useful on its own and it is the precondition for anything
   involving a placement officer. Decisions 2 and 3 give it two things to say
   that are now true rather than aspirational: what deletion reaches, and that
   the date of birth is not kept.
4. Build placement-officer panels 1 to 3. No student consent needed, because
   they are counts.
5. Leave panel 4 unbuilt until a placement officer has used panels 1 to 3 and
   said what is missing.

Not built, and not to be built without a word from you: a UI for account
deletion. The route exists and is tested; nothing in the interface calls it
yet, because a delete button next to a student's work deserves its own
confirmation design rather than being slipped into a profile page.
