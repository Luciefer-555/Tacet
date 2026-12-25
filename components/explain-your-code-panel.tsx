"use client"

/**
 * The quiz on the student's own submitted code, as that student sees it (D-69).
 *
 * It opens after grading and ranking. First an explanation in their own words,
 * then a few questions whose answers come from running their code. The panel
 * never learns which answers were right, and nothing here blocks copy, paste or
 * leaving the page.
 */

import { useEffect, useMemo, useState } from "react"
import CodeMirror from "@uiw/react-codemirror"
import { EditorView } from "@codemirror/view"

import { fetchWithBusyRetry } from "@/lib/busyRetry"
import { editorLanguage } from "@/lib/editorLanguage"
import type { StudentQuiz } from "@/lib/explainStore"

// Kept in step with lib/quiz/explanation.ts, which the server enforces.
const MIN_CHARS = 40
const MAX_CHARS = 4000

const setup = { lineNumbers: false, foldGutter: false, highlightActiveLine: false }

export function ExplainYourCodePanel({ problemId }: { problemId: string }) {
  const [quiz, setQuiz] = useState<StudentQuiz | null>(null)
  const [explanation, setExplanation] = useState("")
  const [choices, setChoices] = useState<Record<string, string>>({})
  const [sending, setSending] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const codeExtensions = useMemo(() => [editorLanguage(quiz?.language ?? "python"), EditorView.lineWrapping].flat(), [quiz?.language])
  const textExtensions = useMemo(() => [EditorView.lineWrapping, EditorView.contentAttributes.of({ "aria-label": "Your explanation" })], [])

  useEffect(() => {
    let cancelled = false
    void fetch(`/api/explain/${problemId}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => { if (!cancelled && json?.quiz) setQuiz(json.quiz as StudentQuiz) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [problemId])

  async function send(body: Record<string, unknown>) {
    if (!quiz) return
    setSending(true)
    setMessage(null)
    try {
      const res = await fetchWithBusyRetry(() => fetch(`/api/explain/${problemId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, codeHash: quiz.codeHash }),
      }), { onRetry: () => setMessage("The code runner is busy. Trying again…") })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? "Could not save. Try again.")
      setQuiz(json.quiz as StudentQuiz)
      setMessage(null)
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not save. Try again.")
    } finally {
      setSending(false)
    }
  }

  if (!quiz || quiz.state === "none") return null
  const length = explanation.trim().length
  const blanks = quiz.questions.filter((question) => !choices[question.id]).length

  return (
    <section aria-label="Explain your code" className="mt-4 rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-zinc-100">
      <h2 className="text-sm font-semibold">Explain your code</h2>
      <p className="mt-1 text-xs text-zinc-400">
        {quiz.required
          ? quiz.complete ? "Required part done. Your submission is complete." : "Required. Your submission is not complete until you finish this."
          : "Optional. Skipping it does not count against you."}
        {" "}It never changes your score or rank.
      </p>

      {quiz.state === "waiting" && <p className="mt-3 text-xs text-zinc-300">This opens after your submission has been graded and ranked.</p>}

      {quiz.state !== "waiting" && (
        <details className="mt-3" open={quiz.state !== "done"}>
          <summary className="cursor-pointer text-xs text-zinc-300">The code you submitted</summary>
          <div className="challenge-editor mt-1 max-h-72 overflow-auto rounded border border-zinc-800">
            <CodeMirror value={quiz.code} extensions={codeExtensions} theme="dark" readOnly editable={false} basicSetup={{ lineNumbers: true, foldGutter: false }} aria-label="The code you submitted" />
          </div>
        </details>
      )}

      {quiz.state === "explain" && (
        <div className="mt-3">
          <p className="text-xs text-zinc-300">
            In your own words, explain how your solution works from start to end, and what its main variables do. The company reads this exactly as you write it. You send it once.
          </p>
          <div className="challenge-editor mt-2 overflow-auto rounded border border-zinc-800">
            <CodeMirror value={explanation} onChange={setExplanation} extensions={textExtensions} theme="dark" height="160px" basicSetup={setup} />
          </div>
          <p className="mt-1 text-[11px] text-zinc-500">{length} of {MAX_CHARS} characters, at least {MIN_CHARS}</p>
          <button
            type="button"
            disabled={sending || length < MIN_CHARS || length > MAX_CHARS}
            onClick={() => void send({ action: "explain", explanation })}
            className="mt-2 rounded bg-indigo-600 px-3 py-2 text-xs font-medium text-white disabled:opacity-60"
          >
            {sending ? "Running your code…" : "Send and get my questions"}
          </button>
        </div>
      )}

      {(quiz.state === "questions" || quiz.state === "done") && (
        <div className="mt-3">
          <p className="text-xs text-zinc-400">Your explanation</p>
          <p className="mt-1 whitespace-pre-wrap rounded border border-zinc-800 p-2 text-xs text-zinc-200">{quiz.explanation}</p>
        </div>
      )}

      {quiz.questions.length > 0 && (
        <div className="mt-3 space-y-4">
          {quiz.questions.map((question, index) => {
            const done = quiz.state === "done"
            const chosen = done ? quiz.answers.find((answer) => answer.questionId === question.id)?.optionId : choices[question.id]
            return (
              <fieldset key={question.id} disabled={done || sending} className="text-xs">
                <legend className="text-zinc-200">{index + 1}. {question.prompt}</legend>
                {question.input !== null && <pre aria-label="Input" className="mt-1 max-h-40 overflow-auto rounded border border-zinc-800 bg-zinc-900 p-2 text-zinc-300">{question.input}</pre>}
                <div className="mt-2 space-y-1">
                  {question.options.map((option) => (
                    <label key={option.id} className="flex cursor-pointer items-start gap-2 rounded border border-zinc-800 px-2 py-1.5 has-[:checked]:border-indigo-500">
                      <input
                        type="radio"
                        name={`${problemId}-${question.id}`}
                        checked={chosen === option.id}
                        onChange={() => setChoices((current) => ({ ...current, [question.id]: option.id }))}
                      />
                      <span className="min-w-0 whitespace-pre-wrap break-words font-mono text-zinc-200">{option.text}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )
          })}
        </div>
      )}

      {quiz.state === "questions" && (
        <button
          type="button"
          disabled={sending}
          onClick={() => void send({ action: "answer", answers: Object.entries(choices).map(([questionId, optionId]) => ({ questionId, optionId })) })}
          className="mt-3 rounded bg-indigo-600 px-3 py-2 text-xs font-medium text-white disabled:opacity-60"
        >
          {sending ? "Saving…" : blanks > 0 ? `Send my answers (${blanks} left blank)` : "Send my answers"}
        </button>
      )}
      {quiz.state === "done" && <p role="status" className="mt-3 text-xs text-zinc-300">Sent. The company reads your explanation and answers as a note.</p>}
      {message && <p role="alert" className="mt-2 text-xs text-amber-300">{message}</p>}
    </section>
  )
}
