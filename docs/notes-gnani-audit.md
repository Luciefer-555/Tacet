# Notes Gnani dictation audit

**Scope:** read-only audit of the existing Notes dictation integration. This is not a rebuild or a second integration. Findings were checked against the current `chore/secrets-hardening` branch.

## Findings

| Area | Finding | Evidence |
|---|---|---|
| API key location | `GNANI_API_KEY` is read in the Node.js transcription route from `process.env`. It is used only as the upstream `X-API-Key-ID` header. Search of the application code found no client-side read, log statement, or response field containing the key. `lib/env.ts` only declares its optional server environment type. | `app/api/notes/transcribe/route.ts`; `lib/env.ts` |
| Example configuration | `.env.example` has `GNANI_API_KEY=` with no sample credential. | `.env.example` |
| Authentication and scope | Transcription requires an authenticated student, matching `GET/POST /api/notes` and `GET/PATCH/DELETE /api/notes/[noteId]`. Note CRUD scopes records by the session `userId`. Dictation is not tied to a particular note ID: it accepts audio and returns text without reading or changing a note, so there is no note-ownership check to apply to this endpoint. | `app/api/notes/transcribe/route.ts`; `app/api/notes/route.ts`; `app/api/notes/[noteId]/route.ts` |
| Rate limiting | **Gap found and fixed:** the transcription route now applies per-user and per-IP limits through the existing recovery limiter. Both limiter keys are SHA-256 digests, and bypass is limited to `NODE_ENV=test`. Over-limit requests receive HTTP 429 before audio parsing or provider calls. | `app/api/notes/transcribe/route.ts`; `lib/recoveryRateLimit.ts` |
| Audio limits and validation | The route caps the uploaded file at 15 MiB and derives a maximum 30-second duration from the WAV header. It accepts only the declared `audio/wav` type and checks RIFF/WAVE signatures and a non-empty data chunk. The editor also stops capture after 30 seconds. These checks are useful, but duration is inferred from the supplied WAV header rather than measured by a server-side decoder. The content-length check is an early optimization; actual file size is checked after multipart parsing. | `app/api/notes/transcribe/route.ts`; `components/notes-rich-editor.tsx` |
| Temporary audio | No temporary file is written. The request audio is held in memory as an `ArrayBuffer`/`Blob` for the upstream request, then eligible for garbage collection after the request. The browser stops microphone tracks and closes its `AudioContext` in cleanup paths. | `app/api/notes/transcribe/route.ts`; `components/notes-rich-editor.tsx` |
| Failed transcription and note text | A failed HTTP response, malformed payload, empty transcript, or thrown error sets a visible dictation error; no editor update occurs. On success, the editor inserts the transcript at the active cursor/selection. A successful insertion can replace selected text, which is normal editor behavior; a failed transcription cannot overwrite existing note text. | `components/notes-rich-editor.tsx` |
| Gnani API verification | The configured upstream endpoint, key-header name, model, language code, and response shape are hard-coded in the existing route. This audit did not send audio or make a real Gnani request, so current provider credentials, availability, and live API compatibility remain unverified. | `app/api/notes/transcribe/route.ts` |

## Fix scope

Implemented a per-user and per-IP rate limit to transcription, using hashed limiter keys and environment-configurable limits. The Notes editor, payload format, audio handling, and Gnani call behavior are otherwise unchanged. No second Gnani client was added, and the key remains server-only.

Settings: `NOTES_TRANSCRIPTION_RATE_LIMIT_WINDOW_MS` (default 15 minutes), `NOTES_TRANSCRIPTION_RATE_LIMIT_USER_MAX` (default 10 per window), and `NOTES_TRANSCRIPTION_RATE_LIMIT_IP_MAX` (default 60 per window). When either limit is exceeded, the route returns HTTP 429 with a generic retry-later message. These checks are skipped only when `NODE_ENV=test`.

## Verification limits

The supplied task permits only `npx tsc --noEmit` and `npm run build`. Do not run Playwright or call the real Gnani API. No audio validator was changed in this fix, so no validator-specific test was added. Any future tests of the provider boundary must mock the Gnani request and make no network call.
