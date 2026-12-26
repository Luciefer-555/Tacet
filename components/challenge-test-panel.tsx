"use client"

import { useState } from "react"

export type SampleCase = { input?: string; expectedOutput?: string; inputs?: Record<string, unknown> }

/**
 * HackerRank-style test-case tab: the visible sample cases (hidden cases never
 * reach the client), plus an opt-in custom stdin. Run uses the samples unless
 * custom input is turned on.
 */
export function ChallengeTestPanel({
  cases,
  useCustom,
  onUseCustomChange,
  customInput,
  onCustomInputChange,
  idPrefix,
  allowCustom = true,
}: {
  cases: SampleCase[]
  useCustom: boolean
  onUseCustomChange: (value: boolean) => void
  customInput: string
  onCustomInputChange: (value: string) => void
  idPrefix: string
  /** Off for a multi-file task, whose cases are the company's check scripts. */
  allowCustom?: boolean
}) {
  const [selected, setSelected] = useState(0)
  const current = cases[selected] ?? cases[0]

  return (
    <section aria-label="Test cases" className="space-y-3 p-3 text-xs">
      {cases.length > 0 ? (
        <>
          <div role="group" aria-label="Sample cases" className="flex flex-wrap gap-2">
            {cases.map((_, index) => (
              <button
                key={index}
                type="button"
                aria-pressed={index === selected}
                onClick={() => setSelected(index)}
                className={`rounded px-3 py-1 ${index === selected ? "bg-zinc-700 text-white" : "bg-zinc-900 text-zinc-400 hover:text-white"}`}
              >
                Case {index + 1}
              </button>
            ))}
          </div>
          {current && (
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <p className="mb-1 text-zinc-400">Input</p>
                <pre aria-label="Sample input" className="max-h-28 overflow-auto whitespace-pre-wrap rounded border border-zinc-800 bg-zinc-900 p-2 font-mono text-zinc-200">{current.input ?? JSON.stringify(current.inputs ?? {}, null, 2)}</pre>
              </div>
              {current.expectedOutput !== undefined && (
                <div>
                  <p className="mb-1 text-zinc-400">Expected output</p>
                  <pre aria-label="Expected output" className="max-h-28 overflow-auto whitespace-pre-wrap rounded border border-zinc-800 bg-zinc-900 p-2 font-mono text-zinc-200">{current.expectedOutput}</pre>
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        <p className="text-zinc-500">{allowCustom ? "This challenge has no sample cases. Use custom input to try your code." : "Every check of this challenge is hidden. Submit to run them."}</p>
      )}
      {allowCustom && <label className="flex items-center gap-2 text-zinc-300">
        <input type="checkbox" checked={useCustom} onChange={(event) => onUseCustomChange(event.target.checked)} />
        Use custom input
      </label>}
      {allowCustom && useCustom && (
        <div>
          <label className="mb-1 block text-zinc-400" htmlFor={`${idPrefix}-custom-input`}>Custom input</label>
          <textarea
            id={`${idPrefix}-custom-input`}
            value={customInput}
            onChange={(event) => onCustomInputChange(event.target.value)}
            className="h-20 w-full resize-y rounded border border-zinc-800 bg-zinc-900 p-2 font-mono"
            placeholder="stdin for your program"
          />
        </div>
      )}
    </section>
  )
}
