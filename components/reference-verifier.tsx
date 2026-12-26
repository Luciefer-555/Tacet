"use client"

import { Button } from "@/components/ui/button"
import { verdictLabel } from "@/lib/judgeVerdict"
import { shortLanguageName } from "@/lib/challengeLanguages"

export type VerifyCaseResult = {
  index: number
  hidden: boolean
  input: string
  expectedOutput: string
  actualOutput: string
  passed: boolean
  verdict?: string
}

/**
 * Reference-solution box for a draft coding challenge. The author pastes a working
 * solution and runs it against every test case; Publish stays blocked until the
 * current tests and solution have passed. The solution is stored select:false and
 * never sent to students.
 */
export function ReferenceVerifier({
  languages,
  referenceSolution,
  referenceLanguage,
  onChange,
  onVerify,
  verifying,
  verified,
  results,
  error,
}: {
  languages: string[]
  referenceSolution: string
  referenceLanguage: string
  onChange: (solution: string, language: string) => void
  onVerify: () => void
  verifying: boolean
  verified: boolean
  results: VerifyCaseResult[] | null
  error: string
}) {
  return (
    <section aria-label="Your solution" className="space-y-3 rounded-xl border border-[#E8E2D9] bg-[#FAF7F2] p-4 text-xs text-[#1A1A1A]">
      <div>
        <p className="text-sm font-medium">Your own solution</p>
        <p className="text-[11px] text-[#78716C]">Paste a solution you know is correct. We run it on every test, hidden ones too, and you can go on once it passes them all. Students never see it.</p>
      </div>
      {languages.length > 1 && <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="reference-language">Written in</label>
        <select id="reference-language" value={referenceLanguage} onChange={(e) => onChange(referenceSolution, e.target.value)} className="rounded border border-[#E8E2D9] bg-white px-2 py-1">
          {languages.map((language) => <option key={language} value={language}>{shortLanguageName(language)}</option>)}
        </select>
      </div>}
      <label className="block">Solution code
        <textarea value={referenceSolution} onChange={(e) => onChange(e.target.value, referenceLanguage)} className="mt-1 min-h-28 w-full rounded border border-[#E8E2D9] bg-white p-2 font-mono" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" size="sm" disabled={verifying || !referenceSolution.trim()} onClick={onVerify} className="text-xs">
          {verifying ? "Checking…" : "Check my solution"}
        </Button>
        {verified && <span role="status" className="text-emerald-700">It passes every test.</span>}
      </div>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {results && <VerificationResults results={results} />}
    </section>
  )
}

export function VerificationResults({ results }: { results: VerifyCaseResult[] }) {
  return (
        <table className="w-full text-left" aria-label="Verification results">
          <thead className="text-[#78716C]"><tr><th className="py-1 pr-2 font-medium">Test</th><th className="py-1 pr-2 font-medium">Type</th><th className="py-1 pr-2 font-medium">Result</th><th className="py-1 font-medium">Output</th></tr></thead>
          <tbody>
            {results.map((result) => (
              <tr key={result.index} className="border-t border-[#E8E2D9] align-top">
                <td className="py-1 pr-2">TC {String(result.index + 1).padStart(2, "0")}</td>
                <td className="py-1 pr-2">{result.hidden ? "Hidden" : "Sample"}</td>
                <td className={`py-1 pr-2 font-medium ${result.passed ? "text-emerald-700" : "text-red-700"}`}>{verdictLabel(result.verdict, result.passed)}</td>
                <td className="py-1 font-mono">{result.passed ? "" : result.actualOutput === result.expectedOutput ? `did not run cleanly and print: ${JSON.stringify(result.actualOutput)}` : `got ${JSON.stringify(result.actualOutput)}, expected ${JSON.stringify(result.expectedOutput)}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
  )
}
