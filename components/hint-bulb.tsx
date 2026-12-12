"use client"

/**
 * The hint bulb (spec 6), as the student sees it.
 *
 * Nothing renders unless the problem actually has a bulb: the route answers 409
 * with a reason on every other problem, including every assessment, and this
 * panel treats that as "show nothing".
 *
 * A hint's text arrives only when the student takes it, so there is nothing to
 * read ahead in the payload. Taking one is recorded, and the panel says so
 * before the click rather than after.
 */

import { useEffect, useState } from "react"
import { Lightbulb } from "lucide-react"

interface TierView {
  tier: number
  unlocked: boolean
  takeable: boolean
  taken: boolean
  secondsLeft: number
  text: string | null
}

interface HintView {
  tiers: TierView[]
  takenCount: number
}

function waitLabel(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.ceil(seconds / 60)
  return `${minutes} min`
}

export function HintBulb({ problemId, stageIndex = 0 }: { problemId: string; stageIndex?: number }) {
  const [hints, setHints] = useState<HintView | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = () => {
      void fetch(`/api/hints/${problemId}?stageIndex=${stageIndex}`, { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((json) => { if (!cancelled && json?.hints) setHints(json.hints as HintView) })
        .catch(() => {})
    }
    load()
    // The tiers unlock on a clock, so the countdown has to move on its own.
    const timer = setInterval(load, 30_000)
    return () => { cancelled = true; clearInterval(timer) }
  }, [problemId, stageIndex])

  async function take(tier: number) {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/hints/${problemId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tier, stageIndex }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? "That hint could not be opened.")
      setHints(json.hints as HintView)
    } catch (err) {
      setError(err instanceof Error ? err.message : "That hint could not be opened.")
    } finally {
      setBusy(false)
    }
  }

  if (!hints || hints.tiers.length === 0) return null

  return (
    <section className="mt-4 rounded-lg border border-zinc-800 p-3">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <Lightbulb className="h-4 w-4" aria-hidden="true" />
        Hints
      </h2>
      <p className="mt-1 text-xs text-zinc-400">
        Practice only. Each hint says a little more than the last, and which ones you took is recorded on your
        practice record.
      </p>

      <ul className="mt-3 space-y-2">
        {hints.tiers.map((tier) => (
          <li key={tier.tier} className="rounded border border-zinc-800 p-2">
            {tier.taken ? (
              <p className="text-xs text-zinc-200">
                Hint {tier.tier}: {tier.text}
              </p>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-zinc-400">
                  Hint {tier.tier}
                  {!tier.unlocked && ` — available in ${waitLabel(tier.secondsLeft)}`}
                  {tier.unlocked && !tier.takeable && " — take the earlier hint first"}
                </p>
                <button
                  type="button"
                  disabled={busy || !tier.takeable}
                  onClick={() => void take(tier.tier)}
                  className="rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-200 disabled:opacity-50"
                >
                  Show it
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}
    </section>
  )
}
