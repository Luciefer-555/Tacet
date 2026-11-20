# TACET agent rules

Read `docs/README.md`, `docs/MEMORY.md`, and `docs/RULES.md` before work; then read the relevant architecture, design, or flow doc.

1. Never print, log, paste, or commit secrets, `.env*` contents, passwords, tokens, or connection strings. Refer to env vars by name only.
2. Do not rename MongoDB `seeby`, collections, Neo4j labels, connection strings, or `syncin.vercel.app` without an approved migration.
3. Authenticate and role/ownership-scope every API route. Never trust client-supplied identity, role, or ownership.
4. Keep answer keys and hidden tests `select: false`; expose them only to grading paths.
5. Do not trust LLM-provided expected output; execute the reference solution in the sandbox.
6. Ask before running any database-writing or destructive script. Read scripts before running them.
7. Required configuration has no hardcoded secret fallback; missing required variables must throw.
8. Do not commit fonts, `uploads/`, `.env*`, `node_modules`, `.next`, or scratch files.
9. Use TACET/Tacet branding; preserve intentional legacy names in `docs/MEMORY.md`.
10. Keep parsing both `syncin@` and `tacet@` profile prefixes. Use auth constants, not hardcoded names.
11. Validate server-side inputs, return correct API status codes, and handle expected UI errors.
12. Use existing Tailwind tokens and font roles; justify every new dependency.
13. Keep changes scoped. Check git status and diff stat before commits; never claim verification without evidence.
14. Run the relevant typecheck/build and real request or browser checks before calling work done.
15. Record durable discoveries in `docs/MEMORY.md`, decisions in `docs/DECISIONS.md`, and stop when asked.

## Code quality rules (apply to every task)
1. Before writing code, ask: does this need to exist, is it already in the repo, does the framework already do it? Reuse before you write.
2. Smallest correct change. One concern per commit. No new dependencies without asking me.
3. Security-critical code must be explicit, never shortened: auth checks, tenant and college scoping, access rules, sandbox limits, input validation. Every API route uses lib/access.ts and lib/scope.ts.
4. Validate all input with Zod. Never trust client-sent identity. Never log or print secrets, tokens or answer keys.
5. Performance: no queries inside loops, paginate list endpoints, index every filtered or sorted field, never fetch more fields than needed.
6. Every change ships with a test that fails without it. Run typecheck and tests before saying a task is done, and report real counts.
7. If unsure, say "unsure" and ask. Do not guess.
8. For any task that adds or changes code, use the TDD skill first, the code-review skill on your own diff before reporting done, and the debugging skill when something fails.
