"use client"

import { useState, useEffect, useRef } from "react"
import { useAuth } from "@/app/providers"
import { CHALLENGE_LANGUAGES, CHALLENGE_LANGUAGE_LABELS, shortLanguageName } from "@/lib/challengeLanguages"
import { AiPromptLogPanel } from "@/components/pages/ai-prompt-log-panel"
import { AiRoundPanel } from "@/components/ai-round-panel"
import { FocusLossWarning, IntegrityNote, useIntegrityLog } from "@/components/integrity-log"
import type { IntegritySummary } from "@/lib/integritySignals"
import { isRankingInProgress } from "@/lib/rankingQueue"
import { rankedProgressText } from "@/lib/resultRelease"
import { SkillProfileRadar } from "@/components/skill-profile-radar"
import { InjectionAttemptsPanel } from "@/components/pages/injection-attempts-panel"
import { SimilarityPanel } from "@/components/pages/similarity-panel"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Card } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  FileText,
  Upload,
  Trophy,
  Plus,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  Code,
  Database,
  Building2,
  Globe,
  Copy,
  Check,
  ArrowUpRight,
  ChevronRight,
} from "lucide-react"
import CodeMirror from "@uiw/react-codemirror"
import { editorLanguage } from "@/lib/editorLanguage"
import { buildChallengeShareUrl, generateChallengeShareQr } from "@/lib/challengeQr"
import { TimedTestController } from "@/components/timed-test-controller"
import { StageStepper, type StageStep } from "@/components/stage-stepper"
import { HintBulb } from "@/components/hint-bulb"
import { ExplainYourCodePanel } from "@/components/explain-your-code-panel"
import { SubmissionReview, type ReviewAttempt } from "@/components/submission-review"
import { EditChallengePanel } from "@/components/edit-challenge-panel"
import { EditAnswerPanel } from "@/components/edit-answer-panel"
import { answerKindOf, type AnswerKind } from "@/lib/problemTemplates"
import { PostProblemForm } from "@/components/posting/post-problem-form"
import { CHALLENGE_UNAVAILABLE_MESSAGE, isShareCodeFormat } from "@/lib/challengeCopy"
import { retryGuidance } from "@/lib/retryGuidance"
import { fetchWithBusyRetry } from "@/lib/busyRetry"
import { DbProblemEditor } from "@/components/db-problem-editor"
import CompanyLogo, { CompanyByline } from "@/components/company-logo"
import CompanyProfileEditor from "@/components/company-profile-editor"
import type { ChallengeState } from "@/lib/challengeSchedule"
import type { CompanyProfile } from "@/lib/companyProfileStore"
import { FALLBACK_STARTER } from "@/lib/starterCode"
import { ReadOnlyFiles, WorkspaceEditor } from "@/components/workspace-editor"
import { editsFiles, type WorkspaceFile } from "@/lib/workspace"

// ─── Types ─────────────────────────────────────────────────────────────────

type TestResult = {
  input?: string
  expectedOutput?: string
  actualOutput?: string
  passed: boolean
  hidden: boolean
  functionInputs?: Record<string, any>
  time?: string | null
  memory?: number | null
}

type Submission = {
  stagesCompleted?: number
  deepestStageIndex?: number
  stageTiers?: number[]
  _id: string
  problemId: string | { _id: string; title?: string; difficulty?: string; status?: string; problemFormat?: string }
  content?: string
  code?: string
  language?: string
  fileUrl?: string
  fileType?: string
  status: "submitted" | "scored" | "failed_gate"
  aiScore?: number
  aiRationale?: string
  correctnessScore?: number
  correctnessGatePassed?: boolean
  testResults?: TestResult[]
  submittedAt: string
  rank?: number | null
  flags?: string[]
  aiFlags?: string[]
  aiInjectionFlagged?: boolean
  aiInjectionReason?: string | null
  rankStale?: boolean
  rankingStatus?: string
  attempts?: ReviewAttempt[]
  studentId?: { _id?: string; username?: string; email?: string; collegeName?: string } | string
  aiScoreBand?: string | null
  correctnessTier?: number | null
  correctnessTierLabel?: string | null
  autoPromoted?: boolean
  autoPromotionReason?: string
  // Blind review (lib/blindReview): a company sees a label until it shortlists.
  candidateLabel?: string
  shortlisted?: boolean
  name?: string
}

// The ranking state and draft/release status of one challenge (lib/rankSweep rankingOverview).
type RankingResults = {
  ranking: { state: "not_ranked" | "running" | "ranked" | "failed"; error: string | null }
  released: boolean
  releasedAt: string | null
  deadlinePassed: boolean
  // "n of m ranked" while the ranking chunks run.
  progress?: { ranked: number; total: number }
  counts?: { aiUnavailable?: number }
}

// One submission the owner confirms releasing without an AI review (D-65).
type UnavailableRow = { submissionId: string; name?: string; correctnessTierLabel: string; submittedAt: string | null }

type Variant = {
  variantId: string
  title: string
  description: string
  generationFailed?: boolean
}

type SkillEntry = { name: string; weight: number }

const BOILERPLATES: Record<string, string> = {
  ...FALLBACK_STARTER,
  python: `# Read from stdin, write to stdout\nimport sys\n\n`,
  java: `// WARNING: Class must remain named 'Main' for the judge runner to compile\npublic class Main {\n    public static void main(String[] args) {\n        // your code here\n    }\n}\n`,
  c: `#include <stdio.h>\n#include <stdlib.h>\n\nint main() {\n    // your code here\n    return 0;\n}\n`,
  cpp: `#include <iostream>\nusing namespace std;\n\nint main() {\n    // your code here\n    return 0;\n}\n`,
}

// ─── Inline status banner ────────────────────────────────────────────────────

function StatusBanner({
  kind,
  children,
}: {
  kind: "error" | "success" | "warning" | "info"
  children: React.ReactNode
}) {
  const styles = {
    error: "border-red-200 bg-red-50 text-red-800",
    success: "border-emerald-200 bg-emerald-50 text-emerald-800",
    warning: "border-amber-200 bg-amber-50 text-amber-800",
    info: "border-blue-200 bg-blue-50 text-blue-800",
  }
  return (
    <p className={`rounded-xl border px-4 py-3 text-sm font-sans ${styles[kind]}`}>{children}</p>
  )
}

// ─── Score badge ─────────────────────────────────────────────────────────────

