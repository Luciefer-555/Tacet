"use client"

/**
 * Explain-your-code answers, as the challenge owner reads them (spec 3).
 *
 * The question and the student's own words are the point; the score is only a
 * hint about which to read first, and the wording says so. Read-only.
 */

import { useState } from "react"
import { MessageSquare } from "lucide-react"

import { Button } from "@/components/ui/button"

interface Row {
  studentId: string
  studentName: string
  score: number | null
  answers: Array<{ prompt: string; answer: string; score: number }>
}

export function ExplainAnswersPanel({ problemId }: { problemId: string }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [openStudent, setOpenStudent] = useState<string | null>(null)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/problems/${problemId}/explain`, { cache: "no-store" })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? "Failed to load the answers.")
      setRows((json.rows ?? []) as Row[])
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load the answers.")
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="rounded-xl border border-[#E8E2D9] bg-white px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-[#1A1A1A] font-sans">Explain your code</p>
          <p className="text-[11px] text-[#78716C] font-sans">
            Questions drawn from each student&apos;s own submitted program, answered once. Read the answers; the score
            only suggests where to start.
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={loading}
          onClick={() => void load()}
          className="rounded-full border-[#E8E2D9] text-xs px-4"
        >
          <MessageSquare className="h-3.5 w-3.5 mr-1.5" />
          {loading ? "Loading…" : rows ? "Reload" : "Read answers"}
        </Button>
      </div>

      {error && <p className="mt-3 text-xs text-red-700 font-sans">{error}</p>}

      {rows && (
        <div className="mt-3 space-y-2">
          {rows.length === 0 ? (
            <p className="text-xs text-[#78716C] font-sans">Nobody has answered yet.</p>
          ) : (
            rows.map((row) => (
              <div key={row.studentId} className="rounded-lg border border-[#E8E2D9] bg-[#FAF7F2] px-3 py-2">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs text-[#1A1A1A] font-sans truncate">
                    {row.studentName}
                    <span className="text-[#78716C]"> · {row.score ?? 0}/100</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setOpenStudent(openStudent === row.studentId ? null : row.studentId)}
                    className="shrink-0 rounded-full border border-[#E8E2D9] bg-white px-3 py-1 text-[11px] text-[#1A1A1A] hover:bg-[#F5F2EC]"
                  >
                    {openStudent === row.studentId ? "Hide" : "Read"}
                  </button>
                </div>

                {openStudent === row.studentId && (
                  <div className="mt-2 space-y-2">
                    {row.answers.map((entry, index) => (
                      <div key={index}>
                        <p className="text-[11px] text-[#78716C] font-sans">{entry.prompt}</p>
                        <p className="mt-1 whitespace-pre-wrap rounded-lg border border-[#E8E2D9] bg-white p-2 text-[11px] text-[#1A1A1A]">
                          {entry.answer || "(left blank)"}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  )
}
