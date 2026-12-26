"use client"

import { useState } from "react"
import CodeMirror from "@uiw/react-codemirror"

import { ChallengeStatement, FALLBACK_STARTER, MarkdownDescription } from "@/components/challenge-statement"
import { DbChallengeView } from "@/components/db-challenge-view"
import { QuizQuestions } from "@/components/quiz-questions"
import { ReadOnlyFiles, WorkspaceEditor } from "@/components/workspace-editor"
import { editorLanguage } from "@/lib/editorLanguage"
import { bundleFiles } from "@/lib/workspace"
import { CHALLENGE_LANGUAGE_LABELS } from "@/lib/challengeLanguages"
import type { StudentPreviewData } from "@/lib/postingForm"

/**
 * The challenge as a student will see it, before it is published. It draws the
 * student page's own problem pane and editor from the draft; Run and Submit are
 * off because nothing has been saved yet.
 */
export function StudentPreview({ preview }: { preview: StudentPreviewData }) {
  const [chosenLanguage, setLanguage] = useState<string>(preview.languages[0] ?? "python")

  if (preview.written) {
    return (
      <section aria-label="Student preview" className="max-h-[36rem] space-y-5 overflow-auto rounded-xl bg-zinc-950 p-5 text-zinc-100">
        <h4 className="text-xl font-semibold">{preview.title}</h4>
        <MarkdownDescription text={preview.description} />
        <textarea aria-label="Where students write their answer" disabled className="min-h-40 w-full rounded-lg border border-zinc-700 bg-zinc-900 p-4" />
      </section>
    )
  }

  if (preview.quiz.length) {
    return (
      <section aria-label="Student preview" className="max-h-[36rem] space-y-5 overflow-auto rounded-xl bg-zinc-950 p-5 text-zinc-100">
        <h4 className="text-xl font-semibold">{preview.title}</h4>
        <MarkdownDescription text={preview.description} />
        <QuizQuestions quiz={preview.quiz} answers={[]} disabled />
      </section>
    )
  }

  if (preview.dbType) {
    return (
      <section aria-label="Student preview" className="max-h-[36rem] overflow-auto rounded-xl border border-[#E8E2D9]">
        <DbChallengeView preview problem={{ _id: "", title: preview.title, description: preview.description, difficulty: preview.difficulty, dbType: preview.dbType, schemaDefinition: preview.schemaDefinition }} />
      </section>
    )
  }

  const language = (preview.languages as string[]).includes(chosenLanguage) ? chosenLanguage : preview.languages[0]
  return (
    <section aria-label="Student preview" className="flex h-[36rem] flex-col overflow-hidden rounded-xl bg-zinc-950 text-zinc-100">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-zinc-800 px-5 text-sm">
        <span className="truncate font-medium">{preview.title}</span>
        <span className="text-xs text-zinc-400">{preview.difficulty}</span>
      </header>
      <div className="grid min-h-0 flex-1 overflow-auto md:grid-cols-[35fr_65fr] md:overflow-hidden">
        <div className="overflow-auto border-b border-zinc-800 p-5 md:border-b-0 md:border-r">
          <ChallengeStatement title={preview.title} description={preview.description} testCases={preview.testCases} />
          {!preview.files.length && <ReadOnlyFiles files={preview.dataFiles} />}
        </div>
        <div className="flex min-h-0 min-w-0 flex-col">
          <div className="flex h-12 shrink-0 items-center border-b border-zinc-800 px-3">
            <label className="sr-only" htmlFor="preview-language">Preview language</label>
            <select id="preview-language" value={language} onChange={(event) => setLanguage(event.target.value)} className="rounded border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-sm">
              {preview.languages.map((option) => <option key={option} value={option}>{CHALLENGE_LANGUAGE_LABELS[option]}</option>)}
            </select>
          </div>
          <div className="flex min-h-0 flex-1">
            <div className="challenge-editor min-h-40 min-w-0 flex-1 overflow-auto">
              {preview.files.length
                ? <WorkspaceEditor value={bundleFiles(preview.files)} dataFiles={preview.dataFiles} />
                : <CodeMirror value={preview.starterCode[language] ?? FALLBACK_STARTER[language] ?? ""} extensions={editorLanguage(language)} height="100%" theme="dark" readOnly aria-label="Preview code editor" />}
            </div>
            {preview.aiAssistant && (
              <aside aria-label="AI assistant" className="w-56 shrink-0 overflow-auto border-l border-zinc-800 p-3 text-xs text-zinc-400">
                <p className="font-semibold text-zinc-100">AI assistant</p>
                <p className="mt-1">Students can ask it questions here in the second of three stages. You see every question.</p>
              </aside>
            )}
          </div>
          <div className="flex h-14 shrink-0 items-center justify-end gap-2 border-t border-zinc-800 px-4">
            <span className="mr-auto text-xs text-zinc-400">Preview only. Students can run and submit here.</span>
            <button type="button" disabled className="rounded-md border border-zinc-700 px-4 py-2 text-sm opacity-50">Run</button>
            <button type="button" disabled className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold opacity-50">Submit</button>
          </div>
        </div>
      </div>
    </section>
  )
}
