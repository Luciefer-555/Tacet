"use client"

import type { QuizQuestion } from "@/lib/multipleChoice"

/**
 * The questions as a student answers them, on the challenge page and in the
 * poster's preview. It is never given the marked options.
 */
export function QuizQuestions({ quiz, answers, onChoose, disabled }: {
  quiz: QuizQuestion[]
  answers: Array<number | null>
  onChoose?: (question: number, option: number) => void
  disabled?: boolean
}) {
  return (
    <ol className="space-y-6">
      {quiz.map((question, index) => (
        <li key={index}>
          <fieldset disabled={disabled} className="space-y-2">
            <legend className="mb-2 whitespace-pre-wrap font-medium">{index + 1}. {question.prompt}</legend>
            {question.options.map((option, choice) => (
              <label key={choice} className="flex items-start gap-2 rounded-lg border border-zinc-700 bg-zinc-900 p-3 text-sm has-[:checked]:border-indigo-400">
                <input type="radio" name={`question-${index}`} checked={answers[index] === choice} onChange={() => onChoose?.(index, choice)} readOnly={!onChoose} className="mt-0.5" />
                <span className="whitespace-pre-wrap">{option}</span>
              </label>
            ))}
          </fieldset>
        </li>
      ))}
    </ol>
  )
}
