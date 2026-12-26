"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import CodeMirror from "@uiw/react-codemirror"
import { EditorView } from "@codemirror/view"
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels"
import { ExplainYourCodePanel } from "@/components/explain-your-code-panel"
import { AiRoundPanel } from "@/components/ai-round-panel"
import { ChallengeStatement, FALLBACK_STARTER, MarkdownDescription } from "@/components/challenge-statement"
import { editorLanguage } from "@/lib/editorLanguage"
import { ReadOnlyFiles, WorkspaceEditor } from "@/components/workspace-editor"
import { editsFiles, type WorkspaceFile } from "@/lib/workspace"
import { shortLanguageName } from "@/lib/challengeLanguages"
import { FocusLossWarning, useIntegrityLog } from "@/components/integrity-log"
import { InjectionAttackPanel } from "@/components/injection-attack-panel"
import { MultipleChoiceForm } from "@/components/multiple-choice-form"
import { QuizQuestions } from "@/components/quiz-questions"
import { WrittenAnswerForm } from "@/components/written-answer-form"
import type { QuizQuestion } from "@/lib/multipleChoice"
import { HintBulb } from "@/components/hint-bulb"
import { rankingProgressLabel } from "@/lib/rankingQueue"
import { TimedTestController } from "@/components/timed-test-controller"
import { ChallengeTestPanel } from "@/components/challenge-test-panel"
import { verdictLabel } from "@/lib/judgeVerdict"
import { CHALLENGE_UNAVAILABLE_MESSAGE, isShareCodeFormat } from "@/lib/challengeCopy"
import { CompanyByline } from "@/components/company-logo"
import { DbChallengeView, type DbChallenge } from "@/components/db-challenge-view"
import { StageStepper, type StageStep } from "@/components/stage-stepper"
import { fetchWithBusyRetry } from "@/lib/busyRetry"
import { retryGuidance } from "@/lib/retryGuidance"

type Problem = {
  stageIndex?: number; stageSteps?: StageStep[]; stagesCompleted?: number; stageAttemptsUsed?: number
  _id: string; title: string; description: string; difficulty: string; gradingMode?: string; timeLimit?: number | null; maxAttempts?: number; locked?: boolean; opensAt?: string | null; closesAt?: string | null; closed?: boolean
  problemFormat?: 'coding' | 'open_ended'
  // Set for the templates a student answers instead of running code.
  templateKind?: string; quiz?: QuizQuestion[]
  dataFiles?: WorkspaceFile[]
  companyName?: string | null; companyLogoUrl?: string | null
  // True only when the company switched the AI assistant on for this challenge.
  aiAssistant?: boolean
  language: string; enabledLanguages: string[]; starterCode: Record<string, string>
  testCases: Array<{ input: string; expectedOutput?: string }>; functionTestCases?: Array<{ inputs: Record<string, unknown> }>
  // Set for a mentor SQL/Mongo challenge, which has no languages or test cases.
  dbType?: "sql" | "mongodb"; schemaDefinition?: string
}
type Preview = { mode: "owner"; revoked: boolean; expired: boolean }
type Result = { input?: string; expectedOutput?: string; actualOutput: string; stderr?: string; passed: boolean; verdict?: string; time?: number | null; memory?: number | null }

// A custom-input run has no expected output: "Ran" instead of a pass/fail verdict.
function resultLabel(item: Result) {
  if (item.expectedOutput === "" && item.verdict === "passed") return "Ran"
  return verdictLabel(item.verdict, item.passed)
}

function draftKey(problem: Problem, language: string) {
  return `tacet:draft:${problem._id}:${language}${problem.stageSteps ? `:stage:${problem.stageIndex ?? 0}` : ""}`
}

