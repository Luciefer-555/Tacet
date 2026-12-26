"use client"

/**
 * Integrity signals around the code editor, for the student's side and the
 * company's side.
 *
 * Nothing here gets in the student's way. A paste goes through untouched, tab
 * switching is allowed, and each signal is sent without waiting: if the call
 * fails, the student never knows and loses nothing.
 */

import { useEffect, useMemo, useState } from "react"
import { EditorView } from "@codemirror/view"

import { createFocusTracker, integrityNote, pasteEventType, type IntegrityEvent, type IntegritySummary } from "@/lib/integritySignals"

function send(problemId: string, type: IntegrityEvent) {
  void fetch(`/api/integrity/${encodeURIComponent(problemId)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type }),
    keepalive: true,
  }).catch(() => {})
}

/**
 * Logs pastes in the editor this extension is added to, and leaving the page
 * while `problemId` is set. Pass null when there is no attempt to log, such as
 * the owner's preview.
 */
export function useIntegrityLog(problemId: string | null) {
  const [warning, setWarning] = useState(false)

  const extension = useMemo(() => EditorView.domEventHandlers({
    paste(event) {
      // Only the length is used. The text stays in the editor.
      if (problemId) send(problemId, pasteEventType(event.clipboardData?.getData("text/plain").length ?? 0))
      return false
    },
  }), [problemId])

  useEffect(() => {
    setWarning(false)
    if (!problemId) return
    const tracker = createFocusTracker()
    const left = () => {
      if (!tracker.left()) return
      send(problemId, "focus_loss")
      setWarning(true)
    }
    const visibility = () => { if (document.hidden) left(); else tracker.returned() }
    window.addEventListener("blur", left)
    window.addEventListener("focus", tracker.returned)
    document.addEventListener("visibilitychange", visibility)
    return () => {
      window.removeEventListener("blur", left)
      window.removeEventListener("focus", tracker.returned)
      document.removeEventListener("visibilitychange", visibility)
    }
  }, [problemId])

  // The same signal for a plain textarea. The paste goes through untouched.
  const onPaste = (event: { clipboardData: DataTransfer | null }) => {
    if (problemId) send(problemId, pasteEventType(event.clipboardData?.getData("text/plain").length ?? 0))
  }

  return { extension, onPaste, warning, dismiss: () => setWarning(false) }
}

/** The short notice a student sees after coming back to the page. */
export function FocusLossWarning({ show, onDismiss }: { show: boolean; onDismiss: () => void }) {
  if (!show) return null
  return (
    <div role="status" className="flex shrink-0 items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
      <span>You left this page. We note this for the company. It does not change your score, and you can carry on.</span>
      <button type="button" onClick={onDismiss} className="shrink-0 underline underline-offset-2">OK</button>
    </div>
  )
}

/** The company's note on one submission. */
export function IntegrityNote({ integrity }: { integrity?: IntegritySummary | null }) {
  return (
    <section aria-label="Integrity note" className="rounded-lg border border-[#E8E2D9] bg-[#FAF7F2] p-3 text-xs text-[#1A1A1A]">
      <p className="font-medium">Integrity note</p>
      <p className="mt-1">
        {integrityNote(integrity)}
        {integrity?.lastEventAt ? ` Last recorded ${new Date(integrity.lastEventAt).toLocaleString()}.` : ""}
      </p>
      <p className="mt-1 text-[#78716C]">For your information. It does not change the rank or the score, and it is not proof of anything.</p>
    </section>
  )
}
