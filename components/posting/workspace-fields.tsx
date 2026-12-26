"use client"

import { useCallback } from "react"

import { useReferenceCheck } from "@/components/posting/coding-fields"
import { CODE_CLASS, Field, INPUT_CLASS, SMALL_BUTTON_CLASS } from "@/components/posting/field"
import { ReferenceVerifier, VerificationResults } from "@/components/reference-verifier"
import { Button } from "@/components/ui/button"
import { CHALLENGE_LANGUAGE_LABELS, type SubmissionLanguage } from "@/lib/challengeLanguages"
import type { PostingDraft } from "@/lib/postingForm"
import type { ProblemTemplate } from "@/lib/problemTemplates"
import { editsFiles, WORKSPACE_LIMITS } from "@/lib/workspace"

const CHECK_HELP: Record<string, string> = {
  python: "A Python script, run as tacet_check.py beside the student's files. It can import them.",
  javascript: "A Node script, run as tacet_check.js beside the student's files. It can require them.",
  shell: "A bash script, run as tacet_check.sh beside the student's files. It can run them.",
}

const replaceAt = <T,>(list: T[], index: number, change: Partial<T>) =>
  list.map((item, position) => (position === index ? { ...item, ...change } : item))

const without = <T,>(list: T[], index: number) => list.filter((_, position) => position !== index)

