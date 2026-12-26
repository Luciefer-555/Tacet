"use client"

import { WRITTEN_LIMITS } from "@/lib/writtenAnswer"

/** What the company reviews written answers against. Students never see it. */
export function RubricField({ rubric, onChange }: { rubric: string; onChange: (rubric: string) => void }) {
  return (
    <label className="block space-y-1.5 text-sm font-medium text-[#1A1A1A]">
      Your rubric
      <textarea value={rubric} maxLength={WRITTEN_LIMITS.rubricChars} onChange={(event) => onChange(event.target.value)} className="min-h-28 w-full rounded-lg border border-[#E8E2D9] bg-white px-3 py-2 text-sm font-normal text-[#1A1A1A]" />
      <span className="block text-[11px] font-normal text-[#78716C]">What a good answer should cover. Students never see it. You can ask for an advisory note on each answer against it; the note never changes the order.</span>
    </label>
  )
}
