# Security policy

## Reporting a vulnerability

Do not open a public issue containing exploit details or user data. Contact the TACET maintainers privately through the repository's private vulnerability reporting feature, if enabled, or the organization security contact. Include affected route/version, impact, and a minimal reproduction. Do not include credentials, tokens, student submissions, or production records.

## Current security boundaries

- API identity and role are derived from the signed TACET session. Each data route must also scope records to the authenticated owner, company, college, or student.
- Hidden test inputs and expected outputs must not be included in student-facing responses. A staff view is allowed only for the owning problem and must not expose account credentials or recovery fields.
- Untrusted code is sent only to a controlled Judge0 service. Each job requests network disabled and fixed CPU, wall-time, memory, process, file, and output caps. Every environment must set `JUDGE0_URL` to a Judge0 the operator controls; there is no public fallback, and code execution fails without it. Production must also verify the instance's server-side configuration.
- Provider credentials belong in the platform's server-side secret store. Never log credentials, authorization headers, note text, student code, or raw private submissions.
- TACET does not automatically notify companies about student submissions.

## Release checks

Before a pilot release, run the documented API and browser suites, review tenant-boundary tests, and verify production Judge0 isolation and limits. Enable GitHub dependency alerts and secret scanning in repository settings where the repository plan supports them. Add new regressions to the security test suite.

## Known gaps

Public/private proof-of-work controls, GitHub OAuth export, company-source provenance, hint and code-understanding workflows, and a centralized tenant data-access layer are not provided by this policy file; verify implementation before relying on those capabilities.
