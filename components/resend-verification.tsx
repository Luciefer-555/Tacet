"use client"

import { useState } from "react"

/**
 * Asks for another verification link: for the signed-in account, for a known
 * address, or for one the person types. The server gives one answer for every
 * address, so nothing shown here says whether an account exists.
 */
export default function ResendVerification({ email, askForEmail = false }: { email?: string; askForEmail?: boolean }) {
  const [typed, setTyped] = useState("")
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const address = askForEmail ? typed.trim() : email

  async function resend(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setNotice(null)
    try {
      const response = await fetch("/api/user/resend-verification", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(address ? { email: address } : {}),
      })
      const body = await response.json().catch(() => ({}))
      setNotice(response.ok && body.success ? body.message : body.error ?? "The link could not be sent. Please try again.")
    } catch {
      setNotice("The link could not be sent. Please try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={resend} className="space-y-3">
      {askForEmail && (
        <label className="block space-y-1 text-left text-sm">
          <span>Email address</span>
          <input
            type="email"
            required
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            className="w-full rounded-lg border border-[#E8E2D9] bg-white px-3 py-2 text-[#1A1A1A]"
          />
        </label>
      )}
      <button type="submit" disabled={busy} className="rounded-full border border-current px-5 py-2 text-sm font-medium disabled:opacity-60">
        {busy ? "Sending…" : "Send a new link"}
      </button>
      {notice && <p role="status" className="text-sm">{notice}</p>}
    </form>
  )
}
