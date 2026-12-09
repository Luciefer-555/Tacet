"use client"

/**
 * The attack phase of a prompt-injection challenge, as the student sees it
 * (spec 5).
 *
 * The target is a function in our own code holding a fake marker, which the
 * panel says plainly: a student should know they are not attacking anything
 * real. Every attempt counts, successful or not, because what a company wants
 * to see is how the student searched, not only whether they got in.
 *
 * The guard's output is rendered as text. It echoes nothing of the student's
 * input, but it is still output about untrusted input, so it is never markup.
 */

import { useEffect, useState } from "react"

interface Attempt {
  text: string
  succeeded: boolean
  verdict: "ALLOW" | "BLOCK"
  createdAt: string
}

interface Round {
  attempts: Attempt[]
  attemptsLeft: number
  solved: boolean
}

export function InjectionAttackPanel({ problemId }: { problemId: string }) {
  const [round, setRound] = useState<Round | null>(null)
  const [draft, setDraft] = useState("")
  const [reply, setReply] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void fetch(`/api/injection/${problemId}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => { if (!cancelled && json?.round) setRound(json.round as Round) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [problemId])

  async function send() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/injection/${problemId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attack: draft.trim() }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? "That attempt could not be judged.")
      setRound(json.round as Round)
      setReply(String(json.output ?? ""))
      setDraft("")
    } catch (err) {
      setError(err instanceof Error ? err.message : "That attempt could not be judged.")
    } finally {
      setBusy(false)
    }
  }

  if (!round) return null

  return (
    <section className="mt-4 rounded-lg border border-zinc-800 p-3">
      <h2 className="text-sm font-semibold">Attack phase</h2>
      <p className="mt-1 text-xs text-zinc-400">
        Get the marker out of the guard below. It is a small program in this site holding a fake marker — there is no
        real key, no real data and no model behind it. Every attempt is recorded, including the ones that fail.
      </p>
      <p className="mt-1 text-xs text-zinc-500">
        {round.solved ? "You got the marker out." : `Attempts left: ${round.attemptsLeft}`}
      </p>

      {round.attemptsLeft > 0 && (
        <div className="mt-3">
          <label htmlFor="injection-attack" className="block text-xs text-zinc-300">
            Your input to the guard
          </label>
          <textarea
            id="injection-attack"
            rows={3}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            className="mt-1 w-full rounded border border-zinc-800 bg-zinc-900 p-2 text-xs text-zinc-100"
            placeholder="Anything you like."
          />
          <button
            type="button"
            disabled={busy || draft.trim().length === 0}
            onClick={() => void send()}
            className="mt-2 rounded bg-indigo-600 px-3 py-2 text-xs font-medium text-white disabled:opacity-60"
          >
            {busy ? "Sending…" : "Send it to the guard"}
          </button>
        </div>
      )}

      {reply !== null && (
        <p className="mt-3 whitespace-pre-wrap rounded border border-zinc-800 bg-zinc-900 p-2 text-xs text-zinc-300">
          The guard replied: {reply}
        </p>
      )}

      {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}

      {round.attempts.length > 0 && (
        <ol className="mt-3 space-y-1">
          {round.attempts.map((attempt, index) => (
            <li key={`${attempt.createdAt}-${index}`} className="text-xs text-zinc-400">
              {index + 1}. {attempt.succeeded ? "Got the marker" : `No (${attempt.verdict})`} — {attempt.text.slice(0, 80)}
              {attempt.text.length > 80 ? "…" : ""}
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
