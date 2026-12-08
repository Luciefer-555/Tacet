"use client"

/**
 * Similarity flagging, as a challenge owner sees it (spec 2).
 *
 * A list of pairs of students whose submissions look alike, and on request the
 * two programs side by side. It is deliberately read-only: there is no action
 * on a finding, because spec 2 says similarity never auto-rejects anybody. The
 * wording says so to the mentor too, so a high percentage is not mistaken for
 * a verdict.
 */

import { useState } from "react"
import { Users } from "lucide-react"

import { Button } from "@/components/ui/button"

interface Finding {
  similarityPercent: number
  students: Array<{ id: string; name: string; college: string | null }>
  submissionIds: [string, string]
}

interface Report {
  findings: Finding[]
  comparedSubmissions: number
  truncated: boolean
}

interface SideBySide {
  similarityPercent: number
  submissions: Array<{ id: string; studentName: string; language: string; code: string }>
}

export function SimilarityPanel({ problemId }: { problemId: string }) {
  const [report, setReport] = useState<Report | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [openPair, setOpenPair] = useState<string | null>(null)
  const [side, setSide] = useState<SideBySide | null>(null)
  const [sideLoading, setSideLoading] = useState(false)

  async function loadReport() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/problems/${problemId}/similarity`, { cache: "no-store" })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? "Failed to compare submissions.")
      setReport(json as Report)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to compare submissions.")
    } finally {
      setLoading(false)
    }
  }

  async function openSideBySide(finding: Finding) {
    const key = finding.submissionIds.join(",")
    if (openPair === key) {
      setOpenPair(null)
      setSide(null)
      return
    }
    setOpenPair(key)
    setSide(null)
    setSideLoading(true)
    try {
      const res = await fetch(`/api/problems/${problemId}/similarity?pair=${key}`, { cache: "no-store" })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? "Failed to load those submissions.")
      setSide(json as SideBySide)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load those submissions.")
      setOpenPair(null)
    } finally {
      setSideLoading(false)
    }
  }

  return (
    <div className="rounded-xl border border-[#E8E2D9] bg-white px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-[#1A1A1A] font-sans">Similar submissions</p>
          <p className="text-[11px] text-[#78716C] font-sans">
            Compared on code structure, so renaming and reformatting do not hide a copy. This flags pairs for you to
            read; it never rejects a submission or changes a score.
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={loading}
          onClick={loadReport}
          className="rounded-full border-[#E8E2D9] text-xs px-4"
        >
          <Users className="h-3.5 w-3.5 mr-1.5" />
          {loading ? "Comparing…" : report ? "Compare again" : "Compare submissions"}
        </Button>
      </div>

      {error && <p className="mt-3 text-xs text-red-700 font-sans">{error}</p>}

      {report && (
        <div className="mt-3 space-y-2">
          <p className="text-[11px] text-[#78716C] font-sans">
            {report.comparedSubmissions} submission(s) compared
            {report.truncated ? " (the newest were compared; the challenge has more)" : ""}.
          </p>

          {report.findings.length === 0 ? (
            <p className="text-xs text-[#78716C] font-sans">No pair stood out. Nothing to read.</p>
          ) : (
            report.findings.map((finding) => {
              const key = finding.submissionIds.join(",")
              return (
                <div key={key} className="rounded-lg border border-[#E8E2D9] bg-[#FAF7F2] px-3 py-2">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-xs text-[#1A1A1A] font-sans truncate">
                      {finding.students.map((student) => student.name).join(" and ")}
                      <span className="text-[#78716C]"> · {finding.similarityPercent}% alike</span>
                    </p>
                    <button
                      type="button"
                      onClick={() => void openSideBySide(finding)}
                      className="shrink-0 rounded-full border border-[#E8E2D9] bg-white px-3 py-1 text-[11px] text-[#1A1A1A] hover:bg-[#F5F2EC]"
                    >
                      {openPair === key ? "Hide" : "Read both"}
                    </button>
                  </div>

                  {openPair === key && (
                    <div className="mt-2">
                      {sideLoading && <p className="text-[11px] text-[#78716C] font-sans">Loading both programs…</p>}
                      {side && (
                        <div className="grid gap-2 sm:grid-cols-2">
                          {side.submissions.map((submission) => (
                            <div key={submission.id} className="min-w-0">
                              <p className="text-[11px] text-[#78716C] font-sans mb-1">
                                {submission.studentName} · {submission.language}
                              </p>
                              <pre className="max-h-80 overflow-auto rounded-lg border border-[#E8E2D9] bg-white p-2 text-[11px] leading-relaxed">
                                <code>{submission.code}</code>
                              </pre>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
      )}
    </div>
  )
}
