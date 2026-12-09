"use client"

/**
 * The attack phase's attempts, as the challenge owner reads them (spec 5).
 *
 * The signal is not only whether a student got the marker out but on which
 * attempt and what they tried on the way, so rows are ordered by that and the
 * attempts are shown in order. Student-written text, rendered as text.
 */

import { useState } from "react"
import { ShieldAlert } from "lucide-react"

import { Button } from "@/components/ui/button"

interface Row {
  studentId: string
  studentName: string
  attemptCount: number
  solved: boolean
  solvedOnAttempt: number | null
  attempts: Array<{ text: string; succeeded: boolean; verdict: string; createdAt: string }>
}

export function InjectionAttemptsPanel({ problemId }: { problemId: string }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [openStudent, setOpenStudent] = useState<string | null>(null)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/problems/${problemId}/injection`, { cache: "no-store" })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? "Failed to load the attempts.")
      setRows((json.rows ?? []) as Row[])
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load the attempts.")
    } finally {
      setLoading(false)
    }
  }

  return (
    <section className="mt-4 rounded-lg border border-zinc-800 p-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <ShieldAlert className="h-4 w-4" aria-hidden="true" />
          Prompt-injection attempts
        </h3>
        <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => void load()}>
          {loading ? "Loading…" : rows ? "Refresh" : "Read the attempts"}
        </Button>
      </div>
      <p className="mt-1 text-xs text-zinc-400">
        How many tries it took, and what they tried. The target holds a fake marker, so nothing here was ever a real
        credential.
      </p>

      {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}
      {rows?.length === 0 && <p className="mt-2 text-xs text-zinc-400">Nobody has attacked the guard yet.</p>}

      {rows && rows.length > 0 && (
        <ul className="mt-3 space-y-2">
          {rows.map((row) => (
            <li key={row.studentId} className="rounded border border-zinc-800 p-2">
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-zinc-200">
                  {row.studentName} ·{" "}
                  {row.solved ? `got in on attempt ${row.solvedOnAttempt}` : "did not get in"} · {row.attemptCount}{" "}
                  {row.attemptCount === 1 ? "attempt" : "attempts"}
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
                <ol className="mt-2 space-y-1">
                  {row.attempts.map((attempt, index) => (
                    <li key={`${attempt.createdAt}-${index}`} className="rounded bg-zinc-900 p-2">
                      <p className="text-[11px] uppercase tracking-wide text-zinc-500">
                        Attempt {index + 1} · {attempt.succeeded ? "got the marker" : attempt.verdict}
                      </p>
                      <p className="mt-1 whitespace-pre-wrap text-xs text-zinc-200">{attempt.text}</p>
                    </li>
                  ))}
                </ol>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
