"use client"

/**
 * The AI-assisted round, as the student taking it sees it (spec 4).
 *
 * Three stages, forward only. The assistant appears in stage 2 and is gone in
 * stage 3 — but this panel is not what enforces that: the route refuses an ask
 * outside stage 2, so hiding the box is a courtesy, not the rule. It is mounted
 * beside the editor, and only when the challenge has the assistant on. Moving to
 * stage 3 is irreversible and the button says so before it is pressed.
 *
 * The assistant's replies are model output. They are rendered as plain text in
 * a <p>, never as markup.
 */

import { useEffect, useState } from "react"

interface Prompt {
  stage: number
  prompt: string
  response: string
  outcome?: string
  createdAt: string
}

interface Round {
  stage: number
  prompts: Prompt[]
}

const STAGE_LABELS: Record<number, string> = {
  1: "Stage 1 — on your own",
  2: "Stage 2 — with the assistant",
  3: "Stage 3 — assistant off",
}

const STAGE_HELP: Record<number, string> = {
  1: "Solve as much as you can by yourself. The assistant becomes available in stage 2.",
  2: "Ask the assistant about your own code. Every question and answer is recorded and your reviewer reads them.",
  3: "The assistant is switched off for the rest of this challenge. Finish the work yourself.",
}

export function AiRoundPanel({ problemId, code, language }: { problemId: string; code: string; language: string }) {
  const [round, setRound] = useState<Round | null>(null)
  const [draft, setDraft] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void fetch(`/api/ai-round/${problemId}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => { if (!cancelled && json?.round) setRound(json.round as Round) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [problemId])

  async function post(path: string, body: unknown, failure: string) {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/ai-round/${problemId}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? failure)
      if (json.round) setRound(json.round as Round)
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : failure)
      return false
    } finally {
      setBusy(false)
    }
  }

  if (!round) return null

  const canAsk = round.stage === 2

  return (
    <section aria-label="AI assistant" className="rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-zinc-100">
      <h2 className="text-sm font-semibold">{STAGE_LABELS[round.stage] ?? "AI-assisted round"}</h2>
      <p className="mt-1 text-xs text-zinc-400">{STAGE_HELP[round.stage] ?? ""}</p>

      {canAsk && (
        <div className="mt-3">
          <label htmlFor="ai-round-prompt" className="block text-xs text-zinc-300">
            Ask the assistant about your code
          </label>
          <textarea
            id="ai-round-prompt"
            rows={3}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            className="mt-1 w-full rounded border border-zinc-800 bg-zinc-900 p-2 text-xs text-zinc-100"
            placeholder="Why does my loop never finish?"
          />
          <button
            type="button"
            disabled={busy || draft.trim().length === 0}
            onClick={async () => {
              if (await post("/ask", { prompt: draft.trim(), code, language }, "The assistant could not answer.")) setDraft("")
            }}
            className="mt-2 rounded bg-indigo-600 px-3 py-2 text-xs font-medium text-white disabled:opacity-60"
          >
            {busy ? "Asking…" : "Ask"}
          </button>
        </div>
      )}

      {round.prompts.length > 0 && (
        <ol className="mt-3 space-y-2">
          {round.prompts.map((entry, index) => (
            <li key={`${entry.createdAt}-${index}`} className="rounded border border-zinc-800 p-2">
              <p className="text-xs text-zinc-300">You: {entry.prompt}</p>
              <p className="mt-1 whitespace-pre-wrap text-xs text-zinc-400">{entry.response ? `Assistant: ${entry.response}` : "The assistant did not answer this one."}</p>
            </li>
          ))}
        </ol>
      )}

      {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}

      {round.stage < 3 && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void post("/stage", { stage: round.stage + 1 }, "Could not change the stage.")}
          className="mt-3 rounded border border-zinc-700 px-3 py-2 text-xs text-zinc-200 disabled:opacity-60"
        >
          {round.stage === 1
            ? "Start stage 2 and open the assistant"
            : "Start stage 3 — this closes the assistant for good"}
        </button>
      )}
    </section>
  )
}
