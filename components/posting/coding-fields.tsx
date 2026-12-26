"use client"

import { useState } from "react"

import { ReferenceVerifier, type VerifyCaseResult } from "@/components/reference-verifier"
import { CODE_CLASS, Field, INPUT_CLASS, SMALL_BUTTON_CLASS } from "@/components/posting/field"
import { CHALLENGE_LANGUAGE_LABELS, FUNCTION_GRADING_LANGUAGES, type ChallengeLanguage } from "@/lib/challengeLanguages"
import { buildVerifyRequest, draftLanguages, draftReferenceLanguage, verifySignature, type PostingDraft } from "@/lib/postingForm"
import type { ProblemTemplate } from "@/lib/problemTemplates"

type FieldsProps = {
  draft: PostingDraft
  template: ProblemTemplate
  update: (change: Partial<PostingDraft>) => void
}

const METHOD_TYPES = ["int", "int[]", "boolean", "String", "String[]", "double"]

const replaceAt = <T,>(list: T[], index: number, change: Partial<T>) =>
  list.map((item, position) => (position === index ? { ...item, ...change } : item))

/** Run the poster's solution against their tests, without publishing. */
export function useReferenceCheck(draft: PostingDraft, onVerified: (signature: string | null) => void) {
  const [verifying, setVerifying] = useState(false)
  const [results, setResults] = useState<VerifyCaseResult[] | null>(null)
  const [error, setError] = useState("")

  async function verify() {
    setVerifying(true); setError(""); setResults(null)
    try {
      const signature = verifySignature(draft)
      const response = await fetch("/api/problems/verify-tests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildVerifyRequest(draft)),
      })
      const json = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(json.error ?? "Could not check your solution. Try again.")
      setResults(json.results ?? [])
      onVerified(json.allPassed ? signature : null)
      if (!json.allPassed) setError("Your solution fails some tests. Fix the tests or the solution, then check again.")
    } catch (err) {
      onVerified(null)
      setError(err instanceof Error ? err.message : "Could not check your solution. Try again.")
    } finally {
      setVerifying(false)
    }
  }

  return { verify, verifying, results, error }
}

