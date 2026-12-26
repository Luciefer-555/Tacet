"use client"

import { CODE_CLASS, INPUT_CLASS, SMALL_BUTTON_CLASS } from "@/components/posting/field"
import { QUIZ_LIMITS } from "@/lib/multipleChoice"
import { newQuestion, type DraftQuestion } from "@/lib/postingForm"

/**
 * The questions and, for each, the option that is correct. `locked` keeps the
 * number of questions and options as it is, once students have submitted.
 */
export function QuizFields({ questions, onChange, locked }: {
  questions: DraftQuestion[]
  onChange: (questions: DraftQuestion[]) => void
  locked?: boolean
}) {
  const change = (index: number, question: Partial<DraftQuestion>) =>
    onChange(questions.map((current, i) => (i === index ? { ...current, ...question } : current)))

  return (
    <fieldset className="space-y-4">
      <legend className="text-sm font-medium text-[#1A1A1A]">Questions</legend>
      <p className="text-[11px] text-[#78716C]">Write each question and its options, then mark the correct one. Your marks are the answer key: students never receive them.</p>
      {questions.map((question, index) => (
        <div key={index} role="group" aria-label={`Question ${index + 1}`} className="space-y-3 rounded-xl border border-[#E8E2D9] bg-white p-4">
          <textarea aria-label={`Question ${index + 1} text`} value={question.prompt} maxLength={QUIZ_LIMITS.promptChars} onChange={(event) => change(index, { prompt: event.target.value })} placeholder="The question" className={CODE_CLASS.replace("min-h-28", "min-h-16")} />
          {question.options.map((option, choice) => (
            <div key={choice} className="flex items-center gap-2">
              <input type="radio" name={`posting-correct-${index}`} aria-label={`Option ${choice + 1} of question ${index + 1} is correct`} checked={question.correct === choice} onChange={() => change(index, { correct: choice })} />
              <input aria-label={`Option ${choice + 1} of question ${index + 1}`} value={option} maxLength={QUIZ_LIMITS.optionChars} onChange={(event) => change(index, { options: question.options.map((value, i) => (i === choice ? event.target.value : value)) })} placeholder={`Option ${choice + 1}`} className={INPUT_CLASS} />
              {!locked && question.options.length > QUIZ_LIMITS.minOptions && (
                <button type="button" className={SMALL_BUTTON_CLASS} aria-label={`Remove option ${choice + 1} of question ${index + 1}`} onClick={() => change(index, { options: question.options.filter((_, i) => i !== choice), correct: question.correct === choice ? -1 : question.correct > choice ? question.correct - 1 : question.correct })}>Remove</button>
              )}
            </div>
          ))}
          {!locked && <div className="flex flex-wrap gap-2">
            {question.options.length < QUIZ_LIMITS.maxOptions && <button type="button" className={SMALL_BUTTON_CLASS} onClick={() => change(index, { options: [...question.options, ""] })}>Add an option</button>}
            {questions.length > 1 && <button type="button" className={SMALL_BUTTON_CLASS} onClick={() => onChange(questions.filter((_, i) => i !== index))}>Remove question {index + 1}</button>}
          </div>}
        </div>
      ))}
      {!locked && questions.length < QUIZ_LIMITS.questions && <button type="button" className={SMALL_BUTTON_CLASS} onClick={() => onChange([...questions, newQuestion()])}>Add a question</button>}
    </fieldset>
  )
}
