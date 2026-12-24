"use client"

/**
 * The AI-assisted round's prompt log, as the challenge owner reads it (spec 4):
 * who asked, in which stage, what they asked and what came back.
 *
 * Every string here is written by a student or produced by a model, so it is
 * rendered as text in a <p> — no markdown, no HTML. The stage is shown next to
 * each exchange, because a question asked in stage 2 means something different
 * from the work the student did in stage 3.
 */

import { useState } from "react"
import { Bot } from "lucide-react"

import { Button } from "@/components/ui/button"

interface Row {
  studentId: string
  studentName: string
  stage: number
  promptCount: number
  prompts: Array<{ stage: number; prompt: string; response: string; outcome?: string; createdAt: string }>
}

export function AiPromptLogPanel({ problemId }: { problemId: string }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [openStudent, setOpenStudent] = useState<string | null>(null)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/problems/${problemId}/ai-round`, { cache: "no-store" })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? "Failed to load the prompt log.")
      setRows((json.rows ?? []) as Row[])
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load the prompt log.")
    } finally {
      setLoading(false)
    }
  }

  return (
    <section className="mt-4 rounded-lg border border-zinc-800 p-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Bot className="h-4 w-4" aria-hidden="true" />
          AI-assisted round
        </h3>
        <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => void load()}>
          {loading ? "Loading…" : rows ? "Refresh" : "Read the prompt log"}
        </Button>
      </div>
      <p className="mt-1 text-xs text-zinc-400">
        Every question a student asked the assistant, and every answer, with the stage it happened in. Questions the
        assistant failed to answer are listed too. Stage 3 is without the assistant.
      </p>

      {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}

      {rows?.length === 0 && <p className="mt-2 text-xs text-zinc-400">Nobody has used the assistant on this challenge.</p>}

      {rows && rows.length > 0 && (
        <ul className="mt-3 space-y-2">
          {rows.map((row) => (
            <li key={row.studentId} className="rounded border border-zinc-800 p-2">
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-zinc-200">
                  {row.studentName} · reached stage {row.stage} · {row.promptCount}{" "}
                  {row.promptCount === 1 ? "question" : "questions"}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setOpenStudent((current) => (current === row.studentId ? null : row.studentId))}
                >
                  {openStudent === row.studentId ? "Hide" : "Read"}
                </Button>
              </div>

              {openStudent === row.studentId && (
                <ol className="mt-2 space-y-2">
                  {row.prompts.map((entry, index) => (
                    <li key={`${entry.createdAt}-${index}`} className="rounded bg-zinc-900 p-2">
                      <p className="text-[11px] uppercase tracking-wide text-zinc-500">
                        Stage {entry.stage} · {new Date(entry.createdAt).toLocaleString()}
                      </p>
                      <p className="mt-1 whitespace-pre-wrap text-xs text-zinc-200">Asked: {entry.prompt}</p>
                      {entry.outcome === "failed" ? (
                        <p className="mt-1 text-xs text-amber-300">The assistant did not answer.</p>
                      ) : (
                        <p className="mt-1 whitespace-pre-wrap text-xs text-zinc-400">Answered: {entry.response}</p>
                      )}
                      {entry.outcome === "stage_changed" && (
                        <p className="mt-1 text-xs text-amber-300">The student had already moved on and was not shown this answer.</p>
                      )}
                    </li>
                  ))}
                  {row.prompts.length === 0 && <li className="text-xs text-zinc-400">No questions were asked.</li>}
                </ol>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