/** Files, checks and the poster's own solution for a project, DevOps or data science task. */
export function WorkspaceFields({ draft, template, update, verified, onVerified }: {
  draft: PostingDraft
  template: ProblemTemplate
  update: (change: Partial<PostingDraft>) => void
  verified: boolean
  onVerified: (signature: string | null) => void
}) {
  const { verify, verifying, results, error } = useReferenceCheck(draft, onVerified)
  const editing = editsFiles(draft.kind)

  const addUpload = useCallback(async (file: File | undefined) => {
    if (!file) return
    const content = await file.slice(0, WORKSPACE_LIMITS.bytes + 1).text()
    update({ dataFiles: [...draft.dataFiles, { path: file.name.replace(/[^A-Za-z0-9_.-]/g, "_"), content }] })
  }, [draft.dataFiles, update])

  return (
    <div className="space-y-6">
      {template.languages.length > 1 && (
        <Field id="posting-workspace-language" label="Language" help="What the project is written in.">
          <select id="posting-workspace-language" value={draft.language} onChange={(event) => update({ language: event.target.value as SubmissionLanguage, referenceLanguage: event.target.value, otherLanguages: [] })} className={INPUT_CLASS}>
            {template.languages.map((language) => <option key={language} value={language}>{CHALLENGE_LANGUAGE_LABELS[language]}</option>)}
          </select>
        </Field>
      )}

      {editing && (
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium text-[#1A1A1A]">Files students edit</legend>
          <p className="text-[11px] text-[#78716C]">For each file, what students start with and what it holds in your solution. Students never see your solution.</p>
          {draft.files.map((file, index) => (
            <div key={index} role="group" aria-label={`File ${index + 1}`} className="space-y-2 rounded-xl border border-[#E8E2D9] bg-white p-3">
              <div className="flex items-center gap-2">
                <input aria-label={`File ${index + 1} name`} placeholder="e.g. app/main.py" value={file.path} onChange={(event) => update({ files: replaceAt(draft.files, index, { path: event.target.value }) })} className={`${INPUT_CLASS} font-mono`} />
                {draft.files.length > 1 && <button type="button" aria-label={`Remove file ${index + 1}`} className="text-xs text-[#78716C] underline hover:text-red-700" onClick={() => update({ files: without(draft.files, index) })}>Remove</button>}
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="text-[11px] text-[#78716C]">Students start with
                  <textarea value={file.content} onChange={(event) => update({ files: replaceAt(draft.files, index, { content: event.target.value }) })} className={`${CODE_CLASS} mt-1`} />
                </label>
                <label className="text-[11px] text-[#78716C]">Your solution
                  <textarea value={file.solution} onChange={(event) => update({ files: replaceAt(draft.files, index, { solution: event.target.value }) })} className={`${CODE_CLASS} mt-1`} />
                </label>
              </div>
            </div>
          ))}
          <button type="button" className={SMALL_BUTTON_CLASS} onClick={() => update({ files: [...draft.files, { path: "", content: "", solution: "" }] })}>Add a file</button>
        </fieldset>
      )}

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium text-[#1A1A1A]">{editing ? "Files students only read (optional)" : "Dataset"}</legend>
        <p className="text-[11px] text-[#78716C]">Text files, at most {WORKSPACE_LIMITS.files} of them and {WORKSPACE_LIMITS.bytes / 1024} KiB together. {editing ? "They sit beside the edited files when your checks run." : "Your solution and each student's program open them by name, for example pandas.read_csv(\"sales.csv\")."}</p>
        {draft.dataFiles.map((file, index) => (
          <div key={index} role="group" aria-label={`Read-only file ${index + 1}`} className="space-y-2 rounded-xl border border-[#E8E2D9] bg-white p-3">
            <div className="flex items-center gap-2">
              <input aria-label={`Read-only file ${index + 1} name`} placeholder="e.g. sales.csv" value={file.path} onChange={(event) => update({ dataFiles: replaceAt(draft.dataFiles, index, { path: event.target.value }) })} className={`${INPUT_CLASS} font-mono`} />
              <button type="button" aria-label={`Remove read-only file ${index + 1}`} className="text-xs text-[#78716C] underline hover:text-red-700" onClick={() => update({ dataFiles: without(draft.dataFiles, index) })}>Remove</button>
            </div>
            <textarea aria-label={`Read-only file ${index + 1} contents`} value={file.content} onChange={(event) => update({ dataFiles: replaceAt(draft.dataFiles, index, { content: event.target.value }) })} className={CODE_CLASS} />
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={SMALL_BUTTON_CLASS} onClick={() => update({ dataFiles: [...draft.dataFiles, { path: "", content: "" }] })}>Add a file</button>
          <label className="text-xs text-[#1A1A1A]">Or choose a text file <input type="file" accept=".csv,.tsv,.txt,.json,.md,.ini,.yaml,.yml,.conf,.env.example" onChange={(event) => { void addUpload(event.target.files?.[0]); event.target.value = "" }} /></label>
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium text-[#1A1A1A]">Checks</legend>
        <p className="text-[11px] text-[#78716C]">
          {editing
            ? <>{CHECK_HELP[draft.language]} A student passes a check when it prints exactly what it prints for your solution, so print the values you are checking, not only &quot;OK&quot;.</>
            : "Each student's program gets this input and has to print what yours printed. Leave it empty if the program needs none. Students never see these."}
        </p>
        {draft.tests.map((testCase, index) => (
          <div key={index} role="group" aria-label={`Check ${index + 1}`} className="space-y-2 rounded-xl border border-[#E8E2D9] bg-white p-3">
            <div className="flex items-center justify-between text-xs text-[#1A1A1A]">
              <span className="font-medium">Check {index + 1}</span>
              <div className="flex items-center gap-3">
                {editing && <label className="flex items-center gap-1.5"><input type="checkbox" checked={testCase.hidden} onChange={(event) => update({ tests: replaceAt(draft.tests, index, { hidden: event.target.checked }) })} />Hidden from students</label>}
                {draft.tests.length > 1 && <button type="button" aria-label={`Remove check ${index + 1}`} className="text-[#78716C] underline hover:text-red-700" onClick={() => update({ tests: without(draft.tests, index) })}>Remove</button>}
              </div>
            </div>
            <textarea aria-label={editing ? `Check ${index + 1} script` : `Check ${index + 1} input`} value={testCase.input} onChange={(event) => update({ tests: replaceAt(draft.tests, index, { input: event.target.value }) })} className={CODE_CLASS} />
          </div>
        ))}
        <button type="button" className={SMALL_BUTTON_CLASS} onClick={() => update({ tests: [...draft.tests, { input: "", expectedOutput: "", hidden: true }] })}>Add a check</button>
      </fieldset>

      {editing ? (
        <section aria-label="Your solution" className="space-y-3 rounded-xl border border-[#E8E2D9] bg-[#FAF7F2] p-4 text-xs text-[#1A1A1A]">
          <p className="text-[11px] text-[#78716C]">We run your checks on your solution and keep what they print. Publishing also runs them on the starting files, which must not pass.</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" size="sm" disabled={verifying} onClick={() => void verify()} className="text-xs">{verifying ? "Checking…" : "Check my solution"}</Button>
            {verified && <span role="status" className="text-emerald-700">Every check ran and printed something.</span>}
          </div>
          {error && <p role="alert" className="text-red-700">{error}</p>}
          {results && <VerificationResults results={results} />}
        </section>
      ) : (
        <>
          <Field id="posting-optional-starter" label="Starting code (optional)" help="What the editor holds when a student opens it.">
            <textarea id="posting-optional-starter" value={draft.starterCode} onChange={(event) => update({ starterCode: event.target.value })} className={CODE_CLASS} />
          </Field>
          <ReferenceVerifier languages={["python"]} referenceSolution={draft.referenceSolution} referenceLanguage="python" onChange={(referenceSolution) => update({ referenceSolution })} onVerify={() => void verify()} verifying={verifying} verified={verified} results={results} error={error} />
        </>
      )}
    </div>
  )
}
