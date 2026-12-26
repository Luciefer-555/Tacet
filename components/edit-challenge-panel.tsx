"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { toLocalInput } from "@/lib/challengeSchedule"
import { isWorkspaceKind } from "@/lib/workspace"

type StdinCase = { input: string; expectedOutput: string; hidden: boolean }
type FunctionCaseText = { inputs: string; expectedOutput: string; hidden: boolean }

type Loaded = {
  title: string
  description: string
  timeLimit: string
  maxAttempts: string
  opensAt: string
  closesAt: string
  aiAssistant: boolean
  /** The kind of challenge decides this, not the owner. The server checks it again. */
  aiAssistantPermitted: boolean
  gradingMode: string
  templateKind: string
  testCases: StdinCase[]
  functionCases: FunctionCaseText[]
}

const fromLocalInput = (value: string) => (value ? new Date(value).toISOString() : null)

const inputClass = "w-full rounded border border-[#E8E2D9] bg-[#FAF7F2] px-2 py-1.5 text-xs text-[#1A1A1A]"

/**
 * Owner edit form for a published coding challenge. Saving changed test cases makes
 * existing submissions stale; the mentor can re-grade them here, in batches, until
 * none remain. Re-graded submissions that were ranked are marked for re-ranking.
 */
export function EditChallengePanel({ problemId, onSaved }: { problemId: string; onSaved: (title: string) => void }) {
  const [original, setOriginal] = useState<Loaded | null>(null)
  const [form, setForm] = useState<Loaded | null>(null)
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const [stale, setStale] = useState(0)
  const [regradeState, setRegradeState] = useState<"idle" | "running" | "done">("idle")
  const [status, setStatus] = useState("")

  useEffect(() => {
    let active = true
    void (async () => {
      const res = await fetch(`/api/problems/${problemId}`)
      const json = await res.json().catch(() => ({}))
      if (!active) return
      if (!res.ok) { setError(json.error ?? "Could not load the challenge."); return }
      const p = json.problem
      const loaded: Loaded = {
        title: p.title ?? "",
        description: p.description ?? "",
        timeLimit: p.timeLimit ? String(p.timeLimit) : "",
        maxAttempts: String(p.maxAttempts ?? 3),
        opensAt: toLocalInput(p.opensAt),
        closesAt: toLocalInput(p.closesAt),
        aiAssistant: Boolean(p.aiAssistant),
        aiAssistantPermitted: Boolean(p.aiAssistantPermitted),
        gradingMode: p.gradingMode ?? "stdin_stdout",
        templateKind: p.templateKind ?? "",
        testCases: (p.testCases ?? []).map((tc: any) => ({ input: tc.input ?? "", expectedOutput: tc.expectedOutput ?? "", hidden: Boolean(tc.hidden) })),
        functionCases: (p.functionTestCases ?? []).map((tc: any) => ({ inputs: JSON.stringify(tc.inputs ?? {}), expectedOutput: JSON.stringify(tc.expectedOutput ?? null), hidden: Boolean(tc.hidden) })),
      }
      setOriginal(loaded)
      setForm(loaded)
    })()
    return () => { active = false }
  }, [problemId])

  if (error && !form) return <p role="alert" className="text-xs text-red-700">{error}</p>
  if (!form || !original) return <p className="text-xs text-[#78716C]">Loading challenge…</p>
  const isFunction = form.gradingMode === "function_signature"
  // A project, DevOps or data science task records what each case prints from the stored solution.
  const recorded = isWorkspaceKind(form.templateKind)
  const caseName = !recorded ? "Input" : form.templateKind === "data_science" ? "Program input" : "Check script"

  async function save() {
    if (!form || !original) return
    setSaving(true); setError(""); setStatus("")
    try {
      const body: Record<string, unknown> = {}
      if (form.title !== original.title) body.title = form.title
      if (form.description !== original.description) body.description = form.description
      if (form.timeLimit !== original.timeLimit) body.timeLimit = form.timeLimit.trim() ? Number(form.timeLimit) : null
      if (form.maxAttempts !== original.maxAttempts) body.maxAttempts = Number(form.maxAttempts)
      if (form.opensAt !== original.opensAt) body.opensAt = fromLocalInput(form.opensAt)
      if (form.closesAt !== original.closesAt) body.closesAt = fromLocalInput(form.closesAt)
      if (form.aiAssistant !== original.aiAssistant) body.aiRound = { enabled: form.aiAssistant }
      if (!isFunction && JSON.stringify(form.testCases) !== JSON.stringify(original.testCases)) body.testCases = form.testCases
      if (isFunction && JSON.stringify(form.functionCases) !== JSON.stringify(original.functionCases)) {
        try {
          body.functionTestCases = form.functionCases.map((tc) => ({ inputs: JSON.parse(tc.inputs), expectedOutput: JSON.parse(tc.expectedOutput), hidden: tc.hidden }))
        } catch {
          throw new Error("Function test cases must be valid JSON.")
        }
      }
      if (Object.keys(body).length === 0) { setStatus("No changes to save."); return }
      const res = await fetch(`/api/problems/${problemId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? "Could not save the challenge.")
      setOriginal(form)
      setStale(json.testsChanged ? json.staleSubmissions ?? 0 : 0)
      setRegradeState("idle")
      setStatus("Saved.")
      onSaved(form.title)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the challenge.")
    } finally {
      setSaving(false)
    }
  }

  async function regrade() {
    setRegradeState("running"); setError("")
    let remaining = stale
    try {
      while (remaining > 0) {
        const res = await fetch(`/api/problems/${problemId}/regrade`, { method: "POST" })
        const json = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(json.error ?? "Re-grading failed.")
        remaining = json.remaining ?? 0
        setStatus(`Re-grading… ${remaining} left.`)
        // The shared code runner was busy: wait a moment before the next batch.
        if (json.busy && remaining > 0) await new Promise((resolve) => setTimeout(resolve, 3000))
      }
      setStale(0)
      setRegradeState("done")
      setStatus("Re-graded with the new tests. Rank submissions again to update AI scores.")
    } catch (err) {
      setRegradeState("idle")
      setError(err instanceof Error ? err.message : "Re-grading failed.")
    }
  }

  const update = (patch: Partial<Loaded>) => setForm({ ...form, ...patch })

  return (
    <section aria-label="Edit challenge" className="space-y-3 rounded-lg border border-[#E8E2D9] bg-white p-4 text-xs text-[#1A1A1A]">
      <label className="block">Title<input className={inputClass} value={form.title} onChange={(e) => update({ title: e.target.value })} /></label>
      <label className="block">Statement<textarea className={`${inputClass} min-h-24`} value={form.description} onChange={(e) => update({ description: e.target.value })} /></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">Time limit (minutes, blank for none)<input className={inputClass} type="number" min={1} value={form.timeLimit} onChange={(e) => update({ timeLimit: e.target.value })} /></label>
        <label className="block">Attempts per student<input className={inputClass} type="number" min={1} max={10} value={form.maxAttempts} onChange={(e) => update({ maxAttempts: e.target.value })} /></label>
        <label className="block">Opens at<input className={inputClass} type="datetime-local" value={form.opensAt} onChange={(e) => update({ opensAt: e.target.value })} /></label>
        <label className="block">Closes at<input className={inputClass} type="datetime-local" value={form.closesAt} onChange={(e) => update({ closesAt: e.target.value })} /></label>
      </div>

      {form.aiAssistantPermitted && (
        <div>
          <label className="flex items-center gap-2 font-medium">
            <input type="checkbox" checked={form.aiAssistant} onChange={(e) => update({ aiAssistant: e.target.checked })} aria-describedby={`assistant-help-${problemId}`} />
            Let students use an AI assistant
          </label>
          <p id={`assistant-help-${problemId}`} className="mt-1 text-[11px] text-[#78716C]">When it is on, students can ask it questions in the editor for part of the challenge, and you see every question.</p>
        </div>
      )}

      <fieldset className="space-y-2">
        <legend className="font-medium">{recorded ? "Checks" : "Test cases"}</legend>
        {recorded && <p className="text-[11px] text-[#78716C]">Saving a changed check runs your stored solution again to record what it prints.</p>}
        {(isFunction ? form.functionCases : form.testCases).map((tc, index) => (
          <div key={index} className={`grid gap-2 rounded border border-[#E8E2D9] p-2 ${recorded ? "sm:grid-cols-[1fr_auto_auto]" : "sm:grid-cols-[1fr_1fr_auto_auto]"}`}>
            <label>{isFunction ? "Inputs (JSON)" : caseName} {index + 1}
              <textarea className={`${inputClass} font-mono`} value={isFunction ? (tc as FunctionCaseText).inputs : (tc as StdinCase).input}
                onChange={(e) => isFunction
                  ? update({ functionCases: form.functionCases.map((c, i) => i === index ? { ...c, inputs: e.target.value } : c) })
                  : update({ testCases: form.testCases.map((c, i) => i === index ? { ...c, input: e.target.value } : c) })} />
            </label>
            {!recorded && <label>Expected output {index + 1}
              <textarea className={`${inputClass} font-mono`} value={tc.expectedOutput}
                onChange={(e) => isFunction
                  ? update({ functionCases: form.functionCases.map((c, i) => i === index ? { ...c, expectedOutput: e.target.value } : c) })
                  : update({ testCases: form.testCases.map((c, i) => i === index ? { ...c, expectedOutput: e.target.value } : c) })} />
            </label>}
            <label className="flex items-center gap-1 self-center"><input type="checkbox" checked={tc.hidden} disabled={form.templateKind === "data_science"}
              onChange={(e) => isFunction
                ? update({ functionCases: form.functionCases.map((c, i) => i === index ? { ...c, hidden: e.target.checked } : c) })
                : update({ testCases: form.testCases.map((c, i) => i === index ? { ...c, hidden: e.target.checked } : c) })} />Hidden</label>
            <Button type="button" size="sm" variant="ghost" className="self-center text-xs"
              disabled={(isFunction ? form.functionCases.length : form.testCases.length) <= 1}
              onClick={() => isFunction
                ? update({ functionCases: form.functionCases.filter((_, i) => i !== index) })
                : update({ testCases: form.testCases.filter((_, i) => i !== index) })}>Remove</Button>
          </div>
        ))}
        <Button type="button" size="sm" variant="outline" className="text-xs"
          onClick={() => isFunction
            ? update({ functionCases: [...form.functionCases, { inputs: "{}", expectedOutput: "null", hidden: true }] })
            : update({ testCases: [...form.testCases, { input: "", expectedOutput: "", hidden: true }] })}>Add test case</Button>
      </fieldset>

      {error && <p role="alert" className="text-red-700">{error}</p>}
      {status && <p role="status" className="text-[#57534E]">{status}</p>}
      {stale > 0 && regradeState !== "done" && (
        <div className="flex flex-wrap items-center gap-2 rounded border border-amber-200 bg-amber-50 p-2 text-amber-900">
          <span>Tests changed. Re-grade {stale} submission(s)?</span>
          <Button type="button" size="sm" disabled={regradeState === "running"} onClick={() => void regrade()} className="text-xs">
            {regradeState === "running" ? "Re-grading…" : "Re-grade now"}
          </Button>
        </div>
      )}
      <Button type="button" size="sm" disabled={saving} onClick={() => void save()} className="text-xs">{saving ? "Saving…" : "Save changes"}</Button>
    </section>
  )
}
