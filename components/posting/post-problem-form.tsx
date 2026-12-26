"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"

import { useAuth } from "@/app/providers"
import { CodingAdvancedFields, CodingFields } from "@/components/posting/coding-fields"
import { Field, INPUT_CLASS } from "@/components/posting/field"
import { QueryAdvancedFields, QueryFields } from "@/components/posting/query-fields"
import { QuizFields } from "@/components/posting/quiz-fields"
import { RubricField } from "@/components/posting/rubric-field"
import { StudentPreview } from "@/components/posting/student-preview"
import { WorkspaceFields } from "@/components/posting/workspace-fields"
import { Button } from "@/components/ui/button"
import {
  buildCreateRequest,
  chooseTemplate,
  detailsProblem,
  newDraft,
  previewOf,
  retitle,
  scheduleProblem,
  summaryLines,
  verifySignature,
  type PosterContext,
  type PostingDraft,
} from "@/lib/postingForm"
import { availableTemplates, UNAVAILABLE_OPTIONS, type ProblemTemplate, type TemplateKind } from "@/lib/problemTemplates"
import { isWorkspaceKind } from "@/lib/workspace"
import { MAX_ATTEMPTS_CEILING } from "@/lib/submissionAttempts"

const STEPS = ["The problem", "Who and when", "Review"] as const

type College = { id: string; name: string }