function ScoreBadge({ score }: { score: number }) {
  const color =
    score >= 75 ? "bg-emerald-50 text-emerald-700 border border-emerald-200" :
    score >= 50 ? "bg-amber-50 text-amber-700 border border-amber-200" :
                  "bg-red-50 text-red-700 border border-red-200"
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${color}`}>
      {score.toFixed(0)} pts
    </span>
  )
}

/**
 * What a student or a company sees in place of the panel's raw score: the
 * correctness tier, which the sandbox proved, and a band of ten. Three
 * identical panel runs moved individual scores by several points without
 * changing the order, so the extra digits were never real.
 */
function BandBadge({ band, tier }: { band?: string | null; tier?: string | null }) {
  if (!band && !tier) return null
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-[#E8E2D9] bg-[#FAF7F2] px-2.5 py-0.5 text-xs font-semibold text-[#57534E]">
      {tier ? <span>{tier}</span> : null}
      {band ? <span className="text-[#78716C]">AI {band}</span> : null}
    </span>
  )
}

/**
 * Owner-only, count-only: how many flagged pairs this submission is in. Never a
 * verdict, never shown to a student or a company, and nothing in the ranking
 * reads it (lib/correctnessTier decides the order).
 */
function SimilarityIndicator({ count }: { count?: number }) {
  if (!count) return null
  return (
    <span
      title="Shares work with other submissions. Read them side by side before drawing any conclusion."
      className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800"
    >
      {count === 1 ? "1 similar submission" : `${count} similar submissions`}
    </span>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// STUDENT VIEW
// ═══════════════════════════════════════════════════════════════════════════

function StudentView() {
  const { isLoggedIn, isLoading: authLoading } = useAuth()
  const [challengeCode, setChallengeCode] = useState("")
  const [challengeCodeError, setChallengeCodeError] = useState("")
  // — Submission form state —
  const [problemId, setProblemId] = useState("")
  const [textContent, setTextContent] = useState("")
  const [codeContent, setCodeContent] = useState("")
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [submitMode, setSubmitMode] = useState<"text" | "file">("text")
  const [submitting, setSubmitting] = useState(false)
  const [running, setRunning] = useState(false)
  const [submitStatus, setSubmitStatus] = useState<{ kind: "success" | "error" | "warning" | "info"; message: string } | null>(null)
  const [codingResult, setCodingResult] = useState<{ testResults: TestResult[]; passedCases: number; totalCases: number; correctnessGatePassed: boolean } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // — Problem metadata (for detecting coding, function_signature, or db_query format) —
  const [problemMeta, setProblemMeta] = useState<{
    stageIndex?: number
    stageSteps?: StageStep[]
    starterCode?: Record<string, string>
    problemFormat: string
    templateKind?: string | null
    dataFiles?: WorkspaceFile[]
    gradingMode?: 'stdin_stdout' | 'function_signature'
    functionName?: string
    parameters?: Array<{ name: string; type: string }>
    returnType?: string
    functionTestCases?: Array<{ inputs: any; expectedOutput: any; hidden: boolean }>
    language?: string
    title?: string
    description?: string
    dbType?: string
    schemaDefinition?: string
    resultComparisonMode?: string
    testCases?: Array<{ input: string; expectedOutput: string }>
    timeLimit?: number
    aiAssistant?: boolean
  } | null>(null)
  const [loadingMeta, setLoadingMeta] = useState(false)

  // Fetch problem metadata when problemId changes (debounced)
  useEffect(() => {
    const trimmed = problemId.trim()
    if (trimmed.length !== 24) {
      setProblemMeta(null)
      return
    }
    setLoadingMeta(true)
    const timeout = setTimeout(async () => {
      try {
        const res = await fetch(`/api/problems/${trimmed}`)
        if (res.ok) {
          const json = await res.json()
          setProblemMeta(json.problem)
          if (json.problem?.gradingMode === "function_signature") {
            const p = json.problem
            const paramList = (p.parameters || []).map((param: any) => `${param.type} ${param.name}`).join(", ")
            const bp = `class Solution {\n    public ${p.returnType} ${p.functionName}(${paramList}) {\n        \n    }\n}`
            setCodeContent((prev) => (!prev.trim() || Object.values(BOILERPLATES).some((b) => b.trim() === prev.trim()) ? bp : prev))
          } else if (json.problem?.problemFormat === "coding") {
            const lang = json.problem.language || "python"
            setCodeContent((prev) => {
              const isBoilerplate = !prev.trim() || Object.values(BOILERPLATES).some((b) => b.trim() === prev.trim())
              return json.problem.stageSteps || isBoilerplate || editsFiles(json.problem.templateKind) ? (json.problem.starterCode?.[lang] ?? BOILERPLATES[lang] ?? "") : prev
            })
          }
        } else {
          // Fallback check: is this a DbProblem?
          const dbRes = await fetch(`/api/db-problems/${trimmed}`)
          if (dbRes.ok) {
            const dbJson = await dbRes.json()
            setProblemMeta({ ...dbJson.problem, problemFormat: "db_query" })
            setCodeContent("")
          } else {
            setProblemMeta(null)
          }
        }
      } catch {
        setProblemMeta(null)
      } finally {
        setLoadingMeta(false)
      }
    }, 300)
    return () => clearTimeout(timeout)
  }, [problemId])

  const isCodingProblem = problemMeta?.problemFormat === "coding"
  // Answered on the challenge page, where the company's share link leads (D-77).
  const isAnswerChallenge = Boolean(problemMeta && answerKindOf(problemMeta))
  const integrity = useIntegrityLog(isCodingProblem ? problemId.trim() : null)
  const stageDrafts = useRef(new Map<string, string>())

  async function loadStage(index: number, changeEditor: boolean) {
    const response = await fetch(`/api/problems/${problemId.trim()}?stageIndex=${index}`)
    const body = await response.json()
    if (!response.ok) throw new Error(body.error ?? "Unable to load stage.")
    if (changeEditor) {
      stageDrafts.current.set(`${problemId}:${problemMeta?.stageIndex ?? 0}`, codeContent)
      setCodeContent(stageDrafts.current.get(`${problemId}:${index}`) ?? body.problem.starterCode?.[body.problem.language ?? "python"] ?? "")
      setCodingResult(null); setSubmitStatus(null)
    }
    setProblemMeta(body.problem)
  }

  async function selectStage(index: number) {
    if (loadingMeta || submitting || running || index === (problemMeta?.stageIndex ?? 0)) return
    setLoadingMeta(true)
    try { await loadStage(index, true) }
    catch (error) { setSubmitStatus({ kind: "error", message: error instanceof Error ? error.message : "Unable to load stage." }) }
    finally { setLoadingMeta(false) }
  }

  // — My submissions —
  const [mySubmissions, setMySubmissions] = useState<Submission[]>([])
  const [loadingMine, setLoadingMine] = useState(true)
  const [mineError, setMineError] = useState<string | null>(null)

  useEffect(() => {
    if (authLoading) return
    if (isLoggedIn) fetchMine()
    else setLoadingMine(false)
  }, [authLoading, isLoggedIn])

  async function fetchMine() {
    setLoadingMine(true)
    setMineError(null)
    try {
      const res = await fetch("/api/submissions/mine", { credentials: "include", cache: "no-store" })
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        throw new Error(json.error ?? "Failed to load your submissions.")
      }
      const json = await res.json()
      setMySubmissions(json.submissions ?? [])
    } catch (err) {
      setMineError(err instanceof Error ? err.message : "Unknown error")
    } finally {
      setLoadingMine(false)
    }
  }

  function showRunnerBusy(attempt: number, waitMs: number) {
    setSubmitStatus({ kind: "info", message: `The code runner is busy. Retrying in ${Math.ceil(waitMs / 1000)} s (retry ${attempt})…` })
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitStatus(null)
    setCodingResult(null)

    if (!problemId.trim()) {
      setSubmitStatus({ kind: "error", message: "Please enter a Problem ID." })
      return
    }

    if (problemMeta?.problemFormat === "db_query") {
      if (!codeContent.trim()) {
        setSubmitStatus({ kind: "error", message: "Your query cannot be empty." })
        return
      }
      setSubmitting(true)
      try {
        const res = await fetch("/api/db-submissions/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            problemId: problemId.trim(),
            query: codeContent.trim(),
          }),
        })
        const json = await res.json().catch(() => ({}))
        const queryWait = retryGuidance({ status: res.status, code: json.code, error: json.error })
        if (queryWait) {
          setSubmitStatus({ kind: "info", message: queryWait.message })
        } else if (!res.ok) {
          setSubmitStatus({ kind: "error", message: json.error ?? "Query submission failed." })
        } else {
          setSubmitStatus({
            kind: json.submission?.passed ? "success" : "warning",
            message: json.submission?.passed
              ? "Query executed successfully and passed all expected result checks!"
              : `Query executed but did not match expected results. ${json.submission?.error || ""}`,
          })
          fetchMine()
        }
      } catch {
        setSubmitStatus({ kind: "error", message: "Network error submitting query." })
      } finally {
        setSubmitting(false)
      }
      return
    }

    if (isCodingProblem) {
      if (!codeContent.trim()) {
        setSubmitStatus({ kind: "error", message: "Your code cannot be empty." })
        return
      }
    } else {
      if (submitMode === "text" && !textContent.trim()) {
        setSubmitStatus({ kind: "error", message: "Your submission cannot be empty." })
        return
      }
      if (submitMode === "file" && !selectedFile) {
        setSubmitStatus({ kind: "error", message: "Please select a file to upload." })
        return
      }
    }

    setSubmitting(true)
    try {
      let res: Response
      if (isCodingProblem) {
        // A busy runner refuses before anything is recorded, so resending uses no attempt.
        res = await fetchWithBusyRetry(() => fetch("/api/submissions/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            problemId: problemId.trim(),
            code: codeContent,
            stageIndex: problemMeta?.stageIndex ?? 0,
            language: problemMeta?.language ?? "python",
          }),
        }), { onRetry: showRunnerBusy })
      } else if (submitMode === "file" && selectedFile) {
        const fd = new FormData()
        fd.append("problemId", problemId.trim())
        fd.append("file", selectedFile)
        res = await fetch("/api/submissions/create", { method: "POST", body: fd })
      } else {
        res = await fetch("/api/submissions/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ problemId: problemId.trim(), content: textContent.trim() }),
        })
      }

      const json = await res.json().catch(() => ({}))

      // A rate limit or a full queue is not a failure: the work is safe and the
      // only useful instruction is to wait. Our sentence, never the server's.
      const submitWait = retryGuidance({ status: res.status, code: json.code, error: json.error })
      if (submitWait) {
        setSubmitStatus({ kind: "info", message: submitWait.message })
        return
      }

      if (res.status === 409) {
        setSubmitStatus({ kind: "warning", message: "You've already submitted to this problem." })
        return
      }
      if (res.status === 403 || (res.status === 400 && json.error?.toLowerCase().includes("not open"))) {
        setSubmitStatus({
          kind: "error",
          message: json.error ?? "This problem isn't open for submissions, or you don't have permission.",
        })
        return
      }
      if (!res.ok || !json.success) {
        throw new Error(json.error ?? "Submission failed.")
      }

      // Coding results
      if (isCodingProblem && (json.submission?.testResults !== undefined || json.testResults !== undefined)) {
        const results = json.testResults ?? json.submission?.testResults ?? []
        setCodingResult({
          testResults: results,
          passedCases: json.passedCases ?? 0,
          totalCases: json.totalCases ?? 0,
          correctnessGatePassed: json.correctnessGatePassed ?? false,
        })
        const attemptNote = json.maxAttempts > 1 ? ` Attempt ${json.attemptNo} of ${json.maxAttempts}; your best attempt counts.` : ""
        const gateMsg = json.correctnessGatePassed
          ? `All ${json.totalCases} test cases passed!${attemptNote}`
          : json.passedCases > 0
            ? `${json.passedCases}/${json.totalCases} test cases passed.${attemptNote}`
            : `0/${json.totalCases} test cases passed. Submissions with no passing tests are not ranked.${attemptNote}`
        setSubmitStatus({ kind: json.correctnessGatePassed ? "success" : "warning", message: gateMsg })
      } else {
        setSubmitStatus({ kind: "success", message: "Submitted successfully! 🎉" })
      }

      setTextContent("")
      if (problemMeta?.stageSteps) await loadStage(problemMeta.stageIndex ?? 0, false)
      else setCodeContent("")
      setSelectedFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ""
      // Refresh list
      fetchMine()
    } catch (err) {
      setSubmitStatus({ kind: "error", message: err instanceof Error ? err.message : "Submission failed. Please try again." })
    } finally {
      setSubmitting(false)
    }
  }

  async function handleRun() {
    setSubmitStatus(null)
    setCodingResult(null)

    if (!problemId.trim()) {
      setSubmitStatus({ kind: "error", message: "Please enter a Problem ID." })
      return
    }
    if (!codeContent.trim()) {
      setSubmitStatus({ kind: "error", message: "Your code cannot be empty." })
      return
    }

    setRunning(true)
    try {
      const res = await fetchWithBusyRetry(() => fetch("/api/submissions/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          problemId: problemId.trim(),
          code: codeContent,
          stageIndex: problemMeta?.stageIndex ?? 0,
          language: problemMeta?.language ?? "python",
        }),
      }), { onRetry: showRunnerBusy })

      const json = await res.json().catch(() => ({}))
      const runWait = retryGuidance({ status: res.status, code: json.code, error: json.error })
      if (runWait) {
        setSubmitStatus({ kind: "info", message: runWait.message })
        return
      }
      if (!res.ok || !json.success) {
        throw new Error(json.error ?? "Run failed.")
      }

      const results = json.testResults ?? []
      setCodingResult({
        testResults: results,
        passedCases: json.passedCases ?? 0,
        totalCases: json.totalCases ?? 0,
        correctnessGatePassed: json.passedCases === json.totalCases,
      })
      setSubmitStatus({
        kind: json.passedCases === json.totalCases ? "success" : "warning",
        message: `Run complete: ${json.passedCases}/${json.totalCases} visible test cases passed.`,
      })
    } catch (err) {
      setSubmitStatus({
        kind: "error",
        message: err instanceof Error ? err.message : "Run failed. Please try again.",
      })
    } finally {
      setRunning(false)
    }
  }

  const problemTitle = (sub: Submission) => {
    if (typeof sub.problemId === "object" && sub.problemId?.title) return sub.problemId.title
    return typeof sub.problemId === "string" ? sub.problemId : "Problem"
  }

  return (
    <div className="space-y-8">
      <Card className="rounded-2xl border border-[#E8E2D9] bg-white p-6 shadow-sm">
        <div className="mb-4">
          <h2 className="font-serif text-2xl font-normal tracking-tight text-[#1A1A1A]">Available Problems</h2>
          <p className="text-xs text-[#78716C] font-sans mt-0.5">Choose a problem to start. You can still paste an ID below.</p>
        </div>
        <MyProblemsList
          onSelectProblem={(id) => setProblemId(id)}
          selectedProblemId={problemId || null}
          refreshKey={0}
          studentMode
        />
      </Card>

      {/* ── Submission form ── */}
      <Card className="rounded-2xl border border-[#E8E2D9] bg-white p-6 sm:p-8 shadow-sm">
        <div className="flex items-center gap-3 mb-6">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FAF7F2] border border-[#E8E2D9] text-[#1A1A1A]">
            <FileText className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-serif text-2xl font-normal tracking-tight text-[#1A1A1A]">Submit a Solution</h2>
            <p className="text-xs text-[#78716C] font-sans mt-0.5">Paste your Problem or Challenge ID</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="rounded-xl border border-[#E8E2D9] bg-[#FAF7F2] p-4">
            <Label htmlFor="open-challenge-code" className="text-sm font-medium text-[#1A1A1A]">Open a challenge link code</Label>
            <div className="mt-2 flex gap-2">
              <Input id="open-challenge-code" value={challengeCode} onChange={(e) => { setChallengeCode(e.target.value.toUpperCase().replace(/\s/g, "")); setChallengeCodeError("") }} maxLength={8} placeholder="8-character code" className="font-mono uppercase" aria-invalid={Boolean(challengeCodeError)} aria-describedby={challengeCodeError ? "open-challenge-code-error" : undefined} />
              <Button type="button" disabled={challengeCode.length !== 8} onClick={() => {
                // Malformed codes never reach the server; access itself is decided on the challenge page.
                if (!isShareCodeFormat(challengeCode)) { setChallengeCodeError(CHALLENGE_UNAVAILABLE_MESSAGE); return }
                window.location.assign(`/challenge/${encodeURIComponent(challengeCode)}`)
              }}>Open</Button>
            </div>
            {challengeCodeError && <p id="open-challenge-code-error" role="alert" className="mt-2 text-xs text-red-700">{challengeCodeError}</p>}
          </div>
          {submitStatus && (
            <StatusBanner kind={submitStatus.kind}>{submitStatus.message}</StatusBanner>
          )}

          {problemMeta?.timeLimit && (
            <TimedTestController
              problemId={problemId.trim()}
              timeLimitMinutes={problemMeta.timeLimit}
              onAutoSubmit={() => {
                const fakeEvent = { preventDefault: () => {} } as React.FormEvent
                handleSubmit(fakeEvent)
              }}
              currentCode={codeContent}
              stageIndex={problemMeta?.stageIndex ?? 0}
              language={problemMeta?.language ?? undefined}
            />
          )}

          <div className="space-y-2">
            <Label htmlFor="problemId" className="text-[#1A1A1A] font-sans text-sm font-medium">
              Problem ID
            </Label>
            <Input
              id="problemId"
              value={problemId}
              onChange={(e) => setProblemId(e.target.value)}
              placeholder="e.g. 66f3a1b2c3d4e5f6a7b8c9d0"
              className="bg-[#FAF7F2] border-[#E8E2D9] text-[#1A1A1A] placeholder:text-[#A8A29E] font-sans focus:border-[#1A1A1A] focus:bg-white transition-colors"
            />
            {loadingMeta && <p className="text-xs text-[#78716C] font-sans">Loading problem info…</p>}
            {isCodingProblem && (
              <p className="text-xs text-[#3F3FF3] font-sans font-medium flex items-center gap-1">
                <Code className="h-3 w-3" />
                Coding problem — {problemMeta?.language && shortLanguageName(problemMeta.language)}
              </p>
            )}
            {problemMeta?.problemFormat === "db_query" && (
              <div className="space-y-1.5 pt-1">
                <p className="text-xs text-[#3F3FF3] font-sans font-medium flex items-center gap-1">
                  <Database className="h-3 w-3" />
                  Database Query — {problemMeta.dbType?.toUpperCase()} ({problemMeta.resultComparisonMode} comparison)
                </p>
                {problemMeta.title && <h4 className="text-sm font-semibold text-[#1A1A1A] font-sans">{problemMeta.title}</h4>}
                {problemMeta.description && <p className="text-xs text-[#78716C] font-sans">{problemMeta.description}</p>}
              </div>
            )}
          </div>

          {/* DB Query editor OR Coding editor OR text/file tabs */}
          {problemMeta?.stageSteps && <>
            <StageStepper steps={problemMeta.stageSteps} current={problemMeta.stageIndex ?? 0} busy={submitting || running || loadingMeta} onSelect={index => void selectStage(index)} />
            <p className="whitespace-pre-wrap text-sm">{problemMeta.description}</p>
            <HintBulb key={`${problemId}:${problemMeta.stageIndex ?? 0}`} problemId={problemId.trim()} stageIndex={problemMeta.stageIndex ?? 0} />
          </>}
          {problemMeta && isCodingProblem && <ExplainYourCodePanel key={`${problemId}:${mySubmissions[0]?.submittedAt ?? ""}`} problemId={problemId.trim()} />}
          {problemMeta?.problemFormat === "db_query" ? (
            <div className="space-y-4">
              <DbProblemEditor dbType={problemMeta.dbType === "mongodb" ? "mongodb" : "sql"} schemaDefinition={problemMeta.schemaDefinition || ""} problemId={problemId.trim()} value={codeContent} onChange={setCodeContent} />
            </div>
          ) : isCodingProblem ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-[#E8E2D9] overflow-hidden shadow-sm">
                {problemMeta?.language === "java" && (
                  <div className="bg-amber-50 border-b border-amber-200 px-3.5 py-2 text-xs text-amber-900 font-sans">
                    {problemMeta?.gradingMode === "function_signature"
                      ? "💡 Implement the required method inside class Solution."
                      : "⚠️ The public class must remain named Main for the judge runner to compile."}
                  </div>
                )}
                {editsFiles(problemMeta?.templateKind) ? (
                  <div className="h-[340px]">
                    <WorkspaceEditor value={codeContent} fallback={problemMeta?.starterCode?.[problemMeta?.language || "python"]} onChange={setCodeContent} dataFiles={problemMeta?.dataFiles} extensions={[integrity.extension]} />
                  </div>
                ) : (
                  <CodeMirror
                    value={codeContent}
                    onChange={setCodeContent}
                    extensions={[...editorLanguage(problemMeta?.language || "python"), integrity.extension]}
                    theme="dark"
                    height="300px"
                    placeholder={BOILERPLATES[problemMeta?.language || "python"] || "// Write your code here…"}
                    className="text-sm"
                  />
                )}
              </div>
              <FocusLossWarning show={integrity.warning} onDismiss={integrity.dismiss} />
              {problemMeta?.templateKind === "data_science" && <ReadOnlyFiles files={problemMeta.dataFiles ?? []} />}
              {problemMeta?.aiAssistant && <AiRoundPanel key={problemId.trim()} problemId={problemId.trim()} code={codeContent} language={problemMeta.language ?? ""} />}

              {/* Sample test cases (non-hidden only) */}
              {problemMeta?.gradingMode === "function_signature" && problemMeta.functionTestCases && problemMeta.functionTestCases.length > 0 ? (
                <div className="space-y-2">
                  <p className="text-xs text-[#78716C] font-sans font-semibold">Sample Test Cases (Visible)</p>
                  {problemMeta.functionTestCases.filter((tc) => !tc.hidden).map((tc, i) => (
                    <div key={i} className="rounded-xl border border-[#E8E2D9] bg-[#FAF7F2] p-3 grid grid-cols-2 gap-3">
                      <div>
                        <span className="text-xs text-[#78716C] font-sans">Input</span>
                        <pre className="text-xs text-[#1A1A1A] font-mono mt-1 whitespace-pre-wrap">{JSON.stringify(tc.inputs, null, 2)}</pre>
                      </div>
                      <div>
                        <span className="text-xs text-[#78716C] font-sans">Expected Output</span>
                        <pre className="text-xs text-[#1A1A1A] font-mono mt-1 whitespace-pre-wrap">{JSON.stringify(tc.expectedOutput)}</pre>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                problemMeta?.testCases && problemMeta.testCases.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs text-[#78716C] font-sans font-semibold">Sample Test Cases</p>
                    {problemMeta.testCases.map((tc, i) => (
                      <div key={i} className="rounded-xl border border-[#E8E2D9] bg-[#FAF7F2] p-3 grid grid-cols-2 gap-3">
                        <div>
                          <span className="text-xs text-[#78716C] font-sans">Input</span>
                          <pre className="text-xs text-[#1A1A1A] font-mono mt-1 whitespace-pre-wrap">{tc.input || "(empty)"}</pre>
                        </div>
                        <div>
                          <span className="text-xs text-[#78716C] font-sans">Expected Output</span>
                          <pre className="text-xs text-[#1A1A1A] font-mono mt-1 whitespace-pre-wrap">{tc.expectedOutput}</pre>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              )}
            </div>
          ) : isAnswerChallenge ? (
            <p role="status" className="rounded-xl border border-[#E8E2D9] bg-[#FAF7F2] px-4 py-3 text-sm text-[#1A1A1A] font-sans">
              This challenge is answered on its own page. Open the challenge link the company gave you.
            </p>
          ) : (
            <Tabs value={submitMode} onValueChange={(v) => setSubmitMode(v as "text" | "file")}>
              <TabsList className="bg-[#F5F2EC] border border-[#E8E2D9] mb-4 p-1 rounded-xl">
                <TabsTrigger value="text" className="data-[state=active]:bg-white data-[state=active]:text-[#1A1A1A] data-[state=active]:shadow-sm text-[#78716C] rounded-lg text-xs font-medium">
                  <FileText className="h-4 w-4 mr-2" />
                  Paste text
                </TabsTrigger>
                <TabsTrigger value="file" className="data-[state=active]:bg-white data-[state=active]:text-[#1A1A1A] data-[state=active]:shadow-sm text-[#78716C] rounded-lg text-xs font-medium">
                  <Upload className="h-4 w-4 mr-2" />
                  Upload file
                </TabsTrigger>
              </TabsList>

              <TabsContent value="text">
                <Textarea
                  value={textContent}
                  onChange={(e) => setTextContent(e.target.value)}
                  placeholder="Write or paste your solution here…"
                  className="min-h-[180px] bg-[#FAF7F2] border-[#E8E2D9] text-[#1A1A1A] placeholder:text-[#A8A29E] font-sans resize-none focus:border-[#1A1A1A] focus:bg-white transition-colors"
                />
              </TabsContent>

              <TabsContent value="file">
                <div className="space-y-3">
                  <div
                    className="rounded-xl border-2 border-dashed border-[#E8E2D9] bg-[#FAF7F2] hover:bg-[#F5F2EC] p-8 text-center cursor-pointer transition-colors"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload className="h-8 w-8 text-[#A8A29E] mx-auto mb-3" />
                    {selectedFile ? (
                      <p className="text-sm font-medium text-[#1A1A1A] font-sans">{selectedFile.name}</p>
                    ) : (
                      <>
                        <p className="text-sm text-[#1A1A1A] font-sans">Click to pick a file</p>
                        <p className="text-xs text-[#78716C] font-sans mt-1">PDF, PPTX, DOCX, PNG, JPG — max 15 MB</p>
                      </>
                    )}
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.pptx,.docx,.png,.jpg,.jpeg"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null
                      if (f) {
                        const ext = (f.name.split(".").pop() || "").toLowerCase()
                        const allowed = ["pdf", "pptx", "docx", "png", "jpg", "jpeg"]
                        if (!allowed.includes(ext)) {
                          setSubmitStatus({
                            kind: "error",
                            message: `Unsupported file type: .${ext}. Only PDF, PPTX, DOCX, PNG, and JPG files are accepted.`,
                          })
                          setSelectedFile(null)
                          if (fileInputRef.current) fileInputRef.current.value = ""
                          return
                        }
                      }
                      setSelectedFile(f)
                      setSubmitStatus(null)
                    }}
                  />
                  {selectedFile && (
                    <button
                      type="button"
                      className="text-xs text-[#78716C] hover:text-[#1A1A1A] underline font-sans"
                      onClick={() => {
                        setSelectedFile(null)
                        if (fileInputRef.current) fileInputRef.current.value = ""
                      }}
                    >
                      Remove file
                    </button>
                  )}
                </div>
              </TabsContent>
            </Tabs>
          )}

          {/* Coding test results */}
          {codingResult && (
            <div className="space-y-2">
              {codingResult.testResults.map((r, i) => (
                <div key={i} className={`rounded-lg border px-3.5 py-2.5 text-xs font-sans ${r.passed ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-800"}`}>
                  {r.hidden ? (
                    <span className={r.passed ? "text-emerald-700 font-medium" : "text-red-700 font-medium"}>
                      Hidden test case — {r.passed ? "Passed ✓" : "Failed ✗"}
                    </span>
                  ) : (
                    <div className="space-y-1">
                      <span className={r.passed ? "text-emerald-700 font-medium" : "text-red-700 font-medium"}>
                        Test {i + 1} — {r.passed ? "Passed ✓" : "Failed ✗"}
                      </span>
                      <div className="grid grid-cols-3 gap-2 mt-1">
                        <div><span className="text-[#78716C]">Input:</span> <pre className="text-[#1A1A1A] whitespace-pre-wrap">{r.functionInputs ? JSON.stringify(r.functionInputs) : r.input}</pre></div>
                        <div><span className="text-[#78716C]">Expected:</span> <pre className="text-[#1A1A1A] whitespace-pre-wrap">{r.expectedOutput}</pre></div>
                        <div><span className="text-[#78716C]">Got:</span> <pre className="text-[#1A1A1A] whitespace-pre-wrap">{r.actualOutput}</pre></div>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-3">
            {isCodingProblem && (
              <Button
                type="button"
                variant="outline"
                disabled={submitting || running}
                onClick={handleRun}
                className="rounded-full border border-[#E8E2D9] bg-white text-[#1A1A1A] hover:bg-[#F5F2EC] font-sans text-xs font-medium py-2 px-5 transition-colors disabled:opacity-60"
              >
                {running ? "Running…" : "Run Code (Visible Cases)"}
              </Button>
            )}
            {!isAnswerChallenge && <Button
              type="submit"
              disabled={submitting || running}
              className="rounded-full bg-black text-white hover:bg-zinc-800 font-sans text-xs font-medium py-2 px-6 transition-colors disabled:opacity-60"
            >
              {submitting
                ? isCodingProblem ? "Submitting…" : submitMode === "file" ? "Reading your file…" : "Submitting…"
                : "Submit Solution"}
            </Button>}
          </div>
        </form>
      </Card>

      {/* ── My submissions list ── */}
      <Card className="rounded-2xl border border-[#E8E2D9] bg-white p-6 sm:p-8 shadow-sm">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FAF7F2] border border-[#E8E2D9] text-[#1A1A1A]">
              <CheckCircle2 className="h-5 w-5" />
            </div>
            <h2 className="font-serif text-2xl font-normal tracking-tight text-[#1A1A1A]">My Submissions</h2>
          </div>
          <button
            onClick={fetchMine}
            className="text-xs text-[#78716C] hover:text-[#1A1A1A] flex items-center gap-1 font-sans transition-colors"
          >
            <RefreshCw className="h-3 w-3" />
            Refresh
          </button>
        </div>

        {loadingMine ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-16 w-full rounded-xl bg-[#F5F2EC]" />
            ))}
          </div>
        ) : mineError ? (
          <StatusBanner kind="error">{mineError}</StatusBanner>
        ) : mySubmissions.length === 0 ? (
          <div className="text-center py-10">
            <FileText className="h-10 w-10 text-[#D6D0C7] mx-auto mb-3" />
            <p className="text-[#78716C] font-sans text-sm">No submissions yet.</p>
            <p className="text-[#A8A29E] font-sans text-xs mt-1">Submit your first solution above.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {mySubmissions.map((sub) => (
              <div key={sub._id} className={`rounded-xl border px-5 py-4 transition-all ${sub.status === "failed_gate" ? "border-red-200 bg-red-50/40" : "border-[#E8E2D9] bg-[#FAF7F2] hover:bg-white hover:shadow-sm"}`}>
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#1A1A1A] font-sans truncate">{problemTitle(sub)}</p>
                    <p className="text-xs text-[#78716C] font-sans mt-0.5">
                      {sub.code ? `Code (${sub.language ? shortLanguageName(sub.language) : "CODE"})` : sub.fileType ? `File upload (${sub.fileType.toUpperCase()})` : "Text submission"}
                      {" · "}
                      {new Date(sub.submittedAt).toLocaleDateString()}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {sub.status === "scored" && (
                      <BandBadge band={sub.aiScoreBand} tier={sub.correctnessTierLabel} />
                    )}
                    {sub.correctnessGatePassed !== null && sub.correctnessGatePassed !== undefined && (
                      <Badge className={`text-xs border ${sub.correctnessGatePassed ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-red-50 text-red-700 border-red-200"}`}>
                        {sub.correctnessScore !== undefined ? `${Math.round(sub.correctnessScore * 100)}% tests` : sub.correctnessGatePassed ? "✓" : "✗"}
                      </Badge>
                    )}
                    <Badge
                      className={`text-xs border ${
                        sub.status === "scored" ? "bg-blue-50 text-blue-700 border-blue-200"
                        : sub.status === "failed_gate" ? "bg-red-50 text-red-700 border-red-200"
                        : "bg-white text-[#78716C] border-[#E8E2D9]"
                      }`}
                    >
                      {sub.status}
                    </Badge>
                    {sub.autoPromoted && (
                      <Badge className="bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-semibold">
                        Auto-Submitted from Draft
                      </Badge>
                    )}
                  </div>
                </div>
                {sub.autoPromoted && (
                  <div className="mt-2 text-xs text-amber-900 bg-amber-50/80 border border-amber-200 rounded-lg p-2.5 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>{sub.autoPromotionReason || "Your test was auto-submitted from your last saved draft after your connection was lost."}</span>
                  </div>
                )}
                {sub.status === "scored" && sub.aiRationale && (
                  <p className="mt-2.5 text-xs text-[#78716C] font-sans line-clamp-2">{sub.aiRationale}</p>
                )}
                {sub.status === "failed_gate" && (
                  <p className="mt-1.5 text-xs text-red-700 font-sans">Code did not pass all test cases — not eligible for ranking</p>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// MY PROBLEMS LIST TABLE (Part C)
// ═══════════════════════════════════════════════════════════════════════════

interface ProblemListItem {
  id: string
  title: string
  description?: string
  format: string
  answerKind?: AnswerKind | null
  companyName?: string | null
  companyLogoUrl?: string | null
  className?: string | null
  postedAt?: string
  gradingMode?: string | null
  language?: string | null
  difficulty?: string
  status?: string
  state?: ChallengeState
  submissionCount?: number
  isDbProblem?: boolean
  createdAt?: string
}

const STATE_BADGE: Record<ChallengeState, { label: string; className: string }> = {
  open: { label: "Open", className: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  not_open: { label: "Not open yet", className: "bg-amber-50 text-amber-700 border-amber-200" },
  closed: { label: "Closed", className: "bg-[#F5F2EC] text-[#57534E] border-[#E8E2D9]" },
  draft: { label: "Draft", className: "bg-[#F5F2EC] text-[#57534E] border-[#E8E2D9]" },
}

function MyProblemsList({
  onSelectProblem,
  selectedProblemId,
  refreshKey,
  isMentor,
  studentMode,
}: {
  onSelectProblem: (id: string, isDb: boolean) => void
  selectedProblemId: string | null
  refreshKey: number
  isMentor?: boolean
  studentMode?: boolean
}) {
  const [problems, setProblems] = useState<ProblemListItem[]>([])
  // An owner's list comes one page at a time. A student's comes whole, without a total.
  const [paging, setPaging] = useState({ page: 1, total: 0, hasMore: false, loadingMore: false, error: "" })
  const [loading, setLoading] = useState(true)
  const { pilotMode } = useAuth()
  const pilotMentor = Boolean(isMentor && pilotMode)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [sharePanelId, setSharePanelId] = useState<string | null>(null)
  const [editPanelId, setEditPanelId] = useState<string | null>(null)
  const [shareInfo, setShareInfo] = useState<Record<string, { shareCode: string; url: string; expiresAt: string | null; revokedAt: string | null }>>({})
  const [shareQrDataUrl, setShareQrDataUrl] = useState<string | null>(null)
  const [shareExpiryInput, setShareExpiryInput] = useState("")
  const [shareError, setShareError] = useState("")
  const [pendingShareAction, setPendingShareAction] = useState<{ problemId: string; action: "regenerate" | "revoke" } | null>(null)
  const shareActionTriggerRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    const info = sharePanelId ? shareInfo[sharePanelId] : null
    if (!info || typeof window === "undefined") {
      setShareQrDataUrl(null)
      return
    }
    let active = true
    void generateChallengeShareQr(window.location.origin, info.url)
      .then(({ dataUrl }) => { if (active) setShareQrDataUrl(dataUrl) })
      .catch(() => { if (active) setShareQrDataUrl(null) })
    return () => { active = false }
  }, [sharePanelId, shareInfo])

  async function loadShare(id: string) {
    setShareError("")
    setSharePanelId(id)
    try {
      const response = await fetch(`/api/problems/${id}/share`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error ?? "Could not load challenge link.")
      setShareInfo((current) => ({ ...current, [id]: data }))
      setShareExpiryInput(data.expiresAt ? new Date(data.expiresAt).toISOString().slice(0, 16) : "")
    } catch (error) { setShareError(error instanceof Error ? error.message : "Could not load challenge link.") }
  }

  async function updateShare(id: string, action: string, expiresAt?: string | null) {
    setShareError("")
    try {
      const response = await fetch(`/api/problems/${id}/share`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...(action === "expiry" ? { expiresAt } : {}) }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error ?? "Could not update challenge link.")
      setShareInfo((current) => ({ ...current, [id]: data }))
    } catch (error) { setShareError(error instanceof Error ? error.message : "Could not update challenge link.") }
  }

  function confirmShareAction() {
    if (!pendingShareAction) return
    const { problemId, action } = pendingShareAction
    setPendingShareAction(null)
    void updateShare(problemId, action)
  }

  useEffect(() => {
    async function loadProblems() {
      setLoading(true)
      try {
        const res = await fetch("/api/problems")
        if (res.ok) {
          const json = await res.json()
          if (json.success && Array.isArray(json.problems)) {
            setProblems(json.problems)
            setPaging({ page: 1, total: json.total ?? json.problems.length, hasMore: Boolean(json.hasMore), loadingMore: false, error: "" })
          }
        }
      } catch (err) {
        console.error("Failed to load problems list:", err)
      } finally {
        setLoading(false)
      }
    }
    loadProblems()
  }, [refreshKey])

  async function loadMore() {
    setPaging((current) => ({ ...current, loadingMore: true, error: "" }))
    try {
      const res = await fetch(`/api/problems?page=${paging.page + 1}`)
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? "Could not load more challenges.")
      // A challenge posted meanwhile pushes one already shown onto this page.
      setProblems((current) => [...current, ...(json.problems as ProblemListItem[]).filter((next) => !current.some((shown) => shown.id === next.id))])
      setPaging({ page: json.page, total: json.total ?? 0, hasMore: Boolean(json.hasMore), loadingMore: false, error: "" })
    } catch (err) {
      setPaging((current) => ({ ...current, loadingMore: false, error: err instanceof Error ? err.message : "Could not load more challenges." }))
    }
  }

  const copyId = (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    navigator.clipboard.writeText(id)
    setCopiedId(id)
    setTimeout(() => setCopiedId(null), 1500)
  }

  if (loading) {
    return (
      <div className="space-y-3 pt-2">
        {[1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-16 w-full rounded-xl bg-[#F5F2EC]" />
        ))}
      </div>
    )
  }

  if (problems.length === 0) {
    if (studentMode) {
      return (
        <div className="rounded-xl border border-[#E8E2D9] bg-[#FAF7F2] p-6 text-center">
          <p className="text-sm text-[#78716C]">No problems yet — check back soon</p>
        </div>
      )
    }
    return (
      <div className="rounded-xl border border-[#E8E2D9] bg-[#FAF7F2] p-8 text-center space-y-2">
        <FileText className="h-8 w-8 text-[#A8A29E] mx-auto" />
        <h4 className="text-sm font-semibold text-[#1A1A1A]">
          {isMentor ? "No challenges posted yet" : "No challenges yet"}
        </h4>
        <p className="text-xs text-[#78716C] max-w-sm mx-auto">
          {pilotMentor
            ? "Create your first challenge using the + Add Challenge button above."
            : isMentor
            ? "Create your first challenge using the + Add Challenge button above."
            : "Create your first challenge using the Create challenge button above."}
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-xs text-[#78716C] px-1">
        <span>
          Showing {problems.length}{paging.hasMore ? ` of ${paging.total}` : ""} {studentMode ? "problem(s)" : "challenge(s)"}
        </span>
      </div>

      <div className="divide-y divide-[#E8E2D9] rounded-xl border border-[#E8E2D9] bg-white overflow-hidden shadow-sm">
        {problems.map((prob) => {
          const isSelected = selectedProblemId === prob.id
          if (studentMode) {
            return (
              <button
                type="button"
                key={prob.id}
                onClick={() => onSelectProblem(prob.id, prob.format === "sql" || prob.format === "mongodb")}
                className={`w-full p-4 text-left transition-colors flex items-center justify-between gap-3 ${isSelected ? "bg-[#FAF7F2] border-l-4 border-l-[#1A1A1A]" : "hover:bg-[#FAF7F2]"}`}
              >
                <span className="min-w-0 space-y-1">
                  <span className="block truncate text-sm font-semibold text-[#1A1A1A]">{prob.title}</span>
                  <span className="flex flex-wrap gap-2 text-xs text-[#78716C]">
                    <span>{prob.format.toUpperCase()}</span>
                    <CompanyByline name={prob.companyName} url={prob.companyLogoUrl} className="font-medium text-[#1A1A1A]" />
                    {!prob.companyName && prob.className && <span>• {prob.className}</span>}
                    {prob.postedAt && <span>• {new Date(prob.postedAt).toLocaleDateString()}</span>}
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-[#78716C]" />
              </button>
            )
          }
          let formatBadgeText = prob.format.toUpperCase()
          if (prob.format === "coding") {
            formatBadgeText = prob.gradingMode === "function_signature" ? "CODING (FUNC)" : "CODING (STDIN)"
          } else if (prob.format === "sql") {
            formatBadgeText = "SQL QUERY"
          } else if (prob.format === "mongodb") {
            formatBadgeText = "MONGO DB"
          } else if (prob.answerKind === "multiple_choice") {
            formatBadgeText = "MULTIPLE CHOICE"
          } else if (prob.answerKind === "written") {
            formatBadgeText = "WRITTEN ANSWER"
          }

          return (
            <div
              key={prob.id}
              id={`problem-${prob.id}`}
              data-testid="mentor-problem-card"
              className={`p-4 sm:p-5 transition-all flex flex-col gap-3 ${
                isSelected ? "bg-[#FAF7F2] border-l-4 border-l-[#1A1A1A]" : "hover:bg-[#FAF7F2]"
              }`}
            >
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-semibold text-sm text-[#1A1A1A] font-sans truncate">{prob.title}</h3>
                  <Badge
                    variant="outline"
                    className={`text-[10px] uppercase font-bold border px-2 py-0.5 ${
                      prob.difficulty === "Easy"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : prob.difficulty === "Hard"
                        ? "bg-red-50 text-red-700 border-red-200"
                        : "bg-amber-50 text-amber-700 border-amber-200"
                    }`}
                  >
                    {prob.difficulty}
                  </Badge>
                  <Badge
                    variant="outline"
                    className="text-[10px] font-mono border-[#E8E2D9] bg-[#FAF7F2] text-[#57534E] px-2 py-0.5"
                  >
                    {formatBadgeText}
                  </Badge>
                  {!isMentor && prob.state && (
                    <Badge variant="outline" className={`px-2 py-0.5 text-[10px] font-bold uppercase ${STATE_BADGE[prob.state].className}`}>
                      {STATE_BADGE[prob.state].label}
                    </Badge>
                  )}
                </div>

                <div className="flex items-center gap-3 text-xs text-[#78716C] font-mono flex-wrap">
                  <button
                    type="button"
                    onClick={(e) => copyId(prob.id, e)}
                    className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FAF7F2] border border-[#E8E2D9] text-[#1A1A1A] hover:bg-[#F5F2EC] transition-colors cursor-pointer text-[11px]"
                    title="Click to copy ID"
                  >
                    <span>ID: {prob.id}</span>
                    {copiedId === prob.id ? (
                      <Check className="h-3 w-3 text-emerald-600" />
                    ) : (
                      <Copy className="h-3 w-3 opacity-60" />
                    )}
                  </button>
                  <span>•</span>
                  <span>{prob.submissionCount ?? 0} Submission(s)</span>
                  <span>•</span>
                  <span>{prob.createdAt && new Date(prob.createdAt).toLocaleDateString()}</span>
                </div>
              </div>

              <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                {(prob.format === "coding" || prob.answerKind) && <Button size="sm" variant="outline" onClick={() => setEditPanelId(editPanelId === prob.id ? null : prob.id)} className="text-xs">{editPanelId === prob.id ? "Close Edit" : "Edit"}</Button>}
                {(isMentor || prob.format !== "open_ended" || prob.answerKind) && <Button size="sm" variant="outline" onClick={() => sharePanelId === prob.id ? setSharePanelId(null) : void loadShare(prob.id)} className="text-xs">{sharePanelId === prob.id ? "Close Link" : "Share Link"}</Button>}
                <Button
                  size="sm"
                  onClick={() => onSelectProblem(prob.id, Boolean(prob.isDbProblem))}
                  className={`text-xs font-medium rounded-full cursor-pointer transition-colors ${
                    isSelected
                      ? "bg-black text-white hover:bg-zinc-800"
                      : "border border-[#E8E2D9] bg-white text-[#1A1A1A] hover:bg-[#F5F2EC]"
                  }`}
                >
                  <ArrowUpRight className="h-3.5 w-3.5 mr-1" />
                  {isSelected ? "Inspecting" : "Inspect Submissions"}
                </Button>
              </div>
              </div>
              {editPanelId === prob.id && (prob.answerKind
                ? <EditAnswerPanel problemId={prob.id} kind={prob.answerKind} locked={Boolean(prob.submissionCount)} onSaved={(title) => setProblems((current) => current.map((item) => item.id === prob.id ? { ...item, title } : item))} />
                : <EditChallengePanel problemId={prob.id} onSaved={(title) => setProblems((current) => current.map((item) => item.id === prob.id ? { ...item, title } : item))} />)}
              {sharePanelId === prob.id && <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-4 text-sm">
                {shareError && <p role="alert" className="mb-2 text-red-700">{shareError}</p>}
                {shareInfo[prob.id] ? <>
                  <div className="flex flex-wrap items-center gap-2"><span className="font-medium">Code</span><code className="rounded bg-white px-2 py-1 font-mono">{shareInfo[prob.id].shareCode}</code><Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(shareInfo[prob.id].shareCode)}>Copy code</Button><Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(`${window.location.origin}${shareInfo[prob.id].url}`)}>Copy link</Button></div>
                  {isMentor && shareQrDataUrl && <div className="mt-3 flex items-center gap-3 rounded-lg border border-indigo-100 bg-white p-3">
                    <img data-share-url={buildChallengeShareUrl(window.location.origin, shareInfo[prob.id].url)} src={shareQrDataUrl} alt="QR code for challenge share link" className="h-28 w-28 rounded border border-indigo-100" />
                    <p className="text-xs text-indigo-900">Scan to open this challenge link.</p>
                  </div>}
                  <div className="mt-3 flex flex-wrap items-center gap-2"><label className="text-xs" htmlFor={`share-expiry-${prob.id}`}>Expires</label><input id={`share-expiry-${prob.id}`} type="datetime-local" value={shareExpiryInput} onChange={(e) => setShareExpiryInput(e.target.value)} className="rounded border border-indigo-200 bg-white px-2 py-1 text-xs"/><Button size="sm" variant="outline" onClick={() => void updateShare(prob.id, "expiry", shareExpiryInput ? new Date(shareExpiryInput).toISOString() : null)}>Save expiry</Button><Button size="sm" variant="outline" onClick={(event) => { shareActionTriggerRef.current = event.currentTarget; setPendingShareAction({ problemId: prob.id, action: "regenerate" }) }}>Regenerate</Button><Button size="sm" variant="outline" onClick={(event) => { shareActionTriggerRef.current = event.currentTarget; setPendingShareAction({ problemId: prob.id, action: "revoke" }) }}>Revoke</Button></div>
                  <p className="mt-2 text-xs text-indigo-800">{shareInfo[prob.id].revokedAt ? "Revoked — regenerate to allow new students." : shareInfo[prob.id].expiresAt ? `Expires ${new Date(shareInfo[prob.id].expiresAt as string).toLocaleString()}` : "No expiry"}</p>
                </> : <p className="text-xs text-indigo-800">Loading link settings…</p>}
              </div>}
            </div>
          )
        })}
      </div>
      {paging.error && <StatusBanner kind="error">{paging.error}</StatusBanner>}
      {paging.hasMore && (
        <Button type="button" variant="outline" size="sm" disabled={paging.loadingMore} onClick={() => void loadMore()} className="w-full text-xs">
          {paging.loadingMore ? "Loading…" : `Load more (${problems.length} of ${paging.total})`}
        </Button>
      )}
      <Dialog open={pendingShareAction !== null} onOpenChange={(open) => { if (!open) setPendingShareAction(null) }}>
        <DialogContent
          showCloseButton={false}
          aria-describedby="share-action-description"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            shareActionTriggerRef.current?.focus()
            shareActionTriggerRef.current = null
          }}
        >
          <DialogHeader>
            <DialogTitle>{pendingShareAction?.action === "regenerate" ? "Regenerate challenge link?" : "Revoke challenge link?"}</DialogTitle>
            <DialogDescription id="share-action-description">
              {pendingShareAction?.action === "regenerate"
                ? "The old code and link will stop working. Students who already opened the problem with the old code will lose access."
                : "The code will stop working. Students who already opened the problem with this code will lose access."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPendingShareAction(null)}>Cancel</Button>
            <Button type="button" variant="destructive" onClick={confirmShareAction}>
              {pendingShareAction?.action === "regenerate" ? "Regenerate link" : "Revoke link"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// HIRING MANAGER — Variant generator (P3)
// ═══════════════════════════════════════════════════════════════════════════

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- not mounted yet. This is the UI half of the AI variant generator that app/api/problems/create-with-variants already serves; keep it until the per-student seeded-variant work wires it up.
function VariantGeneratorForm({ onCreated, isMentor }: { onCreated: () => void; isMentor?: boolean }) {
  const [rawBrief, setRawBrief] = useState("")
  const [variantCount, setVariantCount] = useState(3)
  const [difficulty, setDifficulty] = useState("Medium")
  const [problemFormat, setProblemFormat] = useState<"open_ended" | "coding">("open_ended")
  const [codingLanguage, setCodingLanguage] = useState("python")
  const [generating, setGenerating] = useState(false)
  const [genStatus, setGenStatus] = useState<{ kind: "error" | "success"; message: string } | null>(null)
  const [showResend, setShowResend] = useState(false)
  const [resendCooldown, setResendCooldown] = useState(false)

  // Editable review state after generation
  const [generatedVariants, setGeneratedVariants] = useState<Variant[]>([])
  const [generatedSkills, setGeneratedSkills] = useState<SkillEntry[]>([])
  const [savedProblemId, setSavedProblemId] = useState<string | null>(null)

  async function handleResend() {
    setResendCooldown(true)
    try {
      const res = await fetch("/api/user/resend-verification", { method: "POST" })
      const json = await res.json().catch(() => ({}))
      setGenStatus({
        kind: res.ok ? "success" : "error",
        message: res.ok ? "Verification email sent — check your inbox." : (json.error ?? "Could not resend."),
      })
    } catch {
      setGenStatus({ kind: "error", message: "Network error." })
    }
    setTimeout(() => setResendCooldown(false), 120_000)
  }

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault()
    setGenStatus(null)
    setShowResend(false)
    setGeneratedVariants([])
    setGeneratedSkills([])
    setSavedProblemId(null)

    if (!rawBrief.trim()) {
      setGenStatus({ kind: "error", message: `Please provide ${isMentor ? "a challenge" : "a problem"} brief.` })
      return
    }

    setGenerating(true)
    try {
      const res = await fetch("/api/problems/create-with-variants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawData: rawBrief.trim(),
          variantCount,
          difficulty,
          problemFormat,
          language: problemFormat === "coding" ? codingLanguage : undefined,
        }),
      })
      const json = await res.json().catch(() => ({}))

      if (res.status === 403) {
        if (json.error?.toLowerCase().includes("verify")) {
        setGenStatus({ kind: "error", message: `Please verify your email before posting ${isMentor ? "challenges" : "problems"}.` })
          setShowResend(true)
          return
        }
        setGenStatus({ kind: "error", message: json.error ?? "Permission denied." })
        return
      }
      if (!res.ok || !json.success) {
        throw new Error(json.error ?? "Variant generation failed.")
      }

      setGeneratedVariants(json.ai.variants ?? [])
      setGeneratedSkills(json.ai.requiredSkillsExtracted ?? [])
      setSavedProblemId(json.problem._id)
      setGenStatus({ kind: "success", message: `${isMentor ? "Challenge" : "Problem"} saved (ID: ${json.problem._id}). Review below.` })
      setRawBrief("")
      onCreated()
    } catch (err) {
      setGenStatus({ kind: "error", message: err instanceof Error ? err.message : "Generation failed." })
    } finally {
      setGenerating(false)
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={handleGenerate} className="space-y-4">
        {genStatus && (
          <div className="space-y-2">
            <StatusBanner kind={genStatus.kind}>{genStatus.message}</StatusBanner>
            {showResend && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={resendCooldown}
                onClick={handleResend}
                className="rounded-full border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 font-sans text-xs"
              >
                {resendCooldown ? "Email sent — check inbox" : "Resend verification email"}
              </Button>
            )}
          </div>
        )}

        {/* Format Toggle */}
        <div className="space-y-1.5">
          <label className="text-xs text-[#78716C] font-sans font-medium">Format</label>
          <div className="flex gap-2">
            <Button
              type="button"
              variant={problemFormat === "open_ended" ? "default" : "outline"}
              size="sm"
              onClick={() => setProblemFormat("open_ended")}
              className={`rounded-full text-xs font-sans ${problemFormat === "open_ended" ? "bg-black text-white hover:bg-zinc-800" : "border-[#E8E2D9] bg-white text-[#1A1A1A] hover:bg-[#FAF7F2]"}`}
            >
              <FileText className="h-3.5 w-3.5 mr-1.5" />
              Open-Ended
            </Button>
            <Button
              type="button"
              variant={problemFormat === "coding" ? "default" : "outline"}
              size="sm"
              onClick={() => setProblemFormat("coding")}
              className={`rounded-full text-xs font-sans ${problemFormat === "coding" ? "bg-black text-white hover:bg-zinc-800" : "border-[#E8E2D9] bg-white text-[#1A1A1A] hover:bg-[#FAF7F2]"}`}
            >
              <Code className="h-3.5 w-3.5 mr-1.5" />
              Coding
            </Button>
          </div>
        </div>

        {problemFormat === "coding" && (
          <div className="space-y-1.5">
            <label className="text-xs text-[#78716C] font-sans font-medium">Target Language</label>
            <select
              value={codingLanguage}
              onChange={(e) => setCodingLanguage(e.target.value)}
              className="w-full rounded-md border border-[#E8E2D9] bg-white px-3 py-2 text-xs text-[#1A1A1A] font-sans focus:border-black"
            >
              {CHALLENGE_LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>{CHALLENGE_LANGUAGE_LABELS[lang]}</option>
              ))}
            </select>
          </div>
        )}

        <div className="space-y-2">
          <Label className="text-[#1A1A1A] font-sans text-sm font-medium">{isMentor ? "Challenge brief" : "Problem brief"}</Label>
          <Textarea
            value={rawBrief}
            onChange={(e) => setRawBrief(e.target.value)}
            placeholder={isMentor ? "Paste or write your raw challenge brief here. Shellfish will extract skills and generate variants…" : "Paste or write your raw problem brief here. Shellfish will extract skills and generate variants…"}
            className="min-h-[160px] bg-white border-[#E8E2D9] text-[#1A1A1A] placeholder:text-[#A8A29E] font-sans resize-none focus:border-black"
          />
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label className="text-[#1A1A1A] font-sans text-sm font-medium">Number of variants (1–5)</Label>
            <Input
              type="number"
              min={1}
              max={5}
              value={variantCount}
              onChange={(e) => setVariantCount(Math.min(5, Math.max(1, Number(e.target.value))))}
              className="bg-white border-[#E8E2D9] text-[#1A1A1A] font-sans focus:border-black"
            />
          </div>
          <div className="space-y-2">
            <Label className="text-[#1A1A1A] font-sans text-sm font-medium">Difficulty</Label>
            <Select value={difficulty} onValueChange={setDifficulty}>
              <SelectTrigger className="bg-white border-[#E8E2D9] text-[#1A1A1A]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="bg-white border border-[#E8E2D9] text-[#1A1A1A]">
                <SelectItem value="Easy">Easy</SelectItem>
                <SelectItem value="Medium">Medium</SelectItem>
                <SelectItem value="Hard">Hard</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <Button
          type="submit"
          disabled={generating}
          className="rounded-full bg-black text-white hover:bg-zinc-800 disabled:opacity-60 text-xs px-5 py-2 font-medium"
        >
          <Sparkles className="h-4 w-4 mr-2" />
          {generating ? "Generating variants…" : "Generate with AI"}
        </Button>
      </form>

      {/* ── AI-generated review panel ── */}
      {generatedVariants.length > 0 && (
        <div className="space-y-5 border-t border-[#E8E2D9] pt-5">
          <div>
            <p className="text-xs text-[#78716C] font-sans mb-1">{isMentor ? "Saved Challenge ID" : "Saved Problem ID"}</p>
            <code className="text-xs text-[#1A1A1A] bg-[#FAF7F2] border border-[#E8E2D9] rounded px-2 py-0.5 font-mono">{savedProblemId}</code>
          </div>

          {/* Extracted skills */}
          <div>
            <p className="text-sm font-semibold text-[#1A1A1A] font-sans mb-2">
              AI-extracted required skills{" "}
              <span className="text-xs text-[#78716C] font-normal">(AI suggestion — editable for reference)</span>
            </p>
            <div className="flex flex-wrap gap-2">
              {generatedSkills.map((skill, i) => (
                <div key={i} className="flex items-center gap-1.5 rounded-full bg-[#FAF7F2] border border-[#E8E2D9] px-3 py-1">
                  <input
                    className="bg-transparent text-xs text-[#1A1A1A] font-sans outline-none w-24"
                    value={skill.name}
                    onChange={(e) =>
                      setGeneratedSkills((prev) =>
                        prev.map((s, idx) => (idx === i ? { ...s, name: e.target.value } : s))
                      )
                    }
                  />
                  <span className="text-[#78716C] text-xs">×{skill.weight}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Variants */}
          <div>
            <p className="text-sm font-semibold text-[#1A1A1A] font-sans mb-3">Generated variants</p>
            <div className="space-y-3">
              {generatedVariants.map((v, i) => (
                <div
                  key={v.variantId}
                  className={`rounded-2xl border p-4 space-y-2 shadow-xs ${
                    v.generationFailed
                      ? "border-red-200 bg-red-50/50"
                      : "border-[#E8E2D9] bg-[#FAF7F2]"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-[#78716C] font-sans">Variant {i + 1}</span>
                    {v.generationFailed && (
                      <Badge className="text-xs border-0 bg-red-100 text-red-700 flex items-center gap-1">
                        <AlertCircle className="h-3 w-3" />
                        Failed to generate
                      </Badge>
                    )}
                  </div>
                  {v.generationFailed ? (
                    <p className="text-xs text-red-600 font-sans">
                      This variant failed to generate. You can re-run the brief to retry.
                    </p>
                  ) : (
                    <>
                      <input
                        className="w-full bg-transparent text-sm font-semibold text-[#1A1A1A] font-sans outline-none border-b border-[#E8E2D9] pb-1"
                        value={v.title}
                        onChange={(e) =>
                          setGeneratedVariants((prev) =>
                            prev.map((x, idx) => (idx === i ? { ...x, title: e.target.value } : x))
                          )
                        }
                      />
                      <Textarea
                        value={v.description}
                        onChange={(e) =>
                          setGeneratedVariants((prev) =>
                            prev.map((x, idx) => (idx === i ? { ...x, description: e.target.value } : x))
                          )
                        }
                        className="min-h-[80px] bg-white border-[#E8E2D9] text-[#1A1A1A] text-xs font-sans resize-none focus:border-black"
                      />
                    </>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// HIRING MANAGER — Submissions panel for a single problem (P2)
// ═══════════════════════════════════════════════════════════════════════════

/** Shortlisting is what reveals a candidate to a company (lib/blindReview). */
async function saveShortlist(problemId: string, submissionId: string, shortlisted: boolean) {
  const res = await fetch(`/api/submissions/for-problem/${problemId}/${submissionId}/shortlist`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ shortlisted }),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error ?? "Could not update the shortlist.")
}

function SubmissionsPanel({ problemId }: { problemId: string }) {
  const [submissions, setSubmissions] = useState<Submission[]>([])
  const [loading, setLoading] = useState(true)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [ranking, setRanking] = useState(false)
  const [rankStatus, setRankStatus] = useState<{ kind: "error" | "success" | "info"; message: string } | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  // Which student's skill profile is open, by submission id. The profile is
  // fetched per student and the server decides whether this reviewer may see it.
  const [profileFor, setProfileFor] = useState<string | null>(null)
  // Owner-only similarity counts, fetched once per problem: the comparison is
  // quadratic, so it is not part of the paginated list query.
  const [similarityCounts, setSimilarityCounts] = useState<Record<string, number>>({})
  const [paging, setPaging] = useState({ page: 1, total: 0, hasMore: false, loadingMore: false })
  const [details, setDetails] = useState<Record<string, { status: "loading" | "error" | "ready"; submission?: Submission }>>({})
  const [results, setResults] = useState<RankingResults | null>(null)
  const [releasing, setReleasing] = useState(false)
  const [confirmUnavailable, setConfirmUnavailable] = useState<UnavailableRow[] | null>(null)
  const [shortlisting, setShortlisting] = useState<string | null>(null)
  const [answerKind, setAnswerKind] = useState<AnswerKind | null>(null)
  const pollRef = useRef<{ cancelled: boolean } | null>(null)

  useEffect(() => {
    loadSubmissions()
    // Resume polling if a ranking job is still running for this problem.
    void fetch(`/api/submissions/rank/${problemId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => { if (json?.job?.status === "running") void pollRankJob(json.job.jobId) })
      .catch(() => {})
    return () => { if (pollRef.current) pollRef.current.cancelled = true }
  // Intentionally keyed on problemId only: re-running on the callbacks would refetch on every render.
  }, [problemId])

  // The server returns one page of the ranked list (pass rate, then AI score, then earliest)
  // with row fields only; code, test results and attempts load when Details opens.
  async function fetchPage(page: number) {
    const res = await fetch(`/api/submissions/for-problem/${problemId}?page=${page}&pageSize=50`)
    const json = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(json.error ?? "Failed to load submissions.")
    return json as { submissions: Submission[]; page: number; total: number; hasMore: boolean; results?: RankingResults; answerKind?: AnswerKind | null }
  }

  async function loadSubmissions() {
    setLoading(true)
    setFetchError(null)
    setDetails({})
    try {
      const json = await fetchPage(1)
      setSubmissions(json.submissions ?? [])
      setResults(json.results ?? null)
      setAnswerKind(json.answerKind ?? null)
      setPaging({ page: 1, total: json.total ?? 0, hasMore: Boolean(json.hasMore), loadingMore: false })
      void loadSimilarityCounts()
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : "Unknown error")
    } finally {
      setLoading(false)
    }
  }

  /**
   * The owner-only similarity counts. Fetched once per problem rather than with
   * each page, because the comparison is quadratic; a failure here leaves the
   * list exactly as it was, since the indicator is an aid and not a result.
   */
  async function loadSimilarityCounts() {
    try {
      const res = await fetch(`/api/problems/${problemId}/similarity?counts=1`)
      if (!res.ok) return
      const json = await res.json()
      setSimilarityCounts(json.counts ?? {})
    } catch {
      // Ignored on purpose: no indicator is better than a broken list.
    }
  }

  async function loadMore() {
    setPaging((current) => ({ ...current, loadingMore: true }))
    try {
      const json = await fetchPage(paging.page + 1)
      setSubmissions((current) => [...current, ...(json.submissions ?? [])])
      setPaging({ page: json.page, total: json.total ?? 0, hasMore: Boolean(json.hasMore), loadingMore: false })
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : "Unknown error")
      setPaging((current) => ({ ...current, loadingMore: false }))
    }
  }

  async function toggleDetails(submissionId: string) {
    if (expandedId === submissionId) { setExpandedId(null); return }
    setExpandedId(submissionId)
    if (details[submissionId]?.status === "ready") return
    setDetails((current) => ({ ...current, [submissionId]: { status: "loading" } }))
    try {
      const res = await fetch(`/api/submissions/for-problem/${problemId}/${submissionId}`)
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? "Failed to load the submission.")
      setDetails((current) => ({ ...current, [submissionId]: { status: "ready", submission: json.submission } }))
    } catch {
      setDetails((current) => ({ ...current, [submissionId]: { status: "error" } }))
    }
  }

  // Ranking runs in the background on the server; poll its status until it finishes.
  async function pollRankJob(jobId: string) {
    if (pollRef.current) pollRef.current.cancelled = true
    const token = { cancelled: false }
    pollRef.current = token
    setRanking(true)
    try {
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 3000))
        if (token.cancelled) return
        const res = await fetch(`/api/submissions/rank/${problemId}?jobId=${encodeURIComponent(jobId)}`)
        const json = await res.json().catch(() => ({}))
        if (token.cancelled) return
        if (!res.ok) throw new Error(json.error ?? "Could not read ranking status.")
        const job = json.job
        if (job?.status === "running") {
          setRankStatus({ kind: "info", message: `Ranking ${job.submissionCount} submission(s) in the background. You can leave this page; results appear when it finishes.` })
          continue
        }
        if (job?.status === "failed") throw new Error(job.error ?? "Ranking failed. Please try again.")
        setRankStatus({ kind: "success", message: `Ranked ${job?.rankedCount ?? 0} submission(s). Scores updated.` })
        await loadSubmissions()
        return
      }
    } catch (err) {
      setRankStatus({ kind: "error", message: err instanceof Error ? err.message : "Ranking failed. Please try again." })
      // Show the failed state with its Retry button, not only this message.
      if (!token.cancelled) void loadSubmissions()
    } finally {
      if (!token.cancelled) setRanking(false)
    }
  }

  // The server checks the role and ownership and records the release. When
  // some submissions have no AI review (D-65) it lists them first, and the
  // owner confirms that exact list.
  async function handleRelease(acknowledged?: UnavailableRow[]) {
    setRankStatus(null)
    setReleasing(true)
    try {
      const res = await fetch(`/api/submissions/rank/${problemId}/release`, {
        method: "POST",
        ...(acknowledged
          ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ acknowledgedUnavailableIds: acknowledged.map((row) => row.submissionId) }) }
          : {}),
      })
      const json = await res.json().catch(() => ({}))
      if (res.status === 409 && json.code === "confirm_ai_unavailable" && Array.isArray(json.unavailable)) {
        setConfirmUnavailable(json.unavailable)
        return
      }
      setConfirmUnavailable(null)
      if (!res.ok) throw new Error(json.error ?? "Could not release the results.")
      setRankStatus({ kind: "success", message: json.alreadyReleased ? "These results were already released." : "Results released. Students can now see them." })
      await loadSubmissions()
    } catch (err) {
      setRankStatus({ kind: "error", message: err instanceof Error ? err.message : "Could not release the results." })
    } finally {
      setReleasing(false)
    }
  }

  async function handleShortlist(sub: Submission) {
    setShortlisting(sub._id)
    try {
      await saveShortlist(problemId, sub._id, !sub.shortlisted)
      await loadSubmissions()
    } catch (err) {
      setRankStatus({ kind: "error", message: err instanceof Error ? err.message : "Could not update the shortlist." })
    } finally {
      setShortlisting(null)
    }
  }

  async function handleRank() {
    setRankStatus(null)
    setRanking(true)
    try {
      const res = await fetch(`/api/submissions/rank/${problemId}`, { method: "POST" })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? "Ranking failed.")
      if (!json.job) {
        setRankStatus({ kind: "info", message: json.message ?? "No unscored submissions to rank." })
        setRanking(false)
        return
      }
      setRankStatus({ kind: "info", message: `Ranking ${json.job.submissionCount} submission(s) in the background. You can leave this page; results appear when it finishes.` })
      void pollRankJob(json.job.jobId)
    } catch (err) {
      setRankStatus({ kind: "error", message: err instanceof Error ? err.message : "Ranking failed. Please try again." })
      setRanking(false)
      void loadSubmissions()
    }
  }

  if (loading) {
    return (
      <div className="space-y-2 pt-3">
        {[1, 2].map((i) => <Skeleton key={i} className="h-14 w-full rounded-xl bg-[#E8E2D9]/40" />)}
      </div>
    )
  }

  if (fetchError) {
    return <div className="pt-3"><StatusBanner kind="error">{fetchError}</StatusBanner></div>
  }

  return (
    <div className="pt-3 space-y-4">
      {rankStatus && <StatusBanner kind={rankStatus.kind}>{rankStatus.message}</StatusBanner>}
      {/* Grading is synchronous, so a pass rate is already shown; only the AI
          pass can still be running, and the reviewer is told so rather than
          reading a blank AI score as a verdict. */}
      {submissions.some((sub) => isRankingInProgress(sub.rankingStatus)) && (
        <StatusBanner kind="info">
          Ranking in progress for {submissions.filter((sub) => isRankingInProgress(sub.rankingStatus)).length} submission(s)
          {rankedProgressText(results?.progress) ? ` (${rankedProgressText(results?.progress)})` : ""}.
          Pass rates are final; AI scores appear as each one finishes.
        </StatusBanner>
      )}
      {results?.ranking.state === "failed" && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 font-sans">
          <span>Ranking failed: {results.ranking.error ?? "the ranking service did not answer."} Nothing was lost.</span>
          <Button size="sm" disabled={ranking} onClick={handleRank} className="rounded-full bg-black text-white hover:bg-zinc-800 disabled:opacity-60 text-xs px-4">
            {ranking ? "Retrying…" : "Retry ranking"}
          </Button>
        </div>
      )}
      {results?.ranking.state === "not_ranked" && results.deadlinePassed && submissions.length > 0 && (
        <StatusBanner kind="info">
          The deadline has passed and nothing is ranked yet. Ranking normally starts on its own shortly after the deadline; if it has not, click Rank submissions to start it now.
        </StatusBanner>
      )}
      {results?.ranking.state === "ranked" && !results.released && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800 font-sans">
          <span>Draft: students cannot see these results until you release them.</span>
          <Button size="sm" disabled={releasing || ranking} onClick={() => void handleRelease()} className="rounded-full bg-black text-white hover:bg-zinc-800 disabled:opacity-60 text-xs px-4">
            {releasing ? "Releasing…" : "Release results"}
          </Button>
        </div>
      )}
      {(results?.counts?.aiUnavailable ?? 0) > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 font-sans">
          <span>
            AI review unavailable for {results?.counts?.aiUnavailable} submission(s) after 3 attempts. Their test results stand and they sort
            after the AI-reviewed submissions in their tier. You can release without it, or retry the AI review at any time.
          </span>
          <Button size="sm" disabled={ranking} onClick={handleRank} className="rounded-full bg-black text-white hover:bg-zinc-800 disabled:opacity-60 text-xs px-4">
            {ranking ? "Retrying…" : "Retry AI review"}
          </Button>
        </div>
      )}
      <Dialog open={confirmUnavailable !== null} onOpenChange={(open) => { if (!open) setConfirmUnavailable(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Release without an AI review for these?</DialogTitle>
            <DialogDescription>
              The AI judge could not score these submissions after 3 attempts. Students see their test result and no AI band. You can still retry the AI review later.
            </DialogDescription>
          </DialogHeader>
          <ul className="max-h-64 space-y-1 overflow-y-auto text-sm font-sans text-[#1A1A1A]">
            {(confirmUnavailable ?? []).map((row) => (
              <li key={row.submissionId} className="rounded-lg border border-[#E8E2D9] px-3 py-2">
                {row.name ?? "Candidate"} · {row.correctnessTierLabel}
                {row.submittedAt ? ` · submitted ${new Date(row.submittedAt).toLocaleString()}` : ""}
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmUnavailable(null)} className="rounded-full text-xs px-4">Cancel</Button>
            <Button disabled={releasing} onClick={() => void handleRelease(confirmUnavailable ?? [])} className="rounded-full bg-black text-white hover:bg-zinc-800 disabled:opacity-60 text-xs px-4">
              {releasing ? "Releasing…" : `Release with ${confirmUnavailable?.length ?? 0} unreviewed`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {results?.released && (
        <StatusBanner kind="success">
          Results released to students{results.releasedAt ? ` on ${new Date(results.releasedAt).toLocaleString()}` : ""}.
        </StatusBanner>
      )}
      {submissions.some((sub) => sub.rankStale) && (
        <StatusBanner kind="warning">Re-rank needed: {submissions.filter((sub) => sub.rankStale).length} student(s) improved after ranking. Click Rank submissions to update AI scores.</StatusBanner>
      )}

      <div className="flex items-center justify-between">
        <p className="text-xs text-[#78716C] font-sans">{paging.total} submission(s)</p>
        <div className="flex items-center gap-2">
        {submissions.length > 0 && (
          <a
            href={`/api/problems/${problemId}/export`}
            download
            className="rounded-full border border-[#E8E2D9] bg-white px-4 py-1.5 text-xs font-medium text-[#1A1A1A] hover:bg-[#F5F2EC]"
          >
            Download CSV
          </a>
        )}
        {!answerKind && <Button
          size="sm"
          disabled={ranking || submissions.length === 0}
          onClick={handleRank}
          className="rounded-full bg-black text-white hover:bg-zinc-800 disabled:opacity-60 text-xs px-4"
        >
          <Trophy className="h-3.5 w-3.5 mr-1.5" />
          {ranking ? "Ranking in background…" : "Rank submissions"}
        </Button>}
        </div>
      </div>

      {/* Spec 2: pairs worth a second look, on request. Read-only by design. */}
      {submissions.some((sub) => sub.language != null) && <SimilarityPanel problemId={problemId} />}
      {submissions.some((sub) => sub.language != null) && <AiPromptLogPanel problemId={problemId} />}
      {submissions.some((sub) => sub.language != null) && <InjectionAttemptsPanel problemId={problemId} />}

      {submissions.length === 0 ? (
        <div className="text-center py-8">
          <FileText className="h-8 w-8 text-[#A8A29E] mx-auto mb-2" />
          <p className="text-[#78716C] text-sm font-sans">No submissions yet.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {submissions.map((sub) => {
            const studentName =
              typeof sub.studentId === "object" && sub.studentId?.username
                ? sub.studentId.username
                : sub.name ?? sub.candidateLabel ?? "Student"
            const unranked = sub.language != null && (sub.correctnessScore ?? 0) === 0
            const flags = sub.aiFlags?.length ? sub.aiFlags : sub.flags
            return (
              <div key={sub._id} className={`rounded-xl border px-4 py-3 shadow-xs ${unranked ? "border-red-200 bg-red-50/30" : "border-[#E8E2D9] bg-white"}`}>
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {sub.rank != null && (
                        <span className="text-xs text-[#78716C] font-sans font-bold">#{sub.rank}</span>
                      )}
                      <p className="text-sm font-medium text-[#1A1A1A] font-sans truncate">{studentName}</p>
                      {sub.fileType && (
                        <Badge className="text-xs border border-[#E8E2D9] bg-[#FAF7F2] text-[#78716C]">
                          {sub.fileType.toUpperCase()}
                        </Badge>
                      )}
                      {sub.language && (
                        <Badge className="text-xs border border-[#E8E2D9] bg-[#FAF7F2] text-[#78716C]">
                          {shortLanguageName(sub.language)}
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-[#78716C] font-sans">{new Date(sub.submittedAt).toLocaleString()}</p>
                    {typeof sub.studentId === "object" && sub.studentId?._id && (
                      <button
                        type="button"
                        onClick={() => setProfileFor(profileFor === sub._id ? null : sub._id)}
                        className="mt-1 text-xs font-sans text-[#3F3FF3] underline"
                        aria-expanded={profileFor === sub._id}
                      >
                        {profileFor === sub._id ? "Hide skill profile" : "Skill profile"}
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {sub.aiScore != null && <ScoreBadge score={sub.aiScore} />}
                    {sub.rankingStatus === "judge_failed" && (
                      <Badge className="text-xs border bg-amber-50 text-amber-800 border-amber-200">Judge failed · needs retry</Badge>
                    )}
                    <SimilarityIndicator count={similarityCounts[sub._id]} />
                    {answerKind === "multiple_choice" && sub.correctnessScore != null && (
                      <Badge className="text-xs border border-[#E8E2D9] bg-[#FAF7F2] text-[#1A1A1A]">{Math.round(sub.correctnessScore * 100)}% correct</Badge>
                    )}
                    {sub.correctnessGatePassed !== null && sub.correctnessGatePassed !== undefined && (
                      <Badge className={`text-xs border ${sub.correctnessGatePassed ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-red-50 text-red-700 border-red-200"}`}>
                        {sub.correctnessScore !== undefined ? `${Math.round(sub.correctnessScore * 100)}% tests` : sub.correctnessGatePassed ? "✓ gate" : "✗ gate"}
                        {sub.stageTiers?.length ? <p className="mt-1 text-xs font-normal">{sub.stagesCompleted ?? 0} stages completed · Reached stage {(sub.deepestStageIndex ?? 0) + 1}<br />{sub.stageTiers.map((tier, index) => `Stage ${index + 1}: tier ${tier}`).join(" · ")}</p> : null}
                      </Badge>
                    )}
                    <Badge
                      className={`text-xs border ${
                        sub.status === "scored" ? "bg-blue-50 text-blue-700 border-blue-200"
                        : sub.status === "failed_gate" ? "bg-red-50 text-red-700 border-red-200"
                        : "bg-[#FAF7F2] text-[#78716C] border-[#E8E2D9]"
                      }`}
                    >
                      {sub.status}
                    </Badge>
                  </div>
                </div>
                {sub.aiRationale && (
                  <p className="mt-2 text-xs text-[#78716C] font-sans line-clamp-2">{sub.aiRationale}</p>
                )}
                {unranked && (
                  <p className="mt-1 text-xs text-red-600 font-sans">No tests passed — not ranked</p>
                )}
                {sub.rankStale && (
                  <p className="mt-1 text-xs text-amber-700 font-sans">Improved after ranking — re-rank needed</p>
                )}
                {sub.aiInjectionFlagged && (
                  <p className="mt-1 text-xs text-red-600 font-sans">
                    Prompt injection flagged — AI score ignored, ranked after unflagged submissions in its tier
                    {sub.aiInjectionReason ? `: ${sub.aiInjectionReason}` : ""}
                  </p>
                )}
                {flags && flags.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {flags.map((flag) => (
                      <Badge key={flag} className="text-xs border border-amber-200 bg-amber-50 text-amber-800">
                        {flag}
                      </Badge>
                    ))}
                  </div>
                )}
                {profileFor === sub._id && typeof sub.studentId === "object" && sub.studentId?._id && (
                  <div className="mt-3 rounded-lg border border-[#E8E2D9] bg-[#FAF7F2] p-3">
                    {/* The server decides what a reviewer may see here: hint use
                        and similarity flags are not in this payload at all. */}
                    <SkillProfileRadar studentId={sub.studentId._id} />
                  </div>
                )}
                {(sub.language != null || answerKind) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-expanded={expandedId === sub._id}
                    onClick={() => void toggleDetails(sub._id)}
                    className="mt-2 text-xs"
                  >
                    {expandedId === sub._id ? "Hide details" : "Details"}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-pressed={Boolean(sub.shortlisted)}
                  disabled={shortlisting === sub._id}
                  onClick={() => void handleShortlist(sub)}
                  className="mt-2 ml-2 text-xs"
                >
                  {shortlisting === sub._id ? "Saving…" : sub.shortlisted ? "Shortlisted · Remove" : "Shortlist"}
                </Button>
                {expandedId === sub._id && (
                  details[sub._id]?.status === "ready" && details[sub._id].submission
                    ? <SubmissionReview submission={details[sub._id].submission!} adviceUrl={`/api/submissions/for-problem/${problemId}/${sub._id}/advice`} />
                    : details[sub._id]?.status === "error"
                      ? <p role="alert" className="mt-2 text-xs text-red-600 font-sans">Could not load this submission. Try again.</p>
                      : <p className="mt-2 text-xs text-[#78716C] font-sans">Loading submission…</p>
                )}
              </div>
            )
          })}
          {paging.hasMore && (
            <Button type="button" variant="outline" size="sm" disabled={paging.loadingMore} onClick={() => void loadMore()} className="w-full text-xs">
              {paging.loadingMore ? "Loading…" : `Load more (${submissions.length} of ${paging.total})`}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// HIRING MANAGER / MENTOR — Database submissions panel for a single problem
// ═══════════════════════════════════════════════════════════════════════════

interface DbSubmissionItem {
  id: string
  rank: number | null
  candidateLabel: string
  shortlisted: boolean
  /** Missing until a company shortlists the candidate. */
  name?: string
  email?: string
  collegeName?: string
  query: string
  actualResult: any
  passed: boolean
  error?: string | null
  status: string
  submittedAt: string
  integrity?: IntegritySummary | null
}

const DB_SUBMISSIONS_PER_PAGE = 50

function DbSubmissionsPanel({ problemId }: { problemId: string }) {
  const [submissions, setSubmissions] = useState<DbSubmissionItem[]>([])
  const [loading, setLoading] = useState(true)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [shortlisting, setShortlisting] = useState<string | null>(null)
  // Said above the list, which stays.
  const [actionError, setActionError] = useState<string | null>(null)
  const [paging, setPaging] = useState({ page: 1, total: 0, hasMore: false, loadingMore: false })

  useEffect(() => {
    loadSubmissions()
  // Intentionally keyed on problemId only: re-running on the callbacks would refetch on every render.
  }, [problemId])

  async function handleShortlist(sub: DbSubmissionItem) {
    setShortlisting(sub.id)
    setActionError(null)
    try {
      await saveShortlist(problemId, sub.id, !sub.shortlisted)
      // The server decides what this row shows now. The rest of the loaded list keeps its place.
      const index = submissions.findIndex((row) => row.id === sub.id)
      const json = await fetchPage(Math.floor(index / DB_SUBMISSIONS_PER_PAGE) + 1)
      const saved = json.submissions.find((row) => row.id === sub.id)
      if (saved) setSubmissions((current) => current.map((row) => (row.id === sub.id ? saved : row)))
      // Answers that came in meanwhile moved it to another page.
      else await loadSubmissions()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not update the shortlist.")
    } finally {
      setShortlisting(null)
    }
  }

  async function fetchPage(page: number) {
    const res = await fetch(`/api/db-submissions/for-problem/${problemId}?page=${page}&pageSize=${DB_SUBMISSIONS_PER_PAGE}`)
    const json = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(json.error ?? "Failed to load database submissions.")
    return json as { submissions: DbSubmissionItem[]; page: number; total: number; hasMore: boolean }
  }

  async function loadSubmissions() {
    setLoading(true)
    setFetchError(null)
    try {
      const json = await fetchPage(1)
      setSubmissions(json.submissions ?? [])
      setPaging({ page: 1, total: json.total ?? 0, hasMore: Boolean(json.hasMore), loadingMore: false })
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : "Unknown error")
    } finally {
      setLoading(false)
    }
  }

  async function loadMore() {
    setPaging((current) => ({ ...current, loadingMore: true }))
    setActionError(null)
    try {
      const json = await fetchPage(paging.page + 1)
      // An answer sent meanwhile pushes one already shown onto this page.
      setSubmissions((current) => [...current, ...json.submissions.filter((next) => !current.some((shown) => shown.id === next.id))])
      setPaging({ page: json.page, total: json.total ?? 0, hasMore: Boolean(json.hasMore), loadingMore: false })
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not load more submissions.")
      setPaging((current) => ({ ...current, loadingMore: false }))
    }
  }

  if (loading) {
    return (
      <div className="space-y-2 pt-3">
        {[1, 2].map((i) => <Skeleton key={i} className="h-14 w-full rounded-xl bg-[#E8E2D9]/40" />)}
      </div>
    )
  }

  if (fetchError) {
    return <div className="pt-3"><StatusBanner kind="error">{fetchError}</StatusBanner></div>
  }

  return (
    <div className="pt-3 space-y-4">
      {actionError && <StatusBanner kind="error">{actionError}</StatusBanner>}
      <div className="flex items-center justify-between">
        <p className="text-xs text-[#78716C] font-sans">{paging.total} database submission(s)</p>
        <div className="flex items-center gap-2">
        {submissions.length > 0 && (
          <a
            href={`/api/problems/${problemId}/export`}
            download
            className="rounded-full border border-[#E8E2D9] bg-white px-4 py-1.5 text-xs font-medium text-[#1A1A1A] hover:bg-[#F5F2EC]"
          >
            Download CSV
          </a>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={loadSubmissions}
          className="rounded-full border-[#E8E2D9] bg-white text-[#1A1A1A] hover:bg-[#FAF7F2] text-xs font-sans"
        >
          <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
          Refresh
        </Button>
        </div>
      </div>

      {submissions.length === 0 ? (
        <div className="text-center py-8">
          <Database className="h-8 w-8 text-[#A8A29E] mx-auto mb-2" />
          <p className="text-[#78716C] text-sm font-sans">No database submissions yet.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {submissions.map((sub) => {
            const gateFailed = !sub.passed || sub.status === "failed_gate"
            return (
              <div
                key={sub.id}
                data-testid="db-submission"
                className={`rounded-2xl border p-4 space-y-3 transition-colors shadow-xs ${
                  gateFailed
                    ? "border-red-200 bg-red-50/30 opacity-80"
                    : "border-[#E8E2D9] bg-white"
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {sub.rank != null && <span className="text-xs text-[#78716C] font-sans font-bold">#{sub.rank}</span>}
                      <p className="text-sm font-medium text-[#1A1A1A] font-sans truncate">{sub.name ?? sub.candidateLabel}</p>
                      {sub.collegeName && (
                        <span className="text-xs text-[#78716C] font-sans font-mono">({sub.collegeName})</span>
                      )}
                    </div>
                    {sub.email && <p className="text-xs text-[#78716C] font-sans">{sub.email}</p>}
                  </div>
                  <Badge
                    className={`text-xs font-sans border shrink-0 ${
                      gateFailed
                        ? "bg-red-50 text-red-700 border-red-200"
                        : "bg-emerald-50 text-emerald-700 border-emerald-200"
                    }`}
                  >
                    {gateFailed ? "FAILED GATE" : "PASSED GATE"}
                  </Badge>
                </div>

                {/* Submitted Query */}
                <div>
                  <p className="text-xs text-[#78716C] font-mono mb-1">Submitted Query:</p>
                  <pre className="text-xs font-mono bg-[#FAF7F2] border border-[#E8E2D9] rounded p-2.5 text-[#1A1A1A] overflow-x-auto whitespace-pre-wrap">
                    {sub.query}
                  </pre>
                </div>

                {/* Error message if failed */}
                {sub.error && (
                  <div className="text-xs font-mono text-red-700 bg-red-50 border border-red-200 rounded p-2">
                    {sub.error}
                  </div>
                )}

                {/* Query Result Rows */}
                {sub.actualResult !== undefined && (
                  <div>
                    <p className="text-xs text-[#78716C] font-mono mb-1">
                      Result Rows ({Array.isArray(sub.actualResult) ? sub.actualResult.length : 1}):
                    </p>
                    <pre className="text-xs font-mono bg-[#FAF7F2] border border-[#E8E2D9] rounded p-2 text-[#1A1A1A] max-h-36 overflow-y-auto">
                      {JSON.stringify(sub.actualResult, null, 2)}
                    </pre>
                  </div>
                )}

                <IntegrityNote integrity={sub.integrity} />

                <div className="flex items-center justify-between gap-3 text-[11px] text-[#78716C] font-mono">
                  <span>Submitted at: {new Date(sub.submittedAt).toLocaleString()}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-pressed={sub.shortlisted}
                    disabled={shortlisting === sub.id}
                    onClick={() => void handleShortlist(sub)}
                    className="text-xs"
                  >
                    {shortlisting === sub.id ? "Saving…" : sub.shortlisted ? "Shortlisted · Remove" : "Shortlist"}
                  </Button>
                </div>
              </div>
            )
          })}
          {paging.hasMore && (
            <Button type="button" variant="outline" size="sm" disabled={paging.loadingMore} onClick={() => void loadMore()} className="w-full text-xs">
              {paging.loadingMore ? "Loading…" : `Load more (${submissions.length} of ${paging.total})`}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// HIRING MANAGER VIEW
// ═══════════════════════════════════════════════════════════════════════════

function HiringManagerView({ role }: { role?: string }) {
  const isMentor = role === "mentor"
  // PILOT_MODE: no class management and no database-submission tab for mentors.
  const { pilotMode } = useAuth()
  const pilotMentor = isMentor && pilotMode
  const isHm = role === "hiring_manager"
  const [checkingCompany, setCheckingCompany] = useState(isHm)
  const [hasCompany, setHasCompany] = useState(!isHm)
  const [company, setCompany] = useState<CompanyProfile | null>(null)
  const [editingProfile, setEditingProfile] = useState(false)
  const [showAddModal, setShowAddModal] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const [expandedPanel, setExpandedPanel] = useState<string | null>(null)
  const [selectedIsDb, setSelectedIsDb] = useState(false)
  const [viewSubmissionsFor, setViewSubmissionsFor] = useState<string | null>(null)

  const bump = () => setRefreshKey((k) => k + 1)

  useEffect(() => {
    if (!isHm) return
    let active = true
    async function checkCompany() {
      try {
        const res = await fetch("/api/company/me")
        if (res.ok) {
          const json = await res.json()
          if (active && json.success) {
            setHasCompany(Boolean(json.hasCompany))
            setCompany(json.company || null)
          }
        }
      } catch (err) {
        console.error("Failed to check company status:", err)
      } finally {
        if (active) setCheckingCompany(false)
      }
    }
    checkCompany()
    return () => {
      active = false
    }
  }, [isHm])

  if (checkingCompany) {
    return (
      <div className="space-y-4 py-8">
        <Skeleton className="h-24 w-full rounded-2xl bg-[#E8E2D9]/40" />
        <Skeleton className="h-64 w-full rounded-2xl bg-[#E8E2D9]/40" />
      </div>
    )
  }

  if (isHm && !hasCompany) {
    return (
      <div className="py-4">
        <CompanyProfileEditor
          company={null}
          onSaved={(newCompany) => {
            setCompany(newCompany)
            setHasCompany(true)
          }}
        />
      </div>
    )
  }

  return (
    <div className="space-y-8">
      {/* ── Company / Organization Header ── */}
      <div className="overflow-hidden rounded-2xl border border-[#E8E2D9] bg-white shadow-sm">
        {isHm && (company?.bannerUrl
          // eslint-disable-next-line @next/next/no-img-element -- served to signed-in users only, which the image optimiser cannot be
          ? <img src={company.bannerUrl} alt="" className="h-28 w-full object-cover" />
          : <div aria-hidden="true" className="h-10 w-full bg-[#3F3FF3]/10" />)}
        <div className="flex flex-col items-start justify-between gap-4 p-5 sm:flex-row sm:items-center">
        <div className="flex items-center gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#E8E2D9] bg-[#FAF7F2] text-[#1A1A1A]">
            {isHm ? <CompanyLogo url={company?.logoUrl} size={36} /> : <Building2 className="h-6 w-6 text-[#3F3FF3]" />}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-serif italic font-bold text-[#1A1A1A]">
                {company?.name || (isMentor ? "Mentor Campus Challenge Desk" : "Your company")}
              </h2>
              <Badge className="bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] uppercase font-bold">
                {isMentor ? "CAMPUS VERIFIED" : "APPROVED"}
              </Badge>
            </div>
            {company?.pendingName && (
              <p role="status" className="mt-0.5 text-xs text-[#78716C]">The new name “{company.pendingName}” is waiting for approval.</p>
            )}
            <div className="flex items-center gap-3 text-xs text-[#78716C] mt-0.5">
              {company?.website && (
                <a
                  href={company.website}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-[#3F3FF3] flex items-center gap-1 transition-colors"
                >
                  <Globe className="h-3 w-3" />
                  <span>{company.website.replace(/^https?:\/\//, "")}</span>
                </a>
              )}
              {company?.description && (
                <span className="text-[#78716C] line-clamp-1">{company.description}</span>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {isHm && (
            <Button type="button" variant="outline" onClick={() => setEditingProfile(!editingProfile)} className="rounded-full border-[#E8E2D9] bg-white px-5 py-2 text-xs text-[#1A1A1A]">
              {editingProfile ? "Close profile" : "Edit profile"}
            </Button>
          )}
          <Button
            onClick={() => setShowAddModal(!showAddModal)}
            className="rounded-full bg-black text-white hover:bg-zinc-800 text-xs py-2 px-5 font-medium cursor-pointer"
          >
            <Plus className="h-4 w-4 mr-1.5" />
            {showAddModal ? "Hide Form" : isMentor ? "+ Add Challenge" : "Create challenge"}
          </Button>
        </div>
        </div>
      </div>

      {isHm && editingProfile && (
        <CompanyProfileEditor
          company={company}
          onSaved={(saved) => {
            setCompany(saved)
            setEditingProfile(false)
          }}
        />
      )}

      <>
          {/* ── Add Problem Form Drawer ── */}
          {showAddModal && (
        <Card className="rounded-2xl border border-[#E8E2D9] bg-white p-6 sm:p-8 shadow-md relative">
          <div className="flex items-center justify-between mb-6 pb-4 border-b border-[#E8E2D9]">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#3F3FF3]/10 text-[#3F3FF3] border border-[#3F3FF3]/20">
                <Plus className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-serif italic text-lg font-bold text-[#1A1A1A]">
                  Create New Challenge
                </h3>
                <p className="text-xs text-[#78716C]">
                  Three short steps. Nothing is published until you press Publish on the last one.
                </p>
              </div>
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setShowAddModal(false)}
              className="text-[#78716C] hover:text-[#1A1A1A] text-xs"
            >
              Close
            </Button>
          </div>

          <PostProblemForm
            onCreated={() => {
              bump()
            }}
            onInspectProblem={(newId) => {
              setExpandedPanel(newId)
              setShowAddModal(false)
            }}
            isMentor={isMentor}
          />
        </Card>
      )}

      {/* ── My Problems List (Part C) ── */}
      <Card className="rounded-2xl border border-[#E8E2D9] bg-white p-6 sm:p-8 shadow-sm">
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#3F3FF3]/10 text-[#3F3FF3] border border-[#3F3FF3]/20">
              <Trophy className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-serif italic text-lg font-bold text-[#1A1A1A]">
                My Challenges
              </h2>
              <p className="text-xs text-[#78716C]">
                {isHm ? "Every challenge of your company, with its state and submission count." : "All problems published under your organization with live submission counts."}
              </p>
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={bump}
            className="rounded-full border-[#E8E2D9] bg-white text-[#1A1A1A] hover:bg-[#FAF7F2] text-xs cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5 mr-1" />
            Refresh
          </Button>
        </div>

        <MyProblemsList
          refreshKey={refreshKey}
          selectedProblemId={expandedPanel}
          onSelectProblem={(id, isDb) => {
            setExpandedPanel(id)
            setSelectedIsDb(isDb)
            setViewSubmissionsFor(id)
          }}
          isMentor={isMentor}
        />
      </Card>

      {/* ── Active Submissions Panel ── */}
      {expandedPanel && (
        <Card className="rounded-2xl border border-[#E8E2D9] bg-white p-6 sm:p-8 shadow-sm space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#E8E2D9]">
            <div className="flex items-center gap-2">
              <Trophy className="h-5 w-5 text-[#3F3FF3]" />
              <span className="text-sm font-semibold text-[#1A1A1A]">
                Viewing Submissions for Problem: <code className="text-[#3F3FF3] font-mono bg-[#FAF7F2] px-1.5 py-0.5 rounded border border-[#E8E2D9]">{expandedPanel}</code>
              </span>
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setExpandedPanel(null)}
              className="text-[#78716C] hover:text-[#1A1A1A] text-xs"
            >
              Close Panel
            </Button>
          </div>

          {pilotMentor ? <SubmissionsPanel key={`std-${expandedPanel}-${refreshKey}`} problemId={expandedPanel} /> : <Tabs defaultValue={selectedIsDb ? "database" : "coding"} className="w-full">
            <TabsList className="bg-[#FAF7F2] border border-[#E8E2D9] p-1 rounded-xl">
              <TabsTrigger
                value="coding"
                className="data-[state=active]:bg-white data-[state=active]:text-[#1A1A1A] data-[state=active]:shadow-xs text-[#78716C] text-xs font-sans rounded-lg"
              >
                <FileText className="h-3.5 w-3.5 mr-1.5" />
                Coding & Open-Ended Submissions
              </TabsTrigger>
              <TabsTrigger
                value="database"
                className="data-[state=active]:bg-white data-[state=active]:text-[#1A1A1A] data-[state=active]:shadow-xs text-[#78716C] text-xs font-sans rounded-lg"
              >
                <Database className="h-3.5 w-3.5 mr-1.5" />
                Database Submissions
              </TabsTrigger>
            </TabsList>
            <TabsContent value="coding">
              <SubmissionsPanel key={`std-${expandedPanel}-${refreshKey}`} problemId={expandedPanel} />
            </TabsContent>
            <TabsContent value="database">
              <DbSubmissionsPanel key={`db-${expandedPanel}-${refreshKey}`} problemId={expandedPanel} />
            </TabsContent>
          </Tabs>}
        </Card>
      )}

      {/* ── Manual Problem ID Fallback Loader ── */}
      <div className="pt-2 flex items-center justify-between text-xs text-[#78716C]">
        <span className="opacity-70">Looking for an older or external problem ID?</span>
        <div className="flex items-center gap-2">
          <Input
            value={viewSubmissionsFor ?? ""}
            onChange={(e) => setViewSubmissionsFor(e.target.value || null)}
            placeholder="Paste ID"
            className="h-8 w-44 bg-white border-[#E8E2D9] text-[#1A1A1A] font-mono text-xs placeholder:text-[#A8A29E] rounded-full px-3"
          />
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              if (viewSubmissionsFor) setExpandedPanel(viewSubmissionsFor)
            }}
            className="h-8 rounded-full border-[#E8E2D9] bg-white text-[#1A1A1A] hover:bg-[#FAF7F2] text-xs"
          >
            Load
          </Button>
        </div>
      </div>
      </>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// ROOT PAGE
// ═══════════════════════════════════════════════════════════════════════════

export default function ProblemStatements() {
  const { user, pilotMode } = useAuth()
  const role = user?.role ?? "student"
  const isManagement = role === "hiring_manager" || role === "mentor"
  const isMentor = role === "mentor"

  return (
    <div className="min-h-screen bg-[#FAF7F2] pt-8 pb-16 text-[#1A1A1A]">
      <div className="mx-auto w-full max-w-3xl px-6">
        <h1 className="font-serif italic text-4xl font-bold mb-2 tracking-tight text-[#1A1A1A]">
          {isMentor && pilotMode
            ? "Challenges Dashboard"
            : isMentor
            ? "Challenges Dashboard"
            : role === "hiring_manager"
            ? "Company Dashboard"
            : "Problem Statements"}
        </h1>
        <p className="text-[#78716C] font-sans mb-10 text-base">
          {isMentor && pilotMode
            ? "Post coding challenges and rank your students' submissions."
            : isMentor
            ? "Post restricted challenges and review their ranked submissions."
            : role === "hiring_manager"
            ? "Create challenges and review submissions. Candidates stay unnamed until you shortlist them."
            : "Browse and submit your solutions to open problems."}
        </p>

        {isManagement ? <HiringManagerView role={role} /> : <StudentView />}
      </div>
    </div>
  )
}