export default function ChallengePage() {
  const { code: rawCode } = useParams<{ code: string }>()
  const code = String(rawCode ?? "").trim().toUpperCase()
  const router = useRouter()
  const [problem, setProblem] = useState<Problem | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [loading, setLoading] = useState(true)
  // Bumped when a timed test starts, to load the problem the server was withholding.
  const [reloadKey, setReloadKey] = useState(0)
  const [message, setMessage] = useState("")
  const [language, setLanguage] = useState("python")
  const [source, setSource] = useState("")
  const [tab, setTab] = useState<"problem" | "submissions">("problem")
  const [resultTab, setResultTab] = useState<"tests" | "result">("tests")
  const [results, setResults] = useState<Result[]>([])
  const [customInput, setCustomInput] = useState("")
  const [useCustom, setUseCustom] = useState(false)
  const [busy, setBusy] = useState(false)
  const [submissions, setSubmissions] = useState<any[]>([])
  const [mobileView, setMobileView] = useState<"problem" | "editor">("problem")
  const [fullscreen, setFullscreen] = useState(false)
  const [writtenResponse, setWrittenResponse] = useState("")
  const [writtenResult, setWrittenResult] = useState("")
  const [isDesktopLayout, setIsDesktopLayout] = useState(false)
  const fullscreenShellRef = useRef<HTMLDivElement>(null)
  const fullscreenButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const syncFullscreen = () => {
      const active = document.fullscreenElement === fullscreenShellRef.current
      setFullscreen(active)
      if (!active) window.requestAnimationFrame(() => fullscreenButtonRef.current?.focus())
    }
    document.addEventListener("fullscreenchange", syncFullscreen)
    return () => document.removeEventListener("fullscreenchange", syncFullscreen)
  }, [])

  useEffect(() => {
    const breakpoint = window.matchMedia("(min-width: 768px)")
    const updateLayout = () => setIsDesktopLayout(breakpoint.matches)
    updateLayout()
    breakpoint.addEventListener("change", updateLayout)
    return () => breakpoint.removeEventListener("change", updateLayout)
  }, [])

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const response = await fetch(`/api/challenges/${encodeURIComponent(code)}`)
        if (response.status === 401) {
          router.replace(`/login?returnTo=${encodeURIComponent(`/challenge/${code}`)}`)
          return
        }
        const data = await response.json()
        if (!response.ok || !data.success) throw new Error(response.status === 429 ? "Too many attempts. Try again shortly." : CHALLENGE_UNAVAILABLE_MESSAGE)
        if (!active) return
        setProblem(data.problem)
        setPreview(data.preview?.mode === "owner" ? data.preview : null)
        if (data.problem.dbType) return
        const initialLanguage = data.problem.enabledLanguages?.[0] ?? data.problem.language ?? "python"
        setLanguage(initialLanguage)
        const saved = data.preview?.mode === "owner" ? null : localStorage.getItem(draftKey(data.problem, initialLanguage))
        setSource(saved ?? data.problem.starterCode?.[initialLanguage] ?? FALLBACK_STARTER[initialLanguage] ?? "")
      } catch (error) { if (active) setMessage(error instanceof Error ? error.message : "Unable to load challenge.") }
      finally { if (active) setLoading(false) }
    }
    if (isShareCodeFormat(code)) void load()
    else { setMessage(CHALLENGE_UNAVAILABLE_MESSAGE); setLoading(false) }
    return () => { active = false }
  }, [code, router, reloadKey])

  useEffect(() => {
    if (!problem || preview) return
    const timer = window.setTimeout(() => localStorage.setItem(draftKey(problem, language), source), 350)
    return () => window.clearTimeout(timer)
  }, [problem, language, source, preview])

  const loadSubmissions = useCallback(async () => {
    if (!problem) return
    const response = await fetch("/api/submissions/mine")
    if (!response.ok) return
    const data = await response.json()
    setSubmissions((data.submissions ?? []).filter((submission: any) => String(submission.problemId?._id ?? submission.problemId) === problem._id))
  }, [problem])

  async function refreshStage(index: number, changeEditor: boolean) {
    if (!problem) return
    const response = await fetch(`/api/problems/${problem._id}?stageIndex=${index}`)
    const body = await response.json()
    if (!response.ok) throw new Error(body.error ?? "Unable to load stage.")
    const next: Problem = { ...problem, ...body.problem }
    if (changeEditor) {
      localStorage.setItem(draftKey(problem, language), source)
      setSource(localStorage.getItem(draftKey(next, language)) ?? next.starterCode?.[language] ?? FALLBACK_STARTER[language] ?? "")
      setResults([]); setTab("problem"); setResultTab("tests")
    }
    setProblem(next)
  }

  async function selectStage(index: number) {
    if (busy || !problem || index === (problem.stageIndex ?? 0)) return
    setBusy(true); setMessage("")
    try { await refreshStage(index, true) }
    catch (error) { setMessage(error instanceof Error ? error.message : "Unable to load stage.") }
    finally { setBusy(false) }
  }

  function showRunnerBusy(attempt: number, waitMs: number) {
    setMessage(`The code runner is busy. Retrying in ${Math.ceil(waitMs / 1000)} s (retry ${attempt})…`)
  }

  async function run() {
    if (!problem || preview) return
    setBusy(true); setMessage(""); setResultTab("result")
    try {
      const response = await fetchWithBusyRetry(
        () => fetch("/api/submissions/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ problemId: problem._id, stageIndex: problem.stageIndex ?? 0, language, code: source, ...(useCustom ? { customInput } : {}) }) }),
        { onRetry: showRunnerBusy },
      )
      const data = await response.json()
      setMessage("")
      if (!response.ok) throw new Error(response.status === 404 ? CHALLENGE_UNAVAILABLE_MESSAGE : retryGuidance({ status: response.status, code: data.code })?.message ?? data.error ?? "Run failed.")
      setResults(data.results ?? [])
    } catch (error) { setMessage(error instanceof Error ? error.message : "Run failed.") }
    finally { setBusy(false) }
  }

  async function submit() {
    if (!problem || preview) return
    setBusy(true); setMessage("")
    try {
      // A busy runner refuses before anything is recorded, so resending uses no attempt.
      const response = await fetchWithBusyRetry(
        () => fetch("/api/submissions/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ problemId: problem._id, stageIndex: problem.stageIndex ?? 0, language, code: source }) }),
        { onRetry: showRunnerBusy },
      )
      const data = await response.json()
      setMessage("")
      if (!response.ok) throw new Error(response.status === 404 ? CHALLENGE_UNAVAILABLE_MESSAGE : retryGuidance({ status: response.status, code: data.code })?.message ?? data.error ?? "Submission failed.")
      setResults(data.testResults ?? []); setResultTab("result"); setMessage(data.maxAttempts > 1 ? `Submission received. Attempt ${data.attemptNo} of ${data.maxAttempts}; your best attempt counts.` : "Submission received."); await loadSubmissions()
      if (problem.stageSteps) await refreshStage(problem.stageIndex ?? 0, false)
    } catch (error) { setMessage(error instanceof Error ? error.message : "Submission failed.") }
    finally { setBusy(false) }
  }

  async function submitWrittenResponse() {
    if (!problem || preview || !writtenResponse.trim()) return
    setBusy(true); setMessage(""); setWrittenResult("")
    try {
      const response = await fetch("/api/submissions/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ problemId: problem._id, content: writtenResponse }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(response.status === 404 ? CHALLENGE_UNAVAILABLE_MESSAGE : data.error ?? "Submission failed.")
      setWrittenResult("Submission received. Your response will appear in your submissions.")
    } catch (error) { setMessage(error instanceof Error ? error.message : "Submission failed.") }
    finally { setBusy(false) }
  }

  const sampleCases = useMemo(() => problem?.gradingMode === "function_signature" ? (problem?.functionTestCases ?? []) : (problem?.testCases ?? []), [problem])

  // The timer's interval depends on this callback, so keep its identity stable.
  const submitRef = useRef(submit)
  submitRef.current = submit
  const autoSubmit = useCallback(() => { void submitRef.current() }, [])

  // One entry per CHALLENGE_LANGUAGES value. A language with no mode here still
  // runs and grades; it is only edited without highlighting.
  const extensions = useMemo(() => editorLanguage(language), [language])
  // Only while this student has the code editor open for an attempt.
  const integrity = useIntegrityLog(problem && !preview && !problem.closed && !problem.locked && !problem.dbType && problem.problemFormat !== "open_ended" ? problem._id : null)
  const editorExtensions = useMemo(() => [
    ...extensions,
    integrity.extension,
    EditorView.contentAttributes.of({ "aria-label": "Challenge code editor" }),
  ], [extensions, integrity.extension])
  if (loading) return <main className="min-h-screen bg-zinc-950 p-8 text-zinc-200" aria-live="polite">Loading challenge…</main>
  if (!problem) return <main className="min-h-screen bg-zinc-950 p-8 text-zinc-200"><h1 className="text-3xl font-bold">Challenge unavailable</h1><p className="mt-3">{message || CHALLENGE_UNAVAILABLE_MESSAGE}</p></main>
  if (problem.dbType) return <DbChallengeView problem={problem as unknown as DbChallenge} preview={Boolean(preview)} />
  if (problem.problemFormat === "open_ended") return <main className="min-h-screen bg-zinc-950 text-zinc-100">
    <header className="flex h-14 items-center justify-between border-b border-zinc-800 px-5">
      <a className="font-bold tracking-wide text-indigo-400" href="/problem-statements">TACET / CHALLENGE</a>
      <span className="truncate px-3 text-sm font-medium">{problem.title}</span>
      <span className="text-xs text-zinc-400">{problem.difficulty}</span>
    </header>
    <StageStepper steps={problem.stageSteps} current={problem.stageIndex ?? 0} busy={busy} onSelect={index => void selectStage(index)} />
    {preview && <aside role="status" aria-label="Student challenge preview" className="flex min-h-12 flex-wrap items-center gap-2 border-b border-indigo-500/40 bg-indigo-950/70 px-5 py-2 text-sm text-indigo-100"><span className="font-semibold">Preview as student</span><span>{preview.revoked ? "This link is revoked for students." : preview.expired ? "This link is expired for students." : "Read-only preview; students see this challenge after opening the link."}</span><a className="ml-auto underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-300" href={`/problem-statements#problem-${problem._id}`}>Back to problem</a></aside>}
    <section className="mx-auto max-w-4xl space-y-6 p-6 sm:p-10">
      <h1 className="text-3xl font-semibold">{problem.title}</h1>
      <MarkdownDescription text={problem.description} />
      {problem.closed && !preview && <p role="status" className="rounded border border-amber-500/40 bg-amber-950/50 p-3 text-amber-100">This challenge is closed. Submissions are no longer available.</p>}
      {problem.templateKind === "multiple_choice" && (preview
        ? <QuizQuestions quiz={problem.quiz ?? []} answers={[]} disabled />
        : problem.quiz?.length
          ? <MultipleChoiceForm problemId={problem._id} quiz={problem.quiz} closed={Boolean(problem.closed)} />
          : <p role="status" className="text-sm text-zinc-400">The questions appear when the challenge opens{problem.opensAt ? ` at ${new Date(problem.opensAt).toLocaleString()}` : ""}.</p>)}
      {problem.templateKind === "written" && (preview
        ? <p className="text-sm text-zinc-400">Students type their answer here.</p>
        : <WrittenAnswerForm problemId={problem._id} closed={Boolean(problem.closed)} />)}
      {!preview && !problem.templateKind && <>
        <label className="block space-y-2 text-sm font-medium" htmlFor="written-challenge-response">Your response<textarea id="written-challenge-response" value={writtenResponse} onChange={(event) => setWrittenResponse(event.target.value)} className="min-h-56 w-full rounded-lg border border-zinc-700 bg-zinc-900 p-4 text-zinc-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400" /></label>
        <button type="button" disabled={busy || problem.closed || !writtenResponse.trim()} onClick={() => void submitWrittenResponse()} className="rounded-lg bg-indigo-600 px-5 py-3 font-semibold text-white hover:bg-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-300 disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Submitting…" : "Submit response"}</button>
        {message && <p role="alert" className="text-sm text-red-300">{message}</p>}
        {writtenResult && <p role="status" className="text-sm text-emerald-300">{writtenResult}</p>}
      </>}
    </section>
  </main>
  if (problem.locked && problem.timeLimit) return <main className="min-h-screen bg-zinc-950 p-8 text-zinc-200">
    <CompanyByline name={problem.companyName} url={problem.companyLogoUrl} className="mb-2 text-sm text-zinc-300" />
    <h1 className="text-2xl font-bold">{problem.title}</h1>
    <p className="mt-2 text-sm text-zinc-400">
      {problem.opensAt && new Date(problem.opensAt) > new Date()
        ? `This timed test opens at ${new Date(problem.opensAt).toLocaleString()}.`
        : `Timed test: ${problem.timeLimit} minutes. The problem appears when your timer starts.`}
    </p>
    <div className="mt-6 max-w-xl">
      <TimedTestController problemId={problem._id} timeLimitMinutes={problem.timeLimit} onAutoSubmit={autoSubmit} currentCode="" language={language} onStarted={() => setReloadKey((key) => key + 1)} />
    </div>
  </main>

  return <main className="flex h-screen min-h-[600px] flex-col overflow-hidden bg-zinc-950 text-zinc-100">
    <header className="flex h-14 shrink-0 items-center justify-between border-b border-zinc-800 px-5">
      <a className="font-bold tracking-wide text-indigo-400" href="/problem-statements">TACET / CHALLENGE</a>
      <div className="flex min-w-0 items-center gap-3 px-3 text-sm">
        <CompanyByline name={problem.companyName} url={problem.companyLogoUrl} className="text-zinc-300" />
        <span className="truncate font-medium">{problem.title}</span>
      </div>
      <div className="text-xs text-zinc-400">{problem.difficulty}</div>
    </header>
    <StageStepper steps={problem.stageSteps} current={problem.stageIndex ?? 0} busy={busy} onSelect={index => void selectStage(index)} />
    {preview && <aside role="status" aria-label="Student challenge preview" className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-indigo-500/40 bg-indigo-950/70 px-5 py-2 text-sm text-indigo-100">
      <span className="font-semibold">Preview as student</span>
      <span>{preview.revoked ? "This link is revoked for students." : preview.expired ? "This link is expired for students." : "Read-only preview; students see this challenge after opening the link."}</span>
      <a className="ml-auto underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-300" href={`/problem-statements#problem-${problem._id}`}>Back to problem</a>
    </aside>}
    {problem.closed && !preview && <p role="status" className="shrink-0 border-b border-amber-500/40 bg-amber-950/60 px-5 py-2 text-sm text-amber-100">This challenge closed{problem.closesAt ? ` at ${new Date(problem.closesAt).toLocaleString()}` : ""}. Run and Submit are no longer available.</p>}
    {problem.timeLimit && !preview ? <div className="shrink-0 px-5 pt-3">
      <TimedTestController problemId={problem._id} timeLimitMinutes={problem.timeLimit} onAutoSubmit={autoSubmit} currentCode={source} language={language} stageIndex={problem.stageIndex ?? 0} />
    </div> : null}
    <FocusLossWarning show={integrity.warning} onDismiss={integrity.dismiss} />
    {isDesktopLayout ? <PanelGroup direction="horizontal" className="min-h-0 flex-1">
      <Panel defaultSize={35} minSize={22} className="overflow-auto border-r border-zinc-800 p-5">
        <div className="mb-4 flex gap-2"><button type="button" onClick={() => setTab("problem")} className={`rounded px-3 py-2 text-sm ${tab === "problem" ? "bg-zinc-800" : "text-zinc-400"}`}>Problem</button>{!preview && <button type="button" onClick={() => { setTab("submissions"); void loadSubmissions() }} className={`rounded px-3 py-2 text-sm ${tab === "submissions" ? "bg-zinc-800" : "text-zinc-400"}`}>My Submissions</button>}</div>
        {tab === "problem" ? <><ChallengeStatement title={problem.title} description={problem.description} testCases={problem.testCases ?? []} />{problem.templateKind === "data_science" && <ReadOnlyFiles files={problem.dataFiles ?? []} />}</> : <div className="space-y-3">{submissions.map((sub) => <article key={sub._id} className="rounded-lg border border-zinc-800 p-3 text-sm"><strong>{sub.status}</strong>{rankingProgressLabel(sub.rankingStatus) && <p className="text-xs text-zinc-400">{rankingProgressLabel(sub.rankingStatus)}</p>}<p className="text-zinc-400">{sub.submittedAt ? new Date(sub.submittedAt).toLocaleString() : ""}</p>{(sub.attempts ?? []).length > 0 && <><p className="mt-2 text-xs text-zinc-400">Attempts used: {sub.attempts.length} of {problem.maxAttempts ?? sub.attempts.length}</p><ol className="mt-1 space-y-1 text-xs">{sub.attempts.map((attempt: any) => <li key={attempt.attemptNo} className="flex justify-between gap-3 text-zinc-300"><span>Attempt {attempt.attemptNo} · {String(attempt.language ?? "").toUpperCase()}</span><span>{Math.round((attempt.passRate ?? 0) * 100)}% tests</span></li>)}</ol></>}</article>)}{submissions.length === 0 && <p className="text-sm text-zinc-400">No submissions yet.</p>}{!preview && <HintBulb key={problem.stageIndex ?? 0} problemId={problem._id} stageIndex={problem.stageIndex ?? 0} />}{!preview && <InjectionAttackPanel problemId={problem._id} />}{!preview && <ExplainYourCodePanel problemId={problem._id} />}</div>}
      </Panel>
      <PanelResizeHandle className="w-1 bg-zinc-800 hover:bg-indigo-500" />
      <Panel defaultSize={65} minSize={35} className="flex min-w-0 flex-col">
        <section className="flex min-h-0 flex-1 flex-col">
          <div
            ref={fullscreenShellRef}
            className="challenge-editor-shell flex min-h-0 flex-1 flex-col"
            onKeyDownCapture={(event) => {
              if (event.key !== "Escape" || document.fullscreenElement !== fullscreenShellRef.current) return
              event.preventDefault()
              event.stopPropagation()
              void document.exitFullscreen()
            }}
          >
          <div className="flex h-12 shrink-0 items-center gap-3 border-b border-zinc-800 px-3">
            <label className="sr-only" htmlFor="challenge-language">Language</label><select id="challenge-language" value={language} onChange={(event) => { const next = event.target.value; setLanguage(next); setSource(preview ? problem.starterCode?.[next] ?? FALLBACK_STARTER[next] ?? "" : localStorage.getItem(draftKey(problem, next)) ?? problem.starterCode?.[next] ?? FALLBACK_STARTER[next] ?? "") }} className="rounded border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-sm">{problem.enabledLanguages.map((lang) => <option key={lang} value={lang}>{shortLanguageName(lang)}</option>)}</select>
            {!preview && <button ref={fullscreenButtonRef} type="button" className="ml-auto text-xs text-zinc-400 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400" onClick={() => { if (!fullscreenShellRef.current) return; if (!document.fullscreenElement) void fullscreenShellRef.current.requestFullscreen(); else void document.exitFullscreen() }} aria-label={fullscreen ? "Exit fullscreen editor" : "Fullscreen editor"}>{fullscreen ? "Exit fullscreen" : "Fullscreen"}</button>}
            {!preview && <button type="button" className="text-xs text-zinc-400 hover:text-white" onClick={() => { if (window.confirm("Reset this language draft to the starter code?")) setSource(problem.starterCode?.[language] ?? FALLBACK_STARTER[language] ?? "") }}>Reset starter</button>}
          </div>
          <div className="flex min-h-0 flex-1">
            <div className="challenge-editor min-h-0 min-w-0 flex-1 overflow-auto">{editsFiles(problem.templateKind)
              ? <WorkspaceEditor value={source} fallback={problem.starterCode?.[language]} onChange={preview ? undefined : setSource} dataFiles={problem.dataFiles} extensions={[integrity.extension]} />
              : <CodeMirror value={source} onChange={setSource} extensions={editorExtensions} height="100%" theme="dark" basicSetup={{ lineNumbers: true, foldGutter: true }} readOnly={Boolean(preview)} aria-label="Challenge code editor" />}</div>
            {problem.aiAssistant && !preview && <aside className="w-72 shrink-0 overflow-auto border-l border-zinc-800 p-3"><AiRoundPanel problemId={problem._id} code={source} language={language} /></aside>}
          </div>
          </div>
          <div className="flex h-14 items-center justify-between border-t border-zinc-800 px-4"><span className="truncate text-sm text-amber-300" aria-live="polite">{message}</span><div className="flex items-center gap-2">{preview && <span className="text-xs text-zinc-400">Preview is read-only; Run and submit require student access.</span>}<button disabled={busy || Boolean(preview)} onClick={() => void run()} className="rounded-md border border-zinc-700 px-4 py-2 text-sm disabled:opacity-50">{busy ? "Working…" : "Run"}</button>{!preview && <button disabled={busy} onClick={() => void submit()} className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold disabled:opacity-50">Submit</button>}</div></div>
        </section>
        <section className="h-[34%] min-h-40 border-t border-zinc-800">
          <div role="tablist" aria-label="Editor output" className="flex h-10 items-center gap-3 border-b border-zinc-800 px-3"><button type="button" role="tab" id="desktop-test-case-tab" aria-selected={resultTab === "tests"} onClick={() => setResultTab("tests")} className={`text-xs ${resultTab === "tests" ? "text-white" : "text-zinc-500"}`}>Test Case</button><button type="button" role="tab" id="desktop-result-tab" aria-selected={resultTab === "result"} onClick={() => setResultTab("result")} className={`text-xs ${resultTab === "result" ? "text-white" : "text-zinc-500"}`}>Result</button></div>
          {resultTab === "tests" ? <div role="tabpanel" aria-labelledby="desktop-test-case-tab" className="h-[calc(100%-40px)] overflow-auto"><ChallengeTestPanel cases={sampleCases} useCustom={useCustom} onUseCustomChange={setUseCustom} customInput={customInput} onCustomInputChange={setCustomInput} idPrefix="desktop" allowCustom={!editsFiles(problem.templateKind)} /></div> : <div className="h-[calc(100%-40px)] space-y-2 overflow-auto p-3">{results.length === 0 ? <p className="text-xs text-zinc-500">Run your code to see per-case results.</p> : results.map((item, i) => <article key={i} className="rounded border border-zinc-800 p-2 text-xs"><div className="flex justify-between"><strong>TC {String(i + 1).padStart(2, "0")}</strong><span className={item.passed || resultLabel(item) === "Ran" ? "text-emerald-400" : "text-red-400"}>{resultLabel(item)}</span></div><pre className="mt-2 whitespace-pre-wrap text-zinc-300">{item.actualOutput || "(no output)"}</pre>{item.stderr && <pre className="mt-2 whitespace-pre-wrap text-amber-300">stderr: {item.stderr}</pre>}<p className="mt-1 text-zinc-500">Time: {item.time != null ? `${item.time} s` : "n/a"} · Memory: {item.memory != null ? `${item.memory} KB` : "n/a"}</p></article>)}</div>}
        </section>
      </Panel>
    </PanelGroup> : <div className="flex min-h-0 flex-1 flex-col">
      <nav aria-label="Challenge sections" className="flex gap-2 border-b border-zinc-800 p-2">
        <button type="button" aria-current={mobileView === "problem" ? "page" : undefined} onClick={() => setMobileView("problem")} className="rounded bg-zinc-800 px-3 py-2 text-sm">Problem</button>
        <button type="button" aria-current={mobileView === "editor" ? "page" : undefined} onClick={() => setMobileView("editor")} className="rounded bg-zinc-800 px-3 py-2 text-sm">Editor</button>
      </nav>
      {mobileView === "problem" ? <div className="flex-1 overflow-auto p-4"><h1 className="text-xl font-bold">{problem.title}</h1><p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-zinc-300">{problem.description}</p>{problem.templateKind === "data_science" && <ReadOnlyFiles files={problem.dataFiles ?? []} />}</div> : <section className="flex min-h-0 flex-1 flex-col" aria-label="Mobile challenge editor">
        <div className="flex items-center gap-2 border-b border-zinc-800 p-2"><label className="sr-only" htmlFor="mobile-challenge-language">Language</label><select id="mobile-challenge-language" aria-label="Language" value={language} onChange={(e) => { const next = e.target.value; setLanguage(next); setSource(preview ? problem.starterCode?.[next] ?? FALLBACK_STARTER[next] ?? "" : localStorage.getItem(draftKey(problem, next)) ?? problem.starterCode?.[next] ?? FALLBACK_STARTER[next] ?? "") }} className="rounded bg-zinc-900 p-2">{problem.enabledLanguages.map((lang) => <option key={lang} value={lang}>{shortLanguageName(lang)}</option>)}</select><button disabled={busy || Boolean(preview)} onClick={() => void run()} className="ml-auto rounded border border-zinc-700 px-3 py-2 text-sm disabled:opacity-50">{busy ? "Working…" : "Run"}</button>{!preview && <button disabled={busy} onClick={() => void submit()} className="rounded bg-indigo-600 px-3 py-2 text-sm disabled:opacity-50">Submit</button>}</div>
        <div className="challenge-editor min-h-0 flex-1 overflow-auto">{editsFiles(problem.templateKind)
          ? <WorkspaceEditor value={source} fallback={problem.starterCode?.[language]} onChange={preview ? undefined : setSource} dataFiles={problem.dataFiles} extensions={[integrity.extension]} />
          : <CodeMirror value={source} onChange={setSource} extensions={editorExtensions} theme="dark" basicSetup={{ lineNumbers: true }} readOnly={Boolean(preview)} aria-label="Challenge code editor" />}</div>
        {problem.aiAssistant && !preview && <div className="max-h-[35%] shrink-0 overflow-auto border-t border-zinc-800 p-3"><AiRoundPanel problemId={problem._id} code={source} language={language} /></div>}
        <section className="flex h-[34%] min-h-40 flex-col border-t border-zinc-800" aria-label="Mobile editor output">
          <div role="tablist" aria-label="Editor output" className="flex h-10 shrink-0 items-center gap-3 border-b border-zinc-800 px-3">
            <button type="button" role="tab" aria-selected={resultTab === "tests"} id="mobile-test-case-tab" onClick={() => setResultTab("tests")} className={`text-xs ${resultTab === "tests" ? "text-white" : "text-zinc-500"}`}>Test Case</button>
            <button type="button" role="tab" aria-selected={resultTab === "result"} id="mobile-result-tab" onClick={() => setResultTab("result")} className={`text-xs ${resultTab === "result" ? "text-white" : "text-zinc-500"}`}>Result</button>
          </div>
          {resultTab === "tests" ? <div role="tabpanel" aria-labelledby="mobile-test-case-tab" className="overflow-auto"><ChallengeTestPanel cases={sampleCases} useCustom={useCustom} onUseCustomChange={setUseCustom} customInput={customInput} onCustomInputChange={setCustomInput} idPrefix="mobile" allowCustom={!editsFiles(problem.templateKind)} /></div> : <div role="tabpanel" aria-labelledby="mobile-result-tab" className="min-h-0 flex-1 space-y-2 overflow-auto p-3 text-xs">{message && <p className="text-amber-300" aria-live="polite">{message}</p>}{results.length === 0 ? <p className="text-zinc-500">Run your code to see per-case results.</p> : results.map((item, i) => <article key={i} className="rounded border border-zinc-800 p-2"><div className="flex justify-between"><strong>TC {String(i + 1).padStart(2, "0")}</strong><span className={item.passed || resultLabel(item) === "Ran" ? "text-emerald-400" : "text-red-400"}>{resultLabel(item)}</span></div><pre className="mt-2 whitespace-pre-wrap text-zinc-300">{item.actualOutput || "(no output)"}</pre>{item.stderr && <pre className="mt-2 whitespace-pre-wrap text-amber-300">stderr: {item.stderr}</pre>}<p className="mt-1 text-zinc-500">Time: {item.time != null ? `${item.time} s` : "n/a"} · Memory: {item.memory != null ? `${item.memory} KB` : "n/a"}</p></article>)}</div>}
        </section>
      </section>}
    </div>}
  </main>
}
