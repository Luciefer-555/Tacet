"use client"

import type { ReactNode } from "react"

export const INPUT_CLASS = "w-full rounded-md border border-[#E8E2D9] bg-[#FAF7F2] px-3 py-2 text-sm text-[#1A1A1A] placeholder:text-[#A8A29E] focus:border-[#1A1A1A] focus:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#3F3FF3]"
export const CODE_CLASS = `${INPUT_CLASS} min-h-28 font-mono text-xs`
export const SMALL_BUTTON_CLASS = "rounded-full border border-[#E8E2D9] bg-white px-3 py-1.5 text-xs text-[#1A1A1A] hover:bg-[#F5F2EC]"

/** One labelled control with its helper line. `id` is the control's own id. */
export function Field({ id, label, help, children }: { id: string; label: string; help: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-[#1A1A1A]">{label}</label>
      {children}
      <p id={`${id}-help`} className="text-[11px] text-[#78716C]">{help}</p>
    </div>
  )
}
