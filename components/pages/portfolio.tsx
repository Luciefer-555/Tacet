"use client"

import { useCallback, useEffect, useState } from "react"
import { useAuth } from "@/app/providers"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { AlertCircle, CheckCircle2, Download, FolderGit2 } from "lucide-react"
import { PORTFOLIO_HEADLINE_MAX } from "@/lib/portfolioLimits"
import { SkillProfileRadar } from "@/components/skill-profile-radar"

type Candidate = {
  submissionId: string
  title: string
  difficulty: string | null
  language: string | null
  passPercent: number | null
  attemptsUsed: number | null
  submittedAt: string | null
}

type PortfolioSettings = {
  enabled: boolean
  headline: string
  includedSubmissionIds: string[]
}

/**
 * The student's portfolio. Everything here is opt-in and download-only: the
 * export is a zip that lands in this browser, and TACET sends a solution to no
 * outside service. Pushing it to GitHub is the student's own `git push`.
 */
export default function PortfolioPage() {
  const { user, isLoading: authLoading } = useAuth()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [maxItems, setMaxItems] = useState(25)
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [settings, setSettings] = useState<PortfolioSettings>({
    enabled: false,
    headline: "",
    includedSubmissionIds: [],
  })

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/user/portfolio", { credentials: "include" })
      const data = await res.json()
      if (!res.ok || !data.success) {
        setError(data.error || "Could not load your portfolio.")
        return
      }
      setSettings(data.portfolio)
      setCandidates(data.candidates ?? [])
      setMaxItems(data.maxItems ?? 25)
    } catch {
      setError("Could not load your portfolio.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!authLoading && user?.role === "student") void load()
    else if (!authLoading) setLoading(false)
  }, [authLoading, user?.role, load])

  async function save(next: PortfolioSettings) {
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch("/api/user/portfolio", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        setError(data.error || "Could not save your portfolio.")
        return
      }
      setSettings(data.portfolio)
      setNotice("Saved.")
    } catch {
      setError("Could not save your portfolio.")
    } finally {
      setSaving(false)
    }
  }

  /** Build and download the repo. Nothing is sent anywhere; the file stays here. */
  async function exportRepo() {
    setExporting(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch("/api/user/portfolio/export", { method: "POST", credentials: "include" })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setError(data.error || "Could not build your export.")
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = url
      link.download = "tacet-portfolio.zip"
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
      setNotice("Downloaded. Unzip it, then `git init`, `git add .`, `git commit` and push it wherever you like.")
    } catch {
      setError("Could not build your export.")
    } finally {
      setExporting(false)
    }
  }

  function toggleItem(submissionId: string, checked: boolean) {
    const current = new Set(settings.includedSubmissionIds)
    if (checked) {
      if (current.size >= maxItems) {
        setError(`You can include at most ${maxItems} solutions.`)
        return
      }
      current.add(submissionId)
    } else {
      current.delete(submissionId)
    }
    void save({ ...settings, includedSubmissionIds: [...current] })
  }

  if (authLoading || loading) {
    return (
      <main className="mx-auto w-full max-w-4xl px-4 py-10 space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-32 w-full" />
      </main>
    )
  }

  if (!user || user.role !== "student") {
    return (
      <main className="mx-auto w-full max-w-4xl px-4 py-10">
        <Card className="p-6">
          <p className="text-sm text-muted-foreground">Sign in as a student to build a portfolio.</p>
        </Card>
      </main>
    )
  }

  const includedCount = settings.includedSubmissionIds.length

  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-10 space-y-6">
      <header className="space-y-2">
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <FolderGit2 className="h-6 w-6" aria-hidden="true" />
          Your portfolio
        </h1>
        <p className="text-sm text-muted-foreground">
          Pick the solutions you want to show. TACET builds a ready-to-push repository and
          downloads it to this device. Nothing is published and nothing is sent to GitHub for
          you — the push is yours to make.
        </p>
      </header>

      {/* The profile is the other half of what a company reads: the portfolio
          shows chosen work, this shows what the graded work adds up to. */}
      <Card className="p-4">
        <SkillProfileRadar />
      </Card>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div role="status" className="flex items-start gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      <Card className="space-y-4 p-6">
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-1">
            <Label htmlFor="portfolio-enabled">Portfolio on</Label>
            <p className="text-xs text-muted-foreground">
              Off by default. While it is off, no export can be built.
            </p>
          </div>
          <Switch
            id="portfolio-enabled"
            checked={settings.enabled}
            disabled={saving}
            onCheckedChange={(checked) => void save({ ...settings, enabled: checked })}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="portfolio-headline">One line about your work</Label>
          <Input
            id="portfolio-headline"
            value={settings.headline}
            maxLength={PORTFOLIO_HEADLINE_MAX}
            placeholder="Backend and data work"
            onChange={(event) => setSettings({ ...settings, headline: event.target.value })}
            onBlur={() => void save(settings)}
            disabled={saving}
          />
          <p className="text-xs text-muted-foreground">Goes at the top of the repository README.</p>
        </div>
      </Card>

      <Card className="space-y-4 p-6">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-medium">Solutions to include</h2>
          <Badge variant="secondary">
            {includedCount} of {maxItems}
          </Badge>
        </div>

        {candidates.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nothing to include yet. Solve a coding challenge and it will appear here.
          </p>
        ) : (
          <ul className="divide-y">
            {candidates.map((candidate) => {
              const checked = settings.includedSubmissionIds.includes(candidate.submissionId)
              return (
                <li key={candidate.submissionId} className="flex items-start gap-3 py-3">
                  <Checkbox
                    id={`include-${candidate.submissionId}`}
                    checked={checked}
                    disabled={saving}
                    onCheckedChange={(value) => toggleItem(candidate.submissionId, value === true)}
                  />
                  <div className="min-w-0 flex-1">
                    <Label htmlFor={`include-${candidate.submissionId}`} className="block truncate font-medium">
                      {candidate.title}
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      {candidate.language ?? "—"} ·{" "}
                      {typeof candidate.passPercent === "number"
                        ? `${candidate.passPercent}% of tests`
                        : "not graded"}{" "}
                      · {candidate.attemptsUsed ?? 1} {candidate.attemptsUsed === 1 ? "try" : "tries"}
                      {candidate.submittedAt ? ` · ${candidate.submittedAt.slice(0, 10)}` : ""}
                    </p>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void exportRepo()} disabled={exporting || !settings.enabled || includedCount === 0}>
          <Download className="mr-2 h-4 w-4" aria-hidden="true" />
          {exporting ? "Building…" : "Download repository"}
        </Button>
        <p className="text-xs text-muted-foreground">
          A zip with a README, a .gitignore and one folder per solution.
        </p>
      </div>
    </main>
  )
}
