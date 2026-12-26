"use client"

import { useState } from "react"
import { parseBundle } from "@/lib/workspace"
import { verdictLabel } from "@/lib/judgeVerdict"
import { IntegrityNote } from "@/components/integrity-log"
import { Button } from "@/components/ui/button"
import { QuizNote } from "@/components/quiz-note"
import type { QuizNote as QuizNoteData } from "@/lib/explainStore"
import type { IntegritySummary } from "@/lib/integritySignals"

export type ReviewTestResult = {
  input?: string
  expectedOutput?: string
  actualOutput?: string
  passed: boolean
  hidden?: boolean
  verdict?: string | null
  time?: number | string | null
  memory?: number | null
}

export type ReviewAttempt = {
  attemptNo: number
  code?: string | null
  language?: string | null
  passRate?: number
  createdAt?: string
  testResults?: ReviewTestResult[]
}

export type ReviewSubmission = {
  code?: string | null
  language?: string | null
  testResults?: ReviewTestResult[]
  correctnessScore?: number | null
  submittedAt: string
  attempts?: ReviewAttempt[]
  integrity?: IntegritySummary | null
  quiz?: QuizNoteData | null
  // Multiple choice: the student's choices against the owner's marks.
  answers?: number[] | null
  questions?: Array<{ prompt: string; options: string[]; correct: number }>
  // Written answer: the panel's note against the owner's rubric, when one was asked for.
  answerKind?: string | null
  content?: string | null
  advisoryNote?: AdvisoryNote | null
}

type AdvisoryNote = { text: string | null; injectionFlagged: boolean; createdAt: string }

const percent = (rate?: number | null) => `${Math.round((rate ?? 0) * 100)}%`

/**
 * Reviewer-only detail for one student's submission: per-test breakdown, code,
 * and attempt history. The owner route already scopes who can load this data.
 */
export function SubmissionReview({ submission, adviceUrl }: { submission: ReviewSubmission; adviceUrl?: string }) {
  if (submission.answerKind === "written") return <WrittenReview submission={submission} adviceUrl={adviceUrl} />
  return submission.questions
    ? <AnswerSheetReview answers={submission.answers ?? []} questions={submission.questions} integrity={submission.integrity} />
    : <CodeReview submission={submission} />
}

