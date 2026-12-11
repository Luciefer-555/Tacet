"use client"

export type StageStep = { index: number; title: string; state: string; tier: number }

export function StageStepper({ steps, current, busy, onSelect }: {
  steps?: StageStep[]
  current: number
  busy?: boolean
  onSelect: (index: number) => void
}) {
  if (!steps?.length) return null
  return <nav aria-label="Problem stages" className="flex flex-wrap gap-2 border-b border-current/20 p-3">
    {steps.map(step => <button key={step.index} type="button"
      aria-current={step.index === current ? "step" : undefined}
      disabled={busy || step.state === "locked"}
      onClick={() => onSelect(step.index)}
      className="rounded border border-current/30 px-3 py-2 text-sm aria-[current=step]:font-bold aria-[current=step]:ring-2 disabled:cursor-not-allowed disabled:opacity-50">
      Stage {step.index + 1}: {step.title} · {step.state === "passed" ? "Passed" : step.state === "locked" ? "Locked" : step.index === current ? "Current" : "Available"}
    </button>)}
  </nav>
}
