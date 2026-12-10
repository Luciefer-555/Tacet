"use client"

/**
 * Explain-your-code, as the student answering sees it (spec 3).
 *
 * The questions come from the program they submitted, so there is nothing to
 * show until they have submitted. One sitting: once answered, the answers and
 * the score are read-only, and the panel says so before they send.
 */

import { useEffect, useState } from "react"

interface Question {
  id: string
  prompt: string
  line: number
}

interface Round {
  status: "unavailable" | "open" | "answered"
  questions: Question[]
  answers: Array<{ questionId: string; answer: string }>
  score: number | null
}

export function ExplainYourCodePanel({ problemId }: { problemId: string }) {
  const [round, setRound] = useState<Round | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void fetch(`/api/explain/${problemId}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => { if (!cancelled && json?.round) setRound(json.round as Round) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [problemId])

  async function send() {
    if (!round) return
    setSending(true)
    setError(null)
    try {
      const res = await fetch(`/api/explain/${problemId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          answers: round.questions.map((question) => ({ questionId: question.id, answer: drafts[question.id] ?? "" })),
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? "Failed to save your answers.")
      setRound(json.round as Round)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save your answers.")
    } finally {
      setSending(false)
    }
  }

  if (!round || round.status === "unavailable") return null

  const answered = round.status === "answered"
  const stored = new Map(round.answers.map((entry) => [entry.questionId, entry.answer]))

  return (
    <section className="mt-4 rounded-lg border border-zinc-800 p-3">
      <h2 className="text-sm font-semibold">Explain your code</h2>
      <p className="mt-1 text-xs text-zinc-400">
        {answered
          ? `Answered. Your explanation scored ${round.score ?? 0} out of 100, and your reviewer reads what you wrote.`
          : "These questions are about the solution you submitted. You answer them once, so write them out properly; your reviewer reads your answers."}
      </p>

      <div className="mt-3 space-y-3">
        {round.questions.map((question) => (
          <div key={question.id}>
            <label htmlFor={`explain-${question.id}`} className="block text-xs text-zinc-300">
              {question.prompt}
            </label>
            <textarea
              id={`explain-${question.id}`}
              rows={3}
              readOnly={answered}
              value={answered ? stored.get(question.id) ?? "" : drafts[question.id] ?? ""}
              onChange={(event) => setDrafts((current) => ({ ...current, [question.id]: event.target.value }))}
              className="mt-1 w-full rounded border border-zinc-800 bg-zinc-900 p-2 text-xs text-zinc-100 read-only:text-zinc-400"
              placeholder="In your own words."
            />
          </div>
        ))}
      </div>

      {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}

      {!answered && (
        <button
          type="button"
          disabled={sending}
          onClick={() => void send()}
          className="mt-3 rounded bg-indigo-600 px-3 py-2 text-xs font-medium text-white disabled:opacity-60"
        >
          {sending ? "Saving…" : "Send my answers (once)"}
        </button>
      )}
    </section>
  )
}
