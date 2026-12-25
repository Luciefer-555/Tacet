/**
 * The company's note on a student's explanation and quiz (D-69). It gives no
 * total and no grade: each question is listed with what was proven, and a blank
 * is shown as a blank.
 */

import type { QuizNote as Note } from "@/lib/explainStore"

const RESULT = { true: "True", false: "False", partly: "Partly checked", not_checked: "Could not be checked" } as const

export function QuizNote({ note }: { note?: Note | null }) {
  if (!note) return null
  return (
    <section aria-label="Explanation note" className="space-y-3 rounded-lg border border-[#E8E2D9] bg-[#FAF7F2] p-3 text-xs text-[#1A1A1A]">
      <div>
        <p className="font-medium">Explanation note</p>
        <p className="mt-1 text-[#78716C]">For your information. It does not change the rank, the band or the score.</p>
        {note.required && <p className="mt-1 font-medium">{note.complete ? "Required check: done." : "Required check not done. This submission is incomplete."}</p>}
        {note.waiting && <p className="mt-1">The student can take this after ranking has finished.</p>}
        {note.codeChanged && <p className="mt-1">This is about earlier code. The student has submitted different code since.</p>}
      </div>

      {note.injection.length > 0 && (
        <p role="alert" className="rounded border border-amber-200 bg-amber-50 p-2 text-amber-900">
          The explanation looks like it gives instructions to the grader. They were not followed. Please read it yourself. ({note.injection.join("; ")})
        </p>
      )}

      {note.explanation !== null && (
        <div>
          <p className="font-medium">In the student&apos;s own words</p>
          <p className="mt-1 whitespace-pre-wrap break-words rounded border border-[#E8E2D9] bg-white p-2">{note.explanation}</p>
        </div>
      )}

      {note.written.length === 0 && !note.waiting && (
        <div>
          <p className="font-medium">Explanation rating (advisory): {note.rating.level ?? "not rated"}</p>
          <ul className="mt-1 list-disc pl-4">{note.rating.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
        </div>
      )}

      {note.checks.length > 0 && (
        <div>
          <p className="font-medium">Statements checked against the code</p>
          <ul className="mt-1 space-y-1">
            {note.checks.map((check, index) => <li key={index}><strong>{RESULT[check.result]}:</strong> &ldquo;{check.quote}&rdquo; <span className="text-[#78716C]">{check.how}</span></li>)}
          </ul>
        </div>
      )}

      {note.flags.length > 0 && (
        <div>
          <p className="font-medium">Explained one way, answered another</p>
          <ul className="mt-1 space-y-1">
            {note.flags.map((flag, index) => <li key={index}>Wrote &ldquo;{flag.said}&rdquo;, then answered &ldquo;{flag.answered}&rdquo; to: {flag.prompt}</li>)}
          </ul>
        </div>
      )}

      {note.explanation !== null && (
        <div>
          <p className="font-medium">Questions asked: {note.asked}{note.asked > 0 && !note.answered ? " (not answered yet)" : ""}</p>
          {note.fewer && <p className="mt-1 text-[#78716C]">{note.fewer}</p>}
          {note.asked > 0 && <p className="mt-1 text-[#78716C]">A wrong or blank answer does not count against the student. Every answer was proven by running their code.</p>}
          <ol className="mt-1 list-decimal space-y-2 pl-4">
            {note.questions.map((question, index) => (
              <li key={index}>
                <p>{question.prompt}</p>
                {question.input !== null && <pre className="mt-1 max-h-24 overflow-auto rounded border border-[#E8E2D9] bg-white p-1 font-mono">{question.input}</pre>}
                <p className="mt-1 whitespace-pre-wrap break-words"><strong>{question.correct === null ? "Left blank" : question.correct ? "Right" : "Wrong"}</strong>{question.answered !== null && <>: {question.answered}</>}</p>
                {question.correct !== true && <p className="whitespace-pre-wrap break-words text-[#78716C]">Proven answer: {question.proven}</p>}
              </li>
            ))}
          </ol>
          {note.dropped.length > 0 && (
            <details className="mt-2">
              <summary className="cursor-pointer text-[#78716C]">Not asked, because it could not be proven or shown ({note.dropped.length})</summary>
              <ul className="mt-1 list-disc pl-4 text-[#78716C]">{note.dropped.map((entry) => <li key={entry.about}>{entry.about}: {entry.reason}</li>)}</ul>
            </details>
          )}
        </div>
      )}

      {note.written.length > 0 && (
        <div>
          <p className="font-medium">Answers to the earlier quiz (not graded)</p>
          {note.written.map((entry, index) => <div key={index} className="mt-1"><p className="text-[#78716C]">{entry.prompt}</p><p className="whitespace-pre-wrap break-words">{entry.answer || "(left blank)"}</p></div>)}
        </div>
      )}
    </section>
  )
}
