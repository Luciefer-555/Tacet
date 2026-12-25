"use client"

import { useCallback, useEffect, useState } from "react"
import { useAuth } from "@/app/providers"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { AlertCircle, CheckCircle2, ShieldCheck } from "lucide-react"
import type { PendingCompanyName } from "@/lib/companyProfileStore"

type Kind = "mentor" | "company"

type PendingRow = {
  id: string
  name: string
  email: string
  signedUpAt?: string
  collegeName?: string
  collegeId?: string
  companyId?: string
  companyName?: string | null
  emailVerified?: boolean
}

// Mirrors APPROVAL_REASON_MAX in lib/accountApproval.ts; the server enforces it.
const REASON_MAX = 500

const ENDPOINT: Record<Kind, string> = {
  mentor: "/api/admin/mentors",
  company: "/api/admin/companies",
}

/**
 * The admin's approval queue: mentors and companies waiting for a decision.
 * Every check happens on the server (requireAuth(['admin']) on each route);
 * this page only shows what the server returns and sends the admin's choice.
 */
export default function AdminApprovalsPage() {
  const { user, isLoading: authLoading } = useAuth()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [mentors, setMentors] = useState<PendingRow[]>([])
  const [companies, setCompanies] = useState<PendingRow[]>([])
  const [names, setNames] = useState<PendingCompanyName[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState<{ kind: Kind; id: string } | null>(null)
  const [reason, setReason] = useState("")

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [mentorRes, companyRes] = await Promise.all([
        fetch(ENDPOINT.mentor, { credentials: "include" }),
        fetch(ENDPOINT.company, { credentials: "include" }),
      ])
      const [mentorData, companyData] = await Promise.all([mentorRes.json(), companyRes.json()])
      if (!mentorRes.ok || !mentorData.success || !companyRes.ok || !companyData.success) {
        setError(mentorData.error || companyData.error || "Could not load the approval queue.")
        return
      }
      setMentors(mentorData.mentors ?? [])
      setCompanies(companyData.companies ?? [])
      setNames(companyData.names ?? [])
    } catch {
      setError("Could not load the approval queue.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!authLoading && user?.role === "admin") void load()
    else if (!authLoading) setLoading(false)
  }, [authLoading, user?.role, load])

  async function decide(kind: Kind, row: PendingRow, decision: "approve" | "reject", rejectReason?: string) {
    setBusyId(row.id)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`${ENDPOINT[kind]}/${row.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(decision === "reject" ? { decision, reason: rejectReason } : { decision }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        setError(data.error || "The decision was not saved.")
        return
      }
      const verb = decision === "approve" ? "Approved" : "Rejected"
      const mail = !data.changed
        ? " It was already in effect, so no email was sent."
        : data.emailSent
          ? " They have been emailed."
          : " The email could not be sent; tell them another way."
      setNotice(`${verb} ${row.name}.${mail}`)
      const remove = (rows: PendingRow[]) => rows.filter((item) => item.id !== row.id)
      if (kind === "mentor") setMentors(remove)
      else setCompanies(remove)
      setRejecting(null)
      setReason("")
    } catch {
      setError("The decision was not saved.")
    } finally {
      setBusyId(null)
    }
  }

  async function decideName(row: PendingCompanyName, decision: "approve" | "reject") {
    setBusyId(row.companyId)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/admin/company-names/${encodeURIComponent(row.companyId)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, name: row.pendingName }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        setError(data.error || "The decision was not saved.")
        return
      }
      setNotice(decision === "approve" ? `${row.name} is now shown as ${row.pendingName}.` : `${row.name} keeps its name.`)
      setNames((rows) => rows.filter((item) => item.companyId !== row.companyId))
    } catch {
      setError("The decision was not saved.")
    } finally {
      setBusyId(null)
    }
  }

  if (authLoading || loading) {
    return (
      <main className="mx-auto w-full max-w-4xl px-4 py-10 space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-32 w-full" />
      </main>
    )
  }

  if (!user || user.role !== "admin") {
    return (
      <main className="mx-auto w-full max-w-4xl px-4 py-10">
        <Card className="p-6">
          <p className="text-sm text-muted-foreground">This page is for TACET admins.</p>
        </Card>
      </main>
    )
  }

  function section(kind: Kind, title: string, rows: PendingRow[]) {
    return (
      <Card className="space-y-4 p-6">
        <h2 className="text-lg font-semibold">
          {title} <span className="text-sm font-normal text-muted-foreground">({rows.length})</span>
        </h2>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nobody is waiting.</p>
        ) : (
          <ul className="divide-y">
            {rows.map((row) => {
              const isRejecting = rejecting?.kind === kind && rejecting.id === row.id
              const busy = busyId === row.id
              const trimmed = reason.trim()
              return (
                <li key={row.id} className="space-y-3 py-4" data-testid={`pending-${kind}`}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium">{row.name}</p>
                      <p className="truncate text-sm text-muted-foreground">{row.email}</p>
                      <p className="text-xs text-muted-foreground">
                        {kind === "mentor"
                          ? [row.collegeName, row.collegeId].filter(Boolean).join(" · ")
                          : [row.companyName ?? "No company name", row.emailVerified ? "email verified" : "email not verified yet"].join(" · ")}
                        {row.signedUpAt ? ` · signed up ${new Date(row.signedUpAt).toLocaleDateString()}` : ""}
                      </p>
                    </div>
                    {!isRejecting && (
                      <div className="flex gap-2">
                        <Button size="sm" disabled={busy} onClick={() => void decide(kind, row, "approve")}>
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => {
                            setRejecting({ kind, id: row.id })
                            setReason("")
                          }}
                        >
                          Reject
                        </Button>
                      </div>
                    )}
                  </div>
                  {isRejecting && (
                    <div className="space-y-2">
                      <Label htmlFor={`reason-${row.id}`}>Reason (sent to {row.name} by email)</Label>
                      <Textarea
                        id={`reason-${row.id}`}
                        value={reason}
                        maxLength={REASON_MAX}
                        onChange={(event) => setReason(event.target.value)}
                        placeholder="For example: we could not find you on the department faculty list."
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground">{reason.length}/{REASON_MAX}</span>
                        <div className="flex gap-2">
                          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRejecting(null)}>
                            Cancel
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={busy || trimmed.length === 0}
                            onClick={() => void decide(kind, row, "reject", trimmed)}
                          >
                            Reject with reason
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </Card>
    )
  }

  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-10 space-y-6">
      <header className="space-y-2">
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <ShieldCheck className="h-6 w-6" aria-hidden="true" />
          Approvals
        </h1>
        <p className="text-sm text-muted-foreground">
          Mentors and companies cannot create challenges or see submissions until you approve them.
          Each decision emails the person and is kept in the audit trail. A verified work email shows that they can
          read mail at that domain, not that they work there: check the company yourself. A company you approve before
          its email is verified still cannot be used until it is.
        </p>
      </header>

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

      {section("mentor", "Mentors", mentors)}
      {section("company", "Companies", companies)}

      <Card className="space-y-4 p-6">
        <h2 className="text-lg font-semibold">
          New company names <span className="text-sm font-normal text-muted-foreground">({names.length})</span>
        </h2>
        {names.length === 0 ? (
          <p className="text-sm text-muted-foreground">No company is waiting for a new name.</p>
        ) : (
          <ul className="divide-y">
            {names.map((row) => (
              <li key={row.companyId} className="flex flex-wrap items-start justify-between gap-3 py-4" data-testid="pending-name">
                <div className="min-w-0">
                  <p className="break-words font-medium">{row.pendingName}</p>
                  <p className="break-words text-sm text-muted-foreground">Students see “{row.name}” until you approve this.</p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" disabled={busyId === row.companyId} onClick={() => void decideName(row, "approve")}>Approve</Button>
                  <Button size="sm" variant="outline" disabled={busyId === row.companyId} onClick={() => void decideName(row, "reject")}>Keep the old name</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </main>
  )
}
