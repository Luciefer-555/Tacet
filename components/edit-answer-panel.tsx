"use client"

import { useEffect, useState } from "react"

import { QuizFields } from "@/components/posting/quiz-fields"
import { RubricField } from "@/components/posting/rubric-field"
import { Button } from "@/components/ui/button"
import { toLocalInput } from "@/lib/challengeSchedule"
import type { DraftQuestion } from "@/lib/postingForm"
import type { AnswerKind } from "@/lib/problemTemplates"

type Loaded = { title: string; description: string; opensAt: string; closesAt: string; questions: DraftQuestion[]; rubric: string }

const inputClass = "w-full rounded border border-[#E8E2D9] bg-[#FAF7F2] px-2 py-1.5 text-xs text-[#1A1A1A]"
const fromLocalInput = (value: string) => (value ? new Date(value).toISOString() : null)

/**
 * Owner edit form for a challenge students answer (D-77). On multiple choice a
 * changed key re-marks every sheet on save; on a written answer a changed rubric
 * drops the advisory notes written against the old one.
 */
export function EditAnswerPanel({ problemId, kind, locked, onSaved }: { problemId: string; kind: AnswerKind; locked: boolean; onSaved: (title: string) => void }) {
  const [original, setOriginal] = useState<Loaded | null>(null)
  const [form, setForm] = useState<Loaded | null>(null)
  const [error, setError] = useState("")
  const [status, setStatus] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let active = true
    void (async () => {
      const res = await fetch(`/api/problems/${problemId}`)
      const json = await res.json().catch(() => ({}))
      if (!active) return
      if (!res.ok) { setError(json.error ?? "Could not load the challenge."); return }
      const loaded: Loaded = {
        title: json.problem.title ?? "",
        description: json.problem.description ?? "",
        opensAt: toLocalInput(json.problem.opensAt),
        closesAt: toLocalInput(json.problem.closesAt),
        questions: json.problem.questions ?? [],
        rubric: json.problem.rubric ?? "",
      }
      setOriginal(loaded)
      setForm(loaded)
    })()
    return () => { active = false }
  }, [problemId])

  if (error && !form) return <p role="alert" className="text-xs text-red-700">{error}</p>
  if (!form || !original) return <p className="text-xs text-[#78716C]">Loading challenge…</p>

  const update = (patch: Partial<Loaded>) => { setError(""); setStatus(""); setForm({ ...form, ...patch }) }

  async function save() {
    if (!form || !original) return
    const body: Record<string, unknown> = {}
    if (form.title !== original.title) body.title = form.title
    if (form.description !== original.description) body.description = form.description
    if (form.opensAt !== original.opensAt) body.opensAt = fromLocalInput(form.opensAt)
    if (form.closesAt !== original.closesAt) body.closesAt = fromLocalInput(form.closesAt)
    if (JSON.stringify(form.questions) !== JSON.stringify(original.questions)) body.questions = form.questions
    if (form.rubric !== original.rubric) body.rubric = form.rubric
    if (Object.keys(body).length === 0) { setStatus("No changes to save."); return }
    setSaving(true); setError(""); setStatus("")
    try {
      const res = await fetch(`/api/problems/${problemId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? "Could not save the challenge.")
      setOriginal(form)
      setStatus(json.remarked ? `Saved. ${json.remarked} submission(s) marked again with the new key.` : "Saved.")
      onSaved(form.title)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the challenge.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <section aria-label="Edit challenge" className="space-y-3 rounded-lg border border-[#E8E2D9] bg-white p-4 text-xs text-[#1A1A1A] [color-scheme:light]">
      <label className="block">Title<input className={inputClass} value={form.title} onChange={(e) => update({ title: e.target.value })} /></label>
      <label className="block">Statement<textarea className={`${inputClass} min-h-24`} value={form.description} onChange={(e) => update({ description: e.target.value })} /></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">Opens at<input className={inputClass} type="datetime-local" value={form.opensAt} onChange={(e) => update({ opensAt: e.target.value })} /></label>
        <label className="block">Closes at<input className={inputClass} type="datetime-local" value={form.closesAt} onChange={(e) => update({ closesAt: e.target.value })} /></label>
      </div>
      {kind === "written"
        ? <RubricField rubric={form.rubric} onChange={(rubric) => update({ rubric })} />
        : <>
            {locked && <p className="text-[#57534E]">Students have submitted, so you can correct wording and marks but not add or remove questions or options.</p>}
            <QuizFields questions={form.questions} onChange={(questions) => update({ questions })} locked={locked} />
          </>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {status && <p role="status" className="text-[#57534E]">{status}</p>}
      <Button type="button" size="sm" disabled={saving} onClick={() => void save()} className="text-xs">{saving ? "Saving…" : "Save changes"}</Button>
    </section>
  )
}
