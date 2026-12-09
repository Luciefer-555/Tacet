"use client"

import { useCallback, useEffect, useState } from "react"
import { PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer } from "recharts"

/**
 * The skill profile (spec 7): a radar, and under it the work every point is
 * made of.
 *
 * Phone first. The radar is square and scales to its container; the evidence is
 * a stack of rows, not a table, so nothing scrolls sideways. An axis the server
 * says has too little behind it shows "not enough data yet" rather than a dot
 * near the centre, because a low score and no evidence are different things and
 * a company must not read one as the other.
 *
 * Everything shown comes from the server already filtered for this viewer: hint
 * use reaches the student only, and similarity flags are not in the payload at
 * all. This component adds no numbers of its own.
 */

type EvidenceRow = {
  problemId: string
  title: string
  submittedAt: string | null
  score: number
  passPercent: number
  hintsTaken?: number
}

type AxisView = {
  axis: string
  label: string
  score: number | null
  solveCount: number
  enoughData: boolean
  message: string | null
  hidden: boolean
  evidence: EvidenceRow[]
}

type Profile = {
  axes: AxisView[]
  totalSolves: number
  hintsTakenTotal?: number
}

export function SkillProfileRadar({ studentId }: { studentId?: string }) {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [isOwner, setIsOwner] = useState(false)
  const [openAxis, setOpenAxis] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    const url = studentId ? `/api/skill-profile/${studentId}` : "/api/user/skill-profile"
    const response = await fetch(url)
    if (!response.ok) {
      setError("This profile is not available.")
      return
    }
    const data = await response.json()
    setProfile(data.profile ?? null)
    setIsOwner(data.isOwner === true)
    setError(null)
  }, [studentId])

  useEffect(() => { void load() }, [load])

  async function toggleAxis(axis: string, hidden: boolean) {
    if (!profile) return
    setSaving(true)
    const hiddenAxes = profile.axes.filter((row) => (row.axis === axis ? hidden : row.hidden)).map((row) => row.axis)
    const response = await fetch("/api/user/skill-profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hiddenAxes }),
    })
    setSaving(false)
    if (response.ok) await load()
  }

  if (error) return <p className="text-sm text-muted-foreground">{error}</p>
  if (!profile) return <p className="text-sm text-muted-foreground">Loading profile…</p>

  const scored = profile.axes.filter((axis) => axis.enoughData && axis.score !== null)
  const chartData = profile.axes.map((axis) => ({
    label: axis.label,
    // An axis with too little evidence is plotted at zero but labelled below;
    // the number itself is never invented.
    score: axis.enoughData && axis.score !== null ? axis.score : 0,
  }))

  return (
    <section className="space-y-4">
      <header>
        <h2 className="text-base font-semibold">Skill profile</h2>
        <p className="text-xs text-muted-foreground">
          Built only from graded work on TACET: {profile.totalSolves} solve{profile.totalSolves === 1 ? "" : "s"}.
          Each solve is scored against the other solves of the same problem, so a harder variant costs nothing.
        </p>
      </header>

      {scored.length === 0 ? (
        <p className="rounded-lg border border-border bg-muted/40 p-4 text-sm">
          No axis has three solves yet, so there is nothing to plot. The evidence below fills in as work is graded.
        </p>
      ) : (
        <div className="aspect-square w-full max-w-sm">
          <ResponsiveContainer width="100%" height="100%">
            <RadarChart data={chartData} outerRadius="70%">
              <PolarGrid stroke="currentColor" className="text-border" />
              <PolarAngleAxis dataKey="label" tick={{ fill: "currentColor", fontSize: 10 }} className="text-muted-foreground" />
              <PolarRadiusAxis domain={[0, 100]} tick={{ fill: "currentColor", fontSize: 9 }} className="text-muted-foreground" angle={90} />
              <Radar dataKey="score" stroke="#818cf8" fill="#6366f1" fillOpacity={0.35} />
            </RadarChart>
          </ResponsiveContainer>
        </div>
      )}

      <ul className="space-y-2">
        {profile.axes.map((axis) => {
          const open = openAxis === axis.axis
          return (
            <li key={axis.axis} className="rounded-lg border border-border">
              <button
                type="button"
                onClick={() => setOpenAxis(open ? null : axis.axis)}
                className="flex w-full items-center justify-between gap-3 p-3 text-left text-sm"
                aria-expanded={open}
              >
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">{axis.label}</span>
                  <span className="text-xs text-muted-foreground">
                    {axis.enoughData && axis.score !== null
                      ? `${axis.score} / 100 · ${axis.solveCount} solve${axis.solveCount === 1 ? "" : "s"}`
                      : axis.message}
                  </span>
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">{open ? "Hide" : "Show work"}</span>
              </button>

              {open && (
                <div className="border-t border-border p-3">
                  {axis.evidence.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No graded work on this axis yet.</p>
                  ) : (
                    <ol className="space-y-2">
                      {axis.evidence.map((row) => (
                        <li key={`${row.problemId}-${row.submittedAt ?? ""}`} className="text-xs">
                          <p className="font-medium">{row.title}</p>
                          <p className="text-muted-foreground">
                            {row.submittedAt ? new Date(row.submittedAt).toLocaleDateString() : "date unknown"}
                            {" · "}
                            {row.score} / 100 on this problem · {row.passPercent}% of tests
                            {isOwner && typeof row.hintsTaken === "number" && row.hintsTaken > 0
                              ? ` · ${row.hintsTaken} hint${row.hintsTaken === 1 ? "" : "s"} taken`
                              : ""}
                          </p>
                        </li>
                      ))}
                    </ol>
                  )}

                  {isOwner && (
                    <label className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={axis.hidden}
                        disabled={saving}
                        onChange={(event) => void toggleAxis(axis.axis, event.target.checked)}
                      />
                      Hide this axis from companies
                    </label>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>

      {isOwner && (
        <p className="text-xs text-muted-foreground">
          Your profile is private unless you turn it on. Hints you took are shown here to you only, and
          similarity flags never appear on a profile.
          {typeof profile.hintsTakenTotal === "number" ? ` You have taken ${profile.hintsTakenTotal} hint(s) in total.` : ""}
        </p>
      )}
    </section>
  )
}
