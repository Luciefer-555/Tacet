"use client"

import { useState } from "react"
import { CompanyByline } from "@/components/company-logo"
import { DbProblemEditor } from "@/components/db-problem-editor"
import { Button } from "@/components/ui/button"
import { CHALLENGE_UNAVAILABLE_MESSAGE } from "@/lib/challengeCopy"
import { retryGuidance } from "@/lib/retryGuidance"

export type DbChallenge = {
  _id: string
  title: string
  description: string
  difficulty: string
  dbType: "sql" | "mongodb"
  schemaDefinition: string
  locked?: boolean
  opensAt?: string | null
  closesAt?: string | null
  closed?: boolean
  companyName?: string | null
  companyLogoUrl?: string | null
}

type Status = { kind: "success" | "warning" | "error" | "info"; message: string } | null

/**
 * A SQL/Mongo challenge opened from its share link. Run previews the query
 * (SQL in the browser, Mongo on the server sandbox); Submit grades it once on the server.
 */
export function DbChallengeView({ problem, preview }: { problem: DbChallenge; preview: boolean }) {
  const [query, setQuery] = useState("")
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<Status>(null)

  async function submit() {
    if (preview || !query.trim()) return
    setBusy(true); setStatus(null)
    try {
      const response = await fetch("/api/db-submissions/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ problemId: problem._id, query: query.trim() }),
      })
      const data = await response.json().catch(() => ({}))
      // Busy is not broken: the student is told to wait, in our words.
      const wait = retryGuidance({ status: response.status, code: data.code, error: data.error })
      if (wait) {
        setStatus({ kind: "info", message: wait.message })
        return
      }
      if (!response.ok) {
        setStatus({ kind: "error", message: response.status === 404 ? CHALLENGE_UNAVAILABLE_MESSAGE : data.error ?? "Submission failed." })
        return
      }
      setStatus(data.submission?.passed
        ? { kind: "success", message: "Your query matches the expected result." }
        : { kind: "warning", message: `Your query ran but does not match the expected result.${data.submission?.error ? ` ${data.submission.error}` : ""}` })
    } catch {
      setStatus({ kind: "error", message: "Network error submitting your query." })
    } finally {
      setBusy(false)
    }
  }

  const statusClass = status?.kind === "success"
    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
    : status?.kind === "warning" ? "border-amber-200 bg-amber-50 text-amber-800"
    : status?.kind === "info" ? "border-blue-200 bg-blue-50 text-blue-800" : "border-red-200 bg-red-50 text-red-800"

  if (problem.locked) return <main className="min-h-screen bg-[#FAF7F2] text-[#1A1A1A]">
    <header className="flex h-14 items-center justify-between border-b border-[#E8E2D9] bg-white px-5">
      <a className="font-bold tracking-wide text-[#3F3FF3]" href="/problem-statements">TACET / CHALLENGE</a>
      <span className="text-xs text-[#78716C]">{problem.dbType === "sql" ? "SQL" : "MongoDB"} · {problem.difficulty}</span>
    </header>
    <div className="mx-auto max-w-5xl space-y-3 px-5 py-8">
      <h1 className="font-serif text-3xl font-bold italic">{problem.title}</h1>
      <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        This challenge has not opened yet{problem.opensAt ? `; it opens at ${new Date(problem.opensAt).toLocaleString()}` : ""}.
      </p>
    </div>
  </main>

  return <main className="min-h-screen bg-[#FAF7F2] text-[#1A1A1A]">
    <header className="flex h-14 items-center justify-between border-b border-[#E8E2D9] bg-white px-5">
      <a className="font-bold tracking-wide text-[#3F3FF3]" href="/problem-statements">TACET / CHALLENGE</a>
      <span className="text-xs text-[#78716C]">{problem.dbType === "sql" ? "SQL" : "MongoDB"} · {problem.difficulty}</span>
    </header>
    {preview && <aside role="status" aria-label="Student challenge preview" className="border-b border-indigo-200 bg-indigo-50 px-5 py-2 text-sm text-indigo-900">
      <span className="font-semibold">Preview as student.</span> Read-only; students write and submit their query here after opening the link.
    </aside>}
    {problem.closed && !preview && <p role="status" className="border-b border-amber-500/40 bg-amber-50 px-5 py-2 text-sm text-amber-900">This challenge closed{problem.closesAt ? ` at ${new Date(problem.closesAt).toLocaleString()}` : ""}. Run and Submit are no longer available.</p>}
    <div className="mx-auto max-w-5xl space-y-6 px-5 py-8">
      <section>
        <CompanyByline name={problem.companyName} url={problem.companyLogoUrl} className="mb-2 text-sm text-[#78716C]" />
        <h1 className="font-serif text-3xl font-bold italic">{problem.title}</h1>
        <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-[#44403C]">{problem.description}</p>
      </section>
      {preview
        ? <DbProblemEditor preview dbType={problem.dbType} schemaDefinition={problem.schemaDefinition} problemId={problem._id} value={query} onChange={setQuery} />
        : <>
          <DbProblemEditor dbType={problem.dbType} schemaDefinition={problem.schemaDefinition} problemId={problem._id} value={query} onChange={setQuery} disabled={problem.closed} />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" onClick={() => void submit()} disabled={busy || !query.trim() || problem.closed} className="rounded-full bg-[#3F3FF3] text-white hover:bg-indigo-700">{busy ? "Submitting…" : "Submit"}</Button>
            <p className="text-xs text-[#78716C]">You can submit once. Run previews your query first.</p>
          </div>
          {status && <p role="status" className={`rounded-xl border p-3 text-sm ${statusClass}`}>{status.message}</p>}
        </>}
    </div>
  </main>
}