function WrittenReview({ submission, adviceUrl }: { submission: ReviewSubmission; adviceUrl?: string }) {
  const [note, setNote] = useState<AdvisoryNote | null>(submission.advisoryNote ?? null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function ask() {
    if (!adviceUrl) return
    setBusy(true); setError("")
    try {
      const res = await fetch(adviceUrl, { method: "POST" })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? "Could not get a note.")
      setNote(json.advisoryNote)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not get a note.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-3 space-y-3 border-t border-[#E8E2D9] pt-3 text-xs text-[#1A1A1A]">
      <p className="whitespace-pre-wrap rounded-lg border border-[#E8E2D9] bg-white p-3">{submission.content}</p>
      <section aria-label="Advisory note" className="rounded-lg border border-[#E8E2D9] bg-[#FAF7F2] p-3">
        <p className="font-medium">Advisory note</p>
        {note
          ? <p className="mt-1 whitespace-pre-wrap">{note.injectionFlagged ? "No note: this answer contains text addressed to an AI grader. Read it yourself." : note.text}</p>
          : <p className="mt-1 text-[#57534E]">No note yet.</p>}
        <p className="mt-1 text-[#78716C]">Written by an AI against your rubric, and it can be wrong. It does not change the order or any score.</p>
        {error && <p role="alert" className="mt-1 text-red-700">{error}</p>}
        {adviceUrl && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void ask()} className="mt-2 text-xs">{busy ? "Reading…" : note ? "Ask again" : "Ask for an advisory note"}</Button>}
      </section>
      <IntegrityNote integrity={submission.integrity} />
    </div>
  )
}

function AnswerSheetReview({ answers, questions, integrity }: { answers: number[]; questions: NonNullable<ReviewSubmission["questions"]>; integrity?: IntegritySummary | null }) {
  return (
    <div className="mt-3 space-y-3 border-t border-[#E8E2D9] pt-3">
      <ol className="space-y-3 text-xs text-[#1A1A1A]">
        {questions.map((question, index) => (
          <li key={index}>
            <p className="whitespace-pre-wrap font-medium">{index + 1}. {question.prompt}</p>
            <ul className="mt-1 space-y-1">
              {question.options.map((option, choice) => (
                <li key={choice} className={`flex justify-between gap-3 rounded border px-2 py-1 ${choice === question.correct ? "border-emerald-300 bg-emerald-50" : "border-[#E8E2D9]"}`}>
                  <span className="whitespace-pre-wrap">{option}</span>
                  <span className="shrink-0 text-[#57534E]">{[answers[index] === choice ? "Chosen" : "", choice === question.correct ? "Your answer key" : ""].filter(Boolean).join(" · ")}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
      <IntegrityNote integrity={integrity} />
    </div>
  )
}

function CodeReview({ submission }: { submission: ReviewSubmission }) {
  // Legacy submissions have no attempts array; show their single result as attempt 1.
  const attempts: ReviewAttempt[] = submission.attempts?.length
    ? submission.attempts
    : [{
        attemptNo: 1, code: submission.code, language: submission.language,
        passRate: submission.correctnessScore ?? 0, createdAt: submission.submittedAt, testResults: submission.testResults,
      }]
  const bestAttemptNo = attempts.find((attempt) => attempt.createdAt === submission.submittedAt)?.attemptNo ?? attempts[0].attemptNo
  const [selected, setSelected] = useState(bestAttemptNo)
  const current = attempts.find((attempt) => attempt.attemptNo === selected) ?? attempts[0]
  const results = current.testResults ?? []

  return (
    <div className="mt-3 space-y-3 border-t border-[#E8E2D9] pt-3">
      <div>
        <p className="mb-1 text-xs font-medium text-[#1A1A1A]">Attempts</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Attempt history">
          {attempts.map((attempt) => (
            <button
              key={attempt.attemptNo}
              type="button"
              aria-pressed={attempt.attemptNo === current.attemptNo}
              onClick={() => setSelected(attempt.attemptNo)}
              className={`rounded-full border px-3 py-1 text-xs ${attempt.attemptNo === current.attemptNo ? "border-[#1A1A1A] bg-[#1A1A1A] text-white" : "border-[#E8E2D9] bg-white text-[#78716C]"}`}
            >
              Attempt {attempt.attemptNo} · {percent(attempt.passRate)}{attempt.attemptNo === bestAttemptNo ? " · best" : ""}
            </button>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-[#78716C]">
          {String(current.language ?? "").toUpperCase()}{current.createdAt ? ` · ${new Date(current.createdAt).toLocaleString()}` : ""}
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs" aria-label={`Test results for attempt ${current.attemptNo}`}>
          <thead className="text-[#78716C]">
            <tr><th className="py-1 pr-3 font-medium">Test</th><th className="py-1 pr-3 font-medium">Type</th><th className="py-1 pr-3 font-medium">Result</th><th className="py-1 pr-3 font-medium">Time</th><th className="py-1 font-medium">Memory</th></tr>
          </thead>
          <tbody>
            {results.length === 0 ? (
              <tr><td colSpan={5} className="py-2 text-[#78716C]">No test results recorded.</td></tr>
            ) : results.map((result, index) => (
              <tr key={index} className="border-t border-[#E8E2D9] align-top text-[#1A1A1A]">
                <td className="py-1 pr-3">TC {String(index + 1).padStart(2, "0")}</td>
                <td className="py-1 pr-3">{result.hidden ? "Hidden" : "Sample"}</td>
                <td className={`py-1 pr-3 font-medium ${result.passed ? "text-emerald-700" : "text-red-700"}`}>{verdictLabel(result.verdict, result.passed)}</td>
                <td className="py-1 pr-3">{result.time != null ? `${result.time}s` : "n/a"}</td>
                <td className="py-1">{result.memory != null ? `${result.memory} KB` : "n/a"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div>
        <p className="mb-1 text-xs font-medium text-[#1A1A1A]">Code</p>
        {/* A project or DevOps submission is several files in one string. */}
        {(parseBundle(current.code) ?? [{ path: "", content: current.code ?? "" }]).map((file) => (
          <div key={file.path} className="mb-2">
            {file.path && <p className="mb-1 font-mono text-[11px] text-[#57534E]">{file.path}</p>}
            <pre className="max-h-72 overflow-auto rounded-lg border border-[#E8E2D9] bg-[#FAF7F2] p-3 font-mono text-xs text-[#1A1A1A]" aria-label={file.path ? `${file.path} for attempt ${current.attemptNo}` : `Code for attempt ${current.attemptNo}`}>
              {file.content || "(no code)"}
            </pre>
          </div>
        ))}
      </div>

      <QuizNote note={submission.quiz} />
      <IntegrityNote integrity={submission.integrity} />
    </div>
  )
}
