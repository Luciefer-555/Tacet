"use client"

import { useState, useEffect, useRef } from "react"
import { AlertCircle, Timer } from "lucide-react"
import { Button } from "@/components/ui/button"

export function TimedTestController({
  problemId,
  timeLimitMinutes,
  onAutoSubmit,
  currentCode,
  language,
  stageIndex = 0,
  onStarted,
}: {
  problemId: string
  timeLimitMinutes: number
  onAutoSubmit: () => void
  currentCode: string
  language?: string
  stageIndex?: number
  /** Called once the server has a running session (the challenge page then loads the problem). */
  onStarted?: () => void
}) {
  const [sessionState, setSessionState] = useState<{
    started: boolean
    remainingMs: number
    expired: boolean
  }>({
    started: false,
    remainingMs: timeLimitMinutes * 60 * 1000,
    expired: false,
  })
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const onStartedRef = useRef(onStarted)
  onStartedRef.current = onStarted
  useEffect(() => { if (sessionState.started) onStartedRef.current?.() }, [sessionState.started])
  const [autoPromotedMessage, setAutoPromotedMessage] = useState<string | null>(null)
  const timerRef = useRef<NodeJS.Timeout | null>(null)
  const autoSaveRef = useRef<NodeJS.Timeout | null>(null)

  // Check initial test session status
  useEffect(() => {
    if (!problemId) return
    let active = true
    async function checkExisting() {
      try {
        const res = await fetch("/api/test-sessions/start", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ problemId }),
        })
        const data = await res.json()
        if (!active) return
        if (data.autoPromoted) {
          setAutoPromotedMessage(
            data.message || "Your test was auto-submitted from your last saved draft after your connection was lost"
          )
        } else if (data.success && data.testSession) {
          setSessionState({
            started: true,
            remainingMs: data.testSession.remainingMs,
            expired: data.testSession.remainingMs <= 0,
          })
        }
      } catch {
        // silent
      }
    }
    checkExisting()
    return () => {
      active = false
    }
  }, [problemId])

  // Start test session on server
  const startTest = async () => {
    setStarting(true)
    setStartError(null)
    try {
      const res = await fetch("/api/test-sessions/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ problemId }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Failed to start timed test session.")

      if (data.autoPromoted) {
        setAutoPromotedMessage(
          data.message || "Your test was auto-submitted from your last saved draft after your connection was lost"
        )
        return
      }

      setSessionState({
        started: true,
        remainingMs: data.testSession.remainingMs,
        expired: data.testSession.remainingMs <= 0,
      })
    } catch (err: any) {
      setStartError(err.message)
    } finally {
      setStarting(false)
    }
  }

  // Countdown loop
  useEffect(() => {
    if (!sessionState.started || sessionState.expired) return

    timerRef.current = setInterval(() => {
      setSessionState((prev) => {
        const nextMs = prev.remainingMs - 1000
        if (nextMs <= 0) {
          clearInterval(timerRef.current!)
          // Trigger auto-submit!
          onAutoSubmit()
          return { ...prev, remainingMs: 0, expired: true }
        }
        return { ...prev, remainingMs: nextMs }
      })
    }, 1000)

    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [sessionState.started, sessionState.expired, onAutoSubmit])

  // Periodic draft autosave every 20 seconds
  useEffect(() => {
    if (!sessionState.started || sessionState.expired) return

    autoSaveRef.current = setInterval(async () => {
      if (!currentCode) return
      try {
        await fetch("/api/test-sessions/draft", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ problemId, draftCode: currentCode, stageIndex, ...(language ? { language } : {}) }),
        })
      } catch {
        // best-effort autosave
      }
    }, 20000)

    return () => {
      if (autoSaveRef.current) clearInterval(autoSaveRef.current)
    }
  }, [sessionState.started, sessionState.expired, problemId, currentCode, language, stageIndex])

  const formatTime = (ms: number) => {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000))
    const minutes = Math.floor(totalSeconds / 60)
    const seconds = totalSeconds % 60
    return `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`
  }

  const isLowTime = sessionState.remainingMs < 5 * 60 * 1000 // < 5 mins

  if (autoPromotedMessage) {
    return (
      <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 mb-4 text-amber-900 shadow-sm flex items-start gap-3">
        <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
        <div>
          <span className="font-bold text-xs uppercase tracking-wider block text-amber-950">
            Auto-Submitted from Saved Draft
          </span>
          <p className="text-xs text-amber-900 mt-0.5 font-medium">
            {autoPromotedMessage}
          </p>
        </div>
      </div>
    )
  }

  if (!sessionState.started) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Timer className="w-5 h-5 text-amber-700 shrink-0" />
          <div>
            <span className="font-bold text-xs text-amber-900 block">Timed Test: {timeLimitMinutes} Minutes</span>
            <span className="text-xs text-amber-800">
              The timer will count down continuously from the moment you click Start. Auto-submits on expiration.
            </span>
          </div>
        </div>
        <div className="flex flex-col items-stretch sm:items-end gap-1.5 shrink-0">
          <Button
            size="sm"
            onClick={startTest}
            disabled={starting}
            className="rounded-full bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold px-4"
          >
            {starting ? "Starting..." : "Start Timed Test"}
          </Button>
          {startError && (
            <span role="alert" className="text-xs font-medium text-red-700 max-w-xs sm:text-right">
              {startError}
            </span>
          )}
        </div>
      </div>
    )
  }

  return (
    <div
      className={`rounded-xl border p-3 mb-4 flex items-center justify-between gap-3 transition-colors ${
        isLowTime ? "bg-red-50 border-red-200 text-red-900" : "bg-zinc-900 border-zinc-800 text-white"
      }`}
    >
      <div className="flex items-center gap-2">
        <Timer className={`w-4 h-4 ${isLowTime ? "text-red-600 animate-pulse" : "text-[#3F3FF3]"}`} />
        <span className="text-xs font-medium">Time Remaining:</span>
        <span className="font-mono text-sm font-bold tracking-wider">
          {formatTime(sessionState.remainingMs)}
        </span>
      </div>

      <span className="text-[10px] opacity-80">
        {sessionState.expired ? "Time expired — submitting..." : "Auto-saving draft..."}
      </span>
    </div>
  )
}
