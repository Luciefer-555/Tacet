"use client"

import { useEffect, useState } from "react"
import { useAuth } from "@/app/providers"

const DISMISSED_KEY = "tacet_email_verification_banner_dismissed"

type BannerState = "sending" | "sent" | "cooldown" | "rate-limited" | "error" | null

export default function EmailVerificationBanner() {
  const { user } = useAuth()
  const [dismissed, setDismissed] = useState<boolean | null>(null)
  const [state, setState] = useState<BannerState>(null)
  const [cooldownUntil, setCooldownUntil] = useState(0)
  const [secondsLeft, setSecondsLeft] = useState(0)

  useEffect(() => {
    try {
      setDismissed(window.sessionStorage.getItem(DISMISSED_KEY) === "1")
    } catch {
      setDismissed(false)
    }
  }, [])

  useEffect(() => {
    if (!cooldownUntil) return
    let timer: number | undefined = undefined
    const update = () => {
      const remaining = Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000))
      setSecondsLeft(remaining)
      if (!remaining) {
        if (timer !== undefined) window.clearInterval(timer)
        if (state === "cooldown") setState(null)
      }
    }
    update()
    timer = window.setInterval(update, 1000)
    return () => { if (timer !== undefined) window.clearInterval(timer) }
  }, [cooldownUntil, state])

  if (dismissed !== false || user?.role !== "student" || user.emailVerified !== false) return null

  async function resendVerification() {
    setState("sending")
    try {
      const response = await fetch("/api/user/resend-verification", { method: "POST", credentials: "include" })
      const body = await response.json().catch(() => ({}))
      if (response.ok) {
        setState("sent")
        setCooldownUntil(Date.now() + 120_000)
        return
      }
      if (body.code === "EMAIL_RESEND_COOLDOWN") {
        setState("cooldown")
        setCooldownUntil(Date.now() + Math.max(1, Number(body.retryAfterSeconds) || 120) * 1000)
      } else if (response.status === 429 || body.code === "EMAIL_RESEND_RATE_LIMITED") {
        setState("rate-limited")
      } else {
        setState("error")
      }
    } catch {
      setState("error")
    }
  }

  function dismiss() {
    try {
      window.sessionStorage.setItem(DISMISSED_KEY, "1")
    } catch {
      // The banner can still be dismissed for the current render if storage is unavailable.
    }
    setDismissed(true)
  }

  const statusMessage = state === "sent"
    ? "Verification email sent. Check your inbox."
    : state === "cooldown"
      ? "A verification email was sent recently. Please wait before trying again."
      : state === "rate-limited"
        ? "Too many resend requests. Please try again later."
        : state === "error"
          ? "We could not send the verification email. Please try again."
          : state === "sending"
            ? "Sending verification email…"
            : "Verify your email to keep your account contact details current."

  return (
    <section aria-label="Email verification" className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-6 py-3 text-amber-950">
      <div>
        <p className="font-medium">Verify your email</p>
        <p role="status" aria-live="polite" className="text-sm">{statusMessage}</p>
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={resendVerification}
          disabled={state === "sending" || ((state === "sent" || state === "cooldown") && secondsLeft > 0)}
          className="rounded-full border border-amber-700 px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60"
        >
          {state === "sending" ? "Sending…" : secondsLeft > 0 ? `Resend available in ${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}` : "Resend verification email"}
        </button>
        <button type="button" aria-label="Dismiss email verification banner" onClick={dismiss} className="rounded px-2 py-1 text-sm underline">
          Dismiss
        </button>
      </div>
    </section>
  )
}
