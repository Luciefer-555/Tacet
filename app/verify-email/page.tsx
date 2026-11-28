"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useAuth } from "@/app/providers"

type PageState = { kind: "loading" | "success" | "error"; message: string }

export default function VerifyEmailPage() {
  const router = useRouter()
  const { login, user } = useAuth()
  const started = useRef(false)
  const [state, setState] = useState<PageState>({ kind: "loading", message: "Verifying your email…" })

  useEffect(() => {
    if (started.current) return
    started.current = true

    async function verify() {
      const token = new URLSearchParams(window.location.search).get("token")
      if (!token) {
        setState({ kind: "error", message: "This verification link is invalid or has expired." })
        return
      }

      try {
        const response = await fetch("/api/user/verify-email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
        })
        const body = await response.json().catch(() => ({}))
        if (!response.ok || !body.success) {
          setState({ kind: "error", message: body.error ?? "This verification link is invalid or has expired." })
          return
        }

        const meResponse = await fetch("/api/user/me", { credentials: "include", cache: "no-store" })
        if (meResponse.ok) {
          const me = await meResponse.json()
          if (me.user?.role === "student") login({ ...user, ...me.user })
        }
        setState({ kind: "success", message: body.message ?? "Email verified successfully." })
      } catch {
        setState({ kind: "error", message: "We could not verify your email. Please try again." })
      }
    }

    void verify()
  }, [login])

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#FAF7F2] px-6 text-[#1A1A1A]">
      <section className="w-full max-w-lg space-y-5 rounded-2xl border border-[#E8E2D9] bg-white p-8 text-center">
        <h1 className="font-serif text-4xl">Verify your email</h1>
        <p role={state.kind === "error" ? "alert" : "status"} className="text-sm text-[#57534E]">{state.message}</p>
        {state.kind !== "loading" && (
          <button type="button" onClick={() => router.push("/")} className="rounded-full bg-black px-5 py-2 text-sm font-medium text-white">
            Continue to TACET
          </button>
        )}
      </section>
    </main>
  )
}
