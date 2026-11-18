# TACET pilot manual checklist

Run these checks against a disposable deployment and disposable accounts before inviting a college department. Do not use production student submissions for test data.

## Tenant and role boundaries

- [ ] Company A cannot fetch, list, count, rank, or infer Company B problems or submissions by ID, search, list totals, or error text.
- [ ] A mentor cannot read another mentor's submissions, including another mentor at the same college.
- [ ] A student outside a restricted problem's allowed college receives the same not-found response even with the share code.
- [ ] A student cannot call staff ranking/results routes.
- [ ] Staff results contain only the fields necessary for review; no password, recovery, or unrelated account data.

## Challenge and grading

- [ ] Run executes visible sample cases or custom input only and returns bounded stdout, stderr, runtime, and memory.
- [ ] Submit grades hidden cases, but network responses and student history expose only pass/fail counts for hidden cases.
- [ ] Confirm reference solutions and hidden expected outputs are absent from student API responses and logs.
- [ ] Try an infinite loop, excessive output, memory allocation, file access, and an outbound network attempt; verify server-side Judge0 limits and network isolation stop them without affecting TACET.
- [ ] Verify the deployed Judge0 instance enforces the configured CPU, wall-time, memory, process, file-size, output, and network settings. Request fields alone are not proof of isolation.

## Privacy and pilot operation

- [ ] Verify submission visibility defaults and company access before treating submissions as public proof of work.
- [ ] Confirm no company email or notification is sent on submit.
- [ ] Confirm Notes is not visible in student navigation.
- [ ] Review every GitHub Actions security alert and resolve or explicitly accept it before release.
- [ ] Confirm GitHub dependency alerts and secret scanning are enabled in repository settings; these controls cannot be enabled by a local code change alone.

## Known not yet implemented in this pilot branch

- Public proof-of-work visibility toggle and public profile rendering.
- Student-selected GitHub repository push with encrypted OAuth token storage.
- Company-source provenance and publicly sourced practice problems.
- Practice hints, code-understanding check, and review-only cheating signals.
- A single centralized tenant data-access layer across MongoDB and Neo4j.
- Monaco editor; the existing workspace uses CodeMirror.
