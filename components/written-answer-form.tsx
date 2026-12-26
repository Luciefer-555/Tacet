"use client"

import { useEffect, useState } from "react"

import { FocusLossWarning, useIntegrityLog } from "@/components/integrity-log"
import { WRITTEN_LIMITS } from "@/lib/writtenAnswer"

/**
 * A student's one written answer. Nothing marks it: the company reads it.
 * Pasting is never blocked; only the fact of a paste is noted.
 */
export function WrittenAnswerForm({ problemId, closed }: { problemId: string; closed: boolean }) {
  const [text, setText] = useState("")
  const [sent, setSent] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const integrity = useIntegrityLog(!loading && sent === null && !closed ? problemId : null)

  useEffect(() => {
    let active = true
    fetch("/api/submissions/mine")
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!active) return
        const own = data?.submissions?.find((row: { problemId?: { _id?: string } | string }) => String(typeof row.problemId === "object" ? row.problemId?._id : row.problemId) === problemId)
        setSent(typeof own?.content === "string" ? own.content : null)
      })
      .catch(() => {})
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [problemId])

  async function submit() {
    if (busy || !text.trim()) return
    setBusy(true); setError("")
    try {
      const response = await fetch("/api/submissions/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ problemId, content: text }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error ?? "Submission failed.")
      setSent(data.submission?.content ?? text)
    } catch (err) { setError(err instanceof Error ? err.message : "Submission failed.") }
    finally { setBusy(false) }
  }

  if (loading) return <p className="text-sm text-zinc-400">Loading your answer…</p>
  if (sent !== null) {
    return (
      <div className="space-y-3">
        <p role="status" className="rounded border border-emerald-500/40 bg-emerald-950/50 p-3 text-emerald-100">Submitted. The company reads written answers itself.</p>
        <p className="whitespace-pre-wrap rounded-lg border border-zinc-700 bg-zinc-900 p-4 text-sm text-zinc-100">{sent}</p>
      </div>
    )
  }
  return (
    <div className="space-y-3">
      <FocusLossWarning show={integrity.warning} onDismiss={integrity.dismiss} />
      <label className="block space-y-2 text-sm font-medium" htmlFor="written-answer">Your answer
        <textarea id="written-answer" value={text} maxLength={WRITTEN_LIMITS.answerChars} disabled={closed} onPaste={integrity.onPaste} onChange={(event) => { setError(""); setText(event.target.value) }} className="min-h-56 w-full rounded-lg border border-zinc-700 bg-zinc-900 p-4 text-zinc-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400" />
      </label>
      <p className="text-xs text-zinc-400">{text.length.toLocaleString("en-IN")} of {WRITTEN_LIMITS.answerChars.toLocaleString("en-IN")} characters. You can submit once.</p>
      <button type="button" disabled={busy || closed || !text.trim()} onClick={() => void submit()} className="rounded-lg bg-indigo-600 px-5 py-3 font-semibold text-white hover:bg-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-300 disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Submitting…" : "Submit answer"}</button>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    </div>
  )
}