/** Tests, starting code and the poster's own solution. */
export function CodingFields({ draft, template, update, verified, onVerified }: FieldsProps & {
  verified: boolean
  onVerified: (signature: string | null) => void
}) {
  const { verify, verifying, results, error } = useReferenceCheck(draft, onVerified)

  return (
    <div className="space-y-6">
      {template.startsFromCode && (
        <Field id="posting-starter" label="Code students start from" help="Your program with the mistake in it. It has to fail at least one of your tests.">
          <textarea id="posting-starter" aria-describedby="posting-starter-help" value={draft.starterCode} onChange={(event) => update({ starterCode: event.target.value })} className={CODE_CLASS} />
        </Field>
      )}

      {draft.functionGrading ? <MethodTests draft={draft} update={update} /> : (
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium text-[#1A1A1A]">Tests</legend>
          <p className="text-[11px] text-[#78716C]">We run each student&apos;s program with your input and compare what it prints. Students see the tests you leave visible, never the hidden ones.</p>
          {draft.tests.map((testCase, index) => (
            <div key={index} role="group" aria-label={`Test ${index + 1}`} className="space-y-2 rounded-xl border border-[#E8E2D9] bg-white p-3">
              <TestHeading index={index} hidden={testCase.hidden} removable={draft.tests.length > 1}
                onHidden={(hidden) => update({ tests: replaceAt(draft.tests, index, { hidden }) })}
                onRemove={() => update({ tests: draft.tests.filter((_, position) => position !== index) })} />
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="text-[11px] text-[#78716C]">Input
                  <textarea value={testCase.input} onChange={(event) => update({ tests: replaceAt(draft.tests, index, { input: event.target.value }) })} className={`${INPUT_CLASS} mt-1 min-h-16 font-mono text-xs`} />
                </label>
                <label className="text-[11px] text-[#78716C]">Expected output
                  <textarea value={testCase.expectedOutput} onChange={(event) => update({ tests: replaceAt(draft.tests, index, { expectedOutput: event.target.value }) })} className={`${INPUT_CLASS} mt-1 min-h-16 font-mono text-xs`} />
                </label>
              </div>
            </div>
          ))}
          <button type="button" className={SMALL_BUTTON_CLASS} onClick={() => update({ tests: [...draft.tests, { input: "", expectedOutput: "", hidden: true }] })}>Add a test</button>
        </fieldset>
      )}

      <ReferenceVerifier
        languages={draftLanguages(draft)}
        referenceSolution={draft.referenceSolution}
        referenceLanguage={draftReferenceLanguage(draft)}
        onChange={(referenceSolution, referenceLanguage) => update({ referenceSolution, referenceLanguage })}
        onVerify={() => void verify()}
        verifying={verifying}
        verified={verified}
        results={results}
        error={error}
      />
    </div>
  )
}

function TestHeading({ index, hidden, removable, onHidden, onRemove }: {
  index: number
  hidden: boolean
  removable: boolean
  onHidden: (hidden: boolean) => void
  onRemove: () => void
}) {
  return (
    <div className="flex items-center justify-between text-xs text-[#1A1A1A]">
      <span className="font-medium">Test {index + 1}</span>
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={hidden} onChange={(event) => onHidden(event.target.checked)} />Hidden from students</label>
        {removable && <button type="button" aria-label={`Remove test ${index + 1}`} onClick={onRemove} className="text-[#78716C] underline hover:text-red-700">Remove</button>}
      </div>
    </div>
  )
}

/** Java only: the tests call one method. */
function MethodTests({ draft, update }: Omit<FieldsProps, "template">) {
  return (
    <fieldset className="space-y-4 rounded-xl border border-[#E8E2D9] bg-[#FAF7F2] p-4">
      <legend className="px-1 text-sm font-medium text-[#1A1A1A]">The Java method students write</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="posting-method" label="Method name" help="Students write this method inside a class called Solution.">
          <input id="posting-method" value={draft.functionName} onChange={(event) => update({ functionName: event.target.value })} className={`${INPUT_CLASS} font-mono`} />
        </Field>
        <Field id="posting-returns" label="Returns" help="The type of the answer.">
          <select id="posting-returns" value={draft.returnType} onChange={(event) => update({ returnType: event.target.value })} className={INPUT_CLASS}>
            {METHOD_TYPES.map((type) => <option key={type}>{type}</option>)}
          </select>
        </Field>
      </div>
      <div className="space-y-2">
        <p className="text-xs text-[#1A1A1A]">Parameters</p>
        {draft.parameters.map((parameter, index) => (
          <div key={index} className="flex items-center gap-2">
            <input aria-label={`Parameter ${index + 1} name`} value={parameter.name} onChange={(event) => update({ parameters: replaceAt(draft.parameters, index, { name: event.target.value }) })} className={`${INPUT_CLASS} font-mono`} />
            <select aria-label={`Parameter ${index + 1} type`} value={parameter.type} onChange={(event) => update({ parameters: replaceAt(draft.parameters, index, { type: event.target.value }) })} className={INPUT_CLASS}>
              {METHOD_TYPES.map((type) => <option key={type}>{type}</option>)}
            </select>
            {draft.parameters.length > 1 && <button type="button" aria-label={`Remove parameter ${index + 1}`} className="text-xs text-[#78716C] underline" onClick={() => update({ parameters: draft.parameters.filter((_, position) => position !== index) })}>Remove</button>}
          </div>
        ))}
        <button type="button" className={SMALL_BUTTON_CLASS} onClick={() => update({ parameters: [...draft.parameters, { name: `value${draft.parameters.length + 1}`, type: "int" }] })}>Add a parameter</button>
      </div>
      <div className="space-y-2">
        <p className="text-xs text-[#1A1A1A]">Tests</p>
        <p className="text-[11px] text-[#78716C]">Write the inputs by name, like {'{"n": 1}'}. We call the method and compare its answer.</p>
        {draft.functionTests.map((testCase, index) => (
          <div key={index} role="group" aria-label={`Test ${index + 1}`} className="space-y-2 rounded-xl border border-[#E8E2D9] bg-white p-3">
            <TestHeading index={index} hidden={testCase.hidden} removable={draft.functionTests.length > 1}
              onHidden={(hidden) => update({ functionTests: replaceAt(draft.functionTests, index, { hidden }) })}
              onRemove={() => update({ functionTests: draft.functionTests.filter((_, position) => position !== index) })} />
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="text-[11px] text-[#78716C]">Inputs
                <input value={testCase.inputsJson} onChange={(event) => update({ functionTests: replaceAt(draft.functionTests, index, { inputsJson: event.target.value }) })} className={`${INPUT_CLASS} mt-1 font-mono text-xs`} />
              </label>
              <label className="text-[11px] text-[#78716C]">Expected answer
                <input value={testCase.expectedOutput} onChange={(event) => update({ functionTests: replaceAt(draft.functionTests, index, { expectedOutput: event.target.value }) })} className={`${INPUT_CLASS} mt-1 font-mono text-xs`} />
              </label>
            </div>
          </div>
        ))}
        <button type="button" className={SMALL_BUTTON_CLASS} onClick={() => update({ functionTests: [...draft.functionTests, { inputsJson: "{}", expectedOutput: "", hidden: true }] })}>Add a test</button>
      </div>
    </fieldset>
  )
}

/** Behind the Advanced toggle: language, how the tests run, extra languages, optional starting code. */
export function CodingAdvancedFields({ draft, template, update }: FieldsProps) {
  const canCallMethod = !template.startsFromCode && (FUNCTION_GRADING_LANGUAGES as readonly string[]).includes(draft.language)

  function chooseLanguage(language: ChallengeLanguage) {
    update({
      language,
      otherLanguages: draft.otherLanguages.filter((other) => other !== language),
      functionGrading: false,
      // Starting code is written in one language, so it cannot follow the change.
      ...(template.startsFromCode ? {} : { starterCode: "" }),
    })
  }

  return (
    <div className="space-y-4">
      <Field id="posting-language" label="Language" help="Python unless you change it.">
        <select id="posting-language" value={draft.language} onChange={(event) => chooseLanguage(event.target.value as ChallengeLanguage)} className={INPUT_CLASS}>
          {template.languages.map((language) => <option key={language} value={language}>{CHALLENGE_LANGUAGE_LABELS[language]}</option>)}
        </select>
      </Field>

      {canCallMethod && (
        <Field id="posting-grading" label="How we run the tests" help="A whole program reads its input and prints an answer. A single method is called directly.">
          <select id="posting-grading" value={draft.functionGrading ? "method" : "program"} onChange={(event) => update({ functionGrading: event.target.value === "method" })} className={INPUT_CLASS}>
            <option value="program">Run the whole program</option>
            <option value="method">Call one Java method</option>
          </select>
        </Field>
      )}

      {!template.startsFromCode && !draft.functionGrading && <>
        <fieldset>
          <legend className="text-sm font-medium text-[#1A1A1A]">Also allow</legend>
          <div className="mt-1.5 flex flex-wrap gap-4 text-sm text-[#1A1A1A]">
            {template.languages.filter((language) => language !== draft.language).map((language) => (
              <label key={language} className="flex items-center gap-2">
                <input type="checkbox" checked={draft.otherLanguages.includes(language)} onChange={(event) => update({ otherLanguages: event.target.checked ? [...draft.otherLanguages, language] : draft.otherLanguages.filter((other) => other !== language) })} />
                {CHALLENGE_LANGUAGE_LABELS[language]}
              </label>
            ))}
          </div>
          <p className="mt-1.5 text-[11px] text-[#78716C]">Students may pick any language you tick. The same tests are used for all of them.</p>
        </fieldset>
        <Field id="posting-optional-starter" label="Starting code (optional)" help={`What the editor holds when a student opens it, in ${CHALLENGE_LANGUAGE_LABELS[draft.language]}. Leave it empty for a blank program.`}>
          <textarea id="posting-optional-starter" value={draft.starterCode} onChange={(event) => update({ starterCode: event.target.value })} className={CODE_CLASS} />
        </Field>
      </>}
    </div>
  )
}
