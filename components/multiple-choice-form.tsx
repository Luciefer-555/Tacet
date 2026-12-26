"use client"

import { useEffect, useState } from "react"

import { FocusLossWarning, useIntegrityLog } from "@/components/integrity-log"
import { QuizQuestions } from "@/components/quiz-questions"
import type { QuizQuestion } from "@/lib/multipleChoice"

type Sent = { answers: number[]; score: number }

const sentFrom = (submission: { answers?: number[]; correctnessScore?: number | null } | undefined): Sent | null =>
  submission?.answers?.length ? { answers: submission.answers, score: submission.correctnessScore ?? 0 } : null

/**
 * A student's one attempt at a multiple-choice challenge. After submitting they
 * see what they chose and how many were right, never which ones.
 */
export function MultipleChoiceForm({ problemId, quiz, closed }: { problemId: string; quiz: QuizQuestion[]; closed: boolean }) {
  const [answers, setAnswers] = useState<Array<number | null>>(() => quiz.map(() => null))
  const [sent, setSent] = useState<Sent | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const integrity = useIntegrityLog(!loading && !sent && !closed ? problemId : null)

  useEffect(() => {
    let active = true
    fetch("/api/submissions/mine")
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!active) return
        const own = data?.submissions?.find((row: { problemId?: { _id?: string } | string }) => String(typeof row.problemId === "object" ? row.problemId?._id : row.problemId) === problemId)
        setSent(sentFrom(own))
      })
      .catch(() => {})
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [problemId])

  async function submit() {
    if (busy || answers.some((answer) => answer === null)) return
    setBusy(true); setError("")
    try {
      const response = await fetch("/api/submissions/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ problemId, answers }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error ?? "Submission failed.")
      setSent(sentFrom(data.submission))
    } catch (err) { setError(err instanceof Error ? err.message : "Submission failed.") }
    finally { setBusy(false) }
  }

  if (loading) return <p className="text-sm text-zinc-400">Loading your attempt…</p>
  const unanswered = answers.filter((answer) => answer === null).length
  return (
    <div className="space-y-4">
      <FocusLossWarning show={integrity.warning} onDismiss={integrity.dismiss} />
      {sent && <p role="status" className="rounded border border-emerald-500/40 bg-emerald-950/50 p-3 text-emerald-100">Submitted. You answered {Math.round(sent.score * quiz.length)} of {quiz.length} correctly. Your choices are below.</p>}
      <QuizQuestions
        quiz={quiz}
        answers={sent ? sent.answers : answers}
        disabled={Boolean(sent) || closed}
        onChoose={sent ? undefined : (question, option) => { setError(""); setAnswers((current) => current.map((value, index) => (index === question ? option : value))) }}
      />
      {!sent && (
        <>
          <button type="button" disabled={busy || closed || unanswered > 0} onClick={() => void submit()} className="rounded-lg bg-indigo-600 px-5 py-3 font-semibold text-white hover:bg-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-300 disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Submitting…" : "Submit answers"}</button>
          <p className="text-xs text-zinc-400">You can submit once. {unanswered > 0 ? `${unanswered} left to answer.` : ""}</p>
        </>
      )}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    </div>
  )
}