/** Post a challenge in three steps. What it may offer comes from lib/problemTemplates. */
export function PostProblemForm({ onCreated, onInspectProblem, isMentor = false }: {
  onCreated: (problemId: string) => void
  onInspectProblem?: (problemId: string) => void
  isMentor?: boolean
}) {
  const noun = isMentor ? "Challenge" : "Problem"
  const { pilotMode } = useAuth()
  // The pilot lets mentors post coding challenges only (lib/pilotMode.ts refuses the rest).
  const templates = availableTemplates({ codingOnly: Boolean(isMentor && pilotMode) })

  const [draft, setDraft] = useState<PostingDraft>(newDraft)
  const [templateChosen, setTemplateChosen] = useState(false)
  const [verifiedSignature, setVerifiedSignature] = useState<string | null>(null)
  const [step, setStep] = useState(0)
  const [error, setError] = useState("")
  const [publishing, setPublishing] = useState(false)
  const [createdId, setCreatedId] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [colleges, setColleges] = useState<College[]>([])
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (isMentor) return
    fetch("/api/colleges")
      .then((response) => (response.ok ? response.json() : null))
      .then((json) => setColleges(json?.colleges ?? []))
      .catch(() => setColleges([]))
  }, [isMentor])

  const template = templates.find((option) => option.kind === draft.kind) ?? templates[0]
  const poster: PosterContext = { isMentor }
  const signature = verifySignature(draft)
  const verified = signature !== null && signature === verifiedSignature

  const update = (change: Partial<PostingDraft>) => { setError(""); setDraft((current) => ({ ...current, ...change })) }

  function changeTitle(title: string) {
    setError("")
    setDraft((current) => (templateChosen ? { ...current, title } : retitle(current, title, templates)))
  }

  function pickTemplate(kind: TemplateKind) {
    setError("")
    setTemplateChosen(true)
    setDraft((current) => chooseTemplate(current, kind))
  }

  function goTo(next: number) {
    // Going back is always allowed. Going on needs every step before it to be complete.
    const missing = next > 0 ? detailsProblem(draft, verified) : null
    const unscheduled = next > 1 ? scheduleProblem(draft, poster) : null
    setError(missing ?? unscheduled ?? "")
    if (missing || unscheduled) return
    setStep(next)
    requestAnimationFrame(() => heading.current?.focus())
  }

  async function publish() {
    const problem = detailsProblem(draft, verified) ?? scheduleProblem(draft, poster)
    if (problem) { setError(problem); return }
    setPublishing(true); setError("")
    try {
      const { url, body } = buildCreateRequest(draft, poster)
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const json = await response.json().catch(() => ({}))
      const id = json.problem?._id ?? json.problemId ?? json.problem?.id
      if (!response.ok || !json.success || !id) throw new Error(json.error ?? "Could not publish. Try again.")
      setCreatedId(id)
      onCreated(id)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not publish. Try again.")
    } finally {
      setPublishing(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (publishing) return
    if (step < 2) goTo(step + 1)
    else void publish()
  }

  function startAgain() {
    setDraft(newDraft()); setTemplateChosen(false); setVerifiedSignature(null)
    setCreatedId(null); setCopied(false); setError(""); setStep(0)
  }

  if (createdId) {
    return (
      <div role="status" className="space-y-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-6">
        <p className="text-base font-semibold text-emerald-800">{noun} Created &amp; Published!</p>
        <p className="text-xs text-[#78716C]">Use Share Link on the {noun.toLowerCase()} below to invite students. This is its ID, if you ever need to refer to it.</p>
        <div className="flex flex-wrap items-center gap-3">
          <code className="select-all rounded-lg border border-[#E8E2D9] bg-white px-3 py-2 font-mono text-sm text-[#1A1A1A]">{createdId}</code>
          <Button type="button" size="sm" variant="outline" className="rounded-full border-[#E8E2D9] bg-white text-xs text-[#1A1A1A] hover:bg-[#F5F2EC] hover:text-[#1A1A1A]" onClick={() => { void navigator.clipboard.writeText(createdId).then(() => setCopied(true)) }}>{copied ? "Copied!" : "Copy ID"}</Button>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {onInspectProblem && <Button type="button" size="sm" className="rounded-full bg-black text-xs text-white hover:bg-zinc-800" onClick={() => onInspectProblem(createdId)}>Inspect Submissions Now</Button>}
          <Button type="button" size="sm" variant="ghost" className="text-xs text-[#1A1A1A] hover:bg-white hover:text-[#1A1A1A]" onClick={startAgain}>+ Post Another {noun}</Button>
        </div>
      </div>
    )
  }

  return (
    // The page is dark-schemed, which draws an empty radio button filled in and hides the calendar icon.
    <form onSubmit={submit} noValidate className="space-y-6 [color-scheme:light]">
      <ol aria-label="Steps" className="flex flex-wrap gap-2 text-xs">
        {STEPS.map((name, index) => (
          <li key={name}>
            <button type="button" aria-current={index === step ? "step" : undefined} onClick={() => goTo(index)} className={`rounded-full border px-3 py-1.5 ${index === step ? "border-[#1A1A1A] bg-[#1A1A1A] text-white" : "border-[#E8E2D9] bg-white text-[#78716C] hover:text-[#1A1A1A]"}`}>{index + 1}. {name}</button>
          </li>
        ))}
      </ol>
      <h4 ref={heading} tabIndex={-1} className="font-serif text-xl italic text-[#1A1A1A] outline-none">Step {step + 1}: {STEPS[step]}</h4>

      {step === 0 && <ProblemStep draft={draft} template={template} templates={templates} update={update} changeTitle={changeTitle} pickTemplate={pickTemplate} verified={verified} onVerified={setVerifiedSignature} />}
      {step === 1 && <AudienceStep draft={draft} template={template} update={update} colleges={colleges} isMentor={isMentor} />}
      {step === 2 && (
        <div className="space-y-5">
          <ul aria-label="Summary" className="space-y-1.5 rounded-xl border border-[#E8E2D9] bg-[#FAF7F2] p-4 text-sm text-[#1A1A1A]">
            {summaryLines(draft, poster).map((line) => <li key={line}>{line}</li>)}
          </ul>
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-[#1A1A1A]">What a student sees</p>
            <p className="text-[11px] text-[#78716C]">{template.family === "quiz" ? "Your marked options are not shown to students, so they are not here either." : template.family === "written" ? "Your rubric is not shown to students, so it is not here either." : "Hidden tests and your solution are not shown to students, so they are not here either."}</p>
            <StudentPreview preview={previewOf(draft)} />
          </div>
        </div>
      )}

      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}

      <div className="flex items-center gap-3 border-t border-[#E8E2D9] pt-4">
        {step > 0 && <Button type="button" variant="outline" className="rounded-full border-[#E8E2D9] bg-white text-[#1A1A1A] hover:bg-[#F5F2EC] hover:text-[#1A1A1A]" onClick={() => goTo(step - 1)}>Back</Button>}
        {/* Keyed, so a click that moves to the review step cannot also land on Publish. */}
        <Button key={step} type="submit" disabled={publishing} className="ml-auto rounded-full bg-black px-6 text-white hover:bg-zinc-800">
          {step < 2 ? "Next" : publishing ? "Publishing…" : `Publish ${noun}`}
        </Button>
      </div>
    </form>
  )
}

type StepProps = { draft: PostingDraft; template: ProblemTemplate; update: (change: Partial<PostingDraft>) => void }

function ProblemStep({ draft, template, templates, update, changeTitle, pickTemplate, verified, onVerified }: StepProps & {
  templates: ProblemTemplate[]
  changeTitle: (title: string) => void
  pickTemplate: (kind: TemplateKind) => void
  verified: boolean
  onVerified: (signature: string | null) => void
}) {
  const isCoding = template.family === "coding"
  const isWorkspace = isWorkspaceKind(draft.kind)
  return (
    <div className="space-y-6">
      <Field id="posting-title" label="Title" help="The first thing students read. Say what they will do.">
        <input id="posting-title" value={draft.title} onChange={(event) => changeTitle(event.target.value)} placeholder="e.g. Fix the order total" maxLength={200} className={INPUT_CLASS} />
      </Field>

      <fieldset>
        <legend className="text-sm font-medium text-[#1A1A1A]">What kind of problem is it?</legend>
        <p className="mb-2 mt-1 text-[11px] text-[#78716C]">We may pick one from your title. You can always change it.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {templates.map((option) => (
            <label key={option.kind} className={`cursor-pointer rounded-xl border p-3.5 focus-within:outline focus-within:outline-2 focus-within:outline-[#3F3FF3] ${option.kind === draft.kind ? "border-[#1A1A1A] bg-[#FAF7F2] ring-1 ring-[#1A1A1A]" : "border-[#E8E2D9] bg-white hover:border-[#A8A29E]"}`}>
              <input type="radio" name="posting-template" value={option.kind} checked={option.kind === draft.kind} onChange={() => pickTemplate(option.kind)} className="sr-only" />
              <span className="block text-sm font-medium text-[#1A1A1A]">{option.label}</span>
              <span className="mt-1 block text-[11px] leading-snug text-[#78716C]">{option.summary}</span>
            </label>
          ))}
          {templates.some((option) => option.kind === "devops") && UNAVAILABLE_OPTIONS.map((option) => (
            <div key={option.label} className="rounded-xl border border-dashed border-[#E8E2D9] bg-[#FAF7F2] p-3.5">
              <span className="block text-sm font-medium text-[#78716C]">{option.label} (not available)</span>
              <span className="mt-1 block text-[11px] leading-snug text-[#78716C]">{option.reason}</span>
            </div>
          ))}
        </div>
      </fieldset>

      <Field id="posting-description" label="Description" help="What to do, in plain words. Say what the input looks like and what the answer should be.">
        <textarea id="posting-description" value={draft.description} onChange={(event) => update({ description: event.target.value })} className={`${INPUT_CLASS} min-h-32`} />
      </Field>

      <Field id="posting-difficulty" label="Difficulty" help="Students see this next to the title. It does not change the score.">
        <select id="posting-difficulty" value={draft.difficulty} onChange={(event) => update({ difficulty: event.target.value as PostingDraft["difficulty"] })} className={INPUT_CLASS}>
          <option>Easy</option><option>Medium</option><option>Hard</option>
        </select>
      </Field>

      {/* Keyed by kind: results and files from another kind of problem do not carry over. */}
      {isWorkspace
        ? <WorkspaceFields key={draft.kind} draft={draft} template={template} update={update} verified={verified} onVerified={onVerified} />
        : isCoding
        ? <CodingFields key={draft.kind} draft={draft} template={template} update={update} verified={verified} onVerified={onVerified} />
        : template.family === "quiz"
          ? <QuizFields questions={draft.questions} onChange={(questions) => update({ questions })} />
          : template.family === "written"
            ? <RubricField rubric={draft.rubric} onChange={(rubric) => update({ rubric })} />
            : <QueryFields key={draft.kind} draft={draft} update={update} />}

      {template.aiAssistedOption && (
        <div className="rounded-xl border border-[#E8E2D9] bg-white p-4">
          <label className="flex items-center gap-2 text-sm font-medium text-[#1A1A1A]">
            <input type="checkbox" checked={draft.aiAssistant} onChange={(event) => update({ aiAssistant: event.target.checked })} aria-describedby="posting-assistant-help" />
            Let students use an AI assistant
          </label>
          <p id="posting-assistant-help" className="mt-1.5 text-[11px] text-[#78716C]">Off unless you turn it on. When it is on, students can ask it questions in the editor for part of the challenge, and you see every question.</p>
        </div>
      )}

      {!isWorkspace && (isCoding || template.family === "sql" || template.family === "mongodb") && <details className="rounded-xl border border-[#E8E2D9] bg-white p-4">
        <summary className="cursor-pointer text-sm font-medium text-[#1A1A1A]">Advanced</summary>
        <p className="mb-4 mt-1 text-[11px] text-[#78716C]">{isCoding ? "The language and how we run the tests. The defaults work for most problems." : "How we compare results. The default works for most problems."}</p>
        {isCoding ? <CodingAdvancedFields draft={draft} template={template} update={update} /> : <QueryAdvancedFields draft={draft} update={update} />}
      </details>}
    </div>
  )
}

function AudienceStep({ draft, template, update, colleges, isMentor }: StepProps & { colleges: College[]; isMentor: boolean }) {
  const isCoding = template.family === "coding"
  return (
    <div className="space-y-6">
      {isMentor ? <p className="text-sm text-[#1A1A1A]">Students of your college can open this with your link. You get the link after you publish.</p> : (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-[#1A1A1A]">Who can take part?</legend>
          <label className="flex items-center gap-2 text-sm text-[#1A1A1A]"><input type="radio" name="posting-audience" checked={draft.audience === "open"} onChange={() => update({ audience: "open" })} />Open to all</label>
          <label className="flex items-center gap-2 text-sm text-[#1A1A1A]"><input type="radio" name="posting-audience" checked={draft.audience === "colleges"} onChange={() => update({ audience: "colleges" })} />Only the colleges I choose</label>
          {draft.audience === "colleges" && (
            <div role="group" aria-label="Colleges" className="grid max-h-48 gap-2 overflow-auto rounded-xl border border-[#E8E2D9] bg-[#FAF7F2] p-3 sm:grid-cols-2">
              {colleges.length === 0 && <p className="text-xs text-[#78716C]">No colleges on TACET yet.</p>}
              {colleges.map((college) => (
                <label key={college.id} className="flex items-center gap-2 text-sm text-[#1A1A1A]">
                  <input type="checkbox" checked={draft.collegeIds.includes(college.id)} onChange={(event) => update({ collegeIds: event.target.checked ? [...draft.collegeIds, college.id] : draft.collegeIds.filter((id) => id !== college.id) })} />
                  {college.name || college.id}
                </label>
              ))}
            </div>
          )}
          <p className="text-[11px] text-[#78716C]">{isCoding || template.family === "quiz" || template.family === "written" ? "Either way, students open it with your link. You get the link after you publish." : "Students open it with your link. You get the link after you publish. Students of the colleges you choose also find it in their list of problems."}</p>
        </fieldset>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="posting-opens" label="Opens" help="Leave it empty to open as soon as you publish.">
          <input id="posting-opens" type="datetime-local" value={draft.opensAt} onChange={(event) => update({ opensAt: event.target.value })} className={INPUT_CLASS} />
        </Field>
        <Field id="posting-closes" label="Closes" help="Two weeks from now unless you change it. Nobody can submit after this time.">
          <input id="posting-closes" type="datetime-local" value={draft.closesAt} onChange={(event) => update({ closesAt: event.target.value })} className={INPUT_CLASS} />
          {draft.closesAt && <button type="button" onClick={() => update({ closesAt: "" })} className="text-xs text-[#3F3FF3] underline">No closing date</button>}
        </Field>
      </div>

      {isCoding ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="posting-attempts" label="Attempts per student" help="How many times a student may submit. Their best attempt counts.">
            <input id="posting-attempts" type="number" min={1} max={MAX_ATTEMPTS_CEILING} value={draft.attempts} onChange={(event) => update({ attempts: event.target.value })} className={INPUT_CLASS} />
          </Field>
          {isMentor && (
            <Field id="posting-time-limit" label="Time limit in minutes (optional)" help="Leave it empty for no limit. A timed challenge allows one attempt.">
              <input id="posting-time-limit" type="number" min={1} value={draft.timeLimit} onChange={(event) => update({ timeLimit: event.target.value })} className={INPUT_CLASS} />
            </Field>
          )}
        </div>
      ) : <p className="text-sm text-[#1A1A1A]">{template.family === "quiz" || template.family === "written" ? "Each student can submit once." : "Each student can submit one query. They can try it out as often as they like first."}</p>}
    </div>
  )
}
