"use client"

import { useState } from "react"
import CodeMirror, { type Extension } from "@uiw/react-codemirror"

import { bundleFiles, parseBundle, type WorkspaceFile } from "@/lib/workspace"

/**
 * The files of a project or DevOps task, one tab each. `value` is the same one
 * string a submission carries; files the student may only read are shown but
 * never become part of it.
 */
export function WorkspaceEditor({ value, fallback, onChange, dataFiles = [], extensions = [], height = "100%" }: {
  value: string
  /** The starting files, shown if `value` is not a set of files yet. */
  fallback?: string
  /** Left out, the editor is read-only. */
  onChange?: (value: string) => void
  dataFiles?: WorkspaceFile[]
  extensions?: Extension[]
  height?: string
}) {
  const [selected, setSelected] = useState(0)
  const files = parseBundle(value) ?? parseBundle(fallback) ?? []
  const all = [...files, ...dataFiles]
  const index = selected < all.length ? selected : 0
  const file = all[index]
  if (!file) return <p className="p-3 text-xs">This challenge has no files to show.</p>
  const editable = Boolean(onChange) && index < files.length

  return (
    <div className="flex h-full min-h-0 flex-col bg-zinc-950 text-zinc-100">
      <div role="tablist" aria-label="Files" className="flex shrink-0 gap-1 overflow-x-auto border-b border-zinc-800 p-1">
        {all.map((entry, position) => (
          <button key={entry.path} type="button" role="tab" aria-selected={position === index} onClick={() => setSelected(position)}
            className={`shrink-0 rounded px-3 py-1 font-mono text-xs ${position === index ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-white"}`}>
            {entry.path}{position >= files.length ? " (read only)" : ""}
          </button>
        ))}
      </div>
      <div className="challenge-editor min-h-0 flex-1 overflow-auto">
        {/* Keyed by file, so one file's undo history can never write into another. */}
        <CodeMirror key={file.path} value={file.content} height={height} theme="dark" extensions={extensions} readOnly={!editable} aria-label={`Editor for ${file.path}`}
          onChange={(content) => { if (editable) onChange?.(bundleFiles(files.map((entry, position) => (position === index ? { ...entry, content } : entry)))) }} />
      </div>
    </div>
  )
}

/** A dataset, shown to read beside a data science task. */
export function ReadOnlyFiles({ files }: { files: WorkspaceFile[] }) {
  if (!files.length) return null
  return (
    <section aria-label="Files" className="mt-4 space-y-2">
      {files.map((file) => (
        <details key={file.path} className="rounded border border-zinc-800 p-2 text-xs">
          <summary className="cursor-pointer font-mono">{file.path}</summary>
          <pre className="mt-2 max-h-64 overflow-auto whitespace-pre">{file.content.slice(0, 20_000)}{file.content.length > 20_000 ? "\n… the rest is read by your program" : ""}</pre>
        </details>
      ))}
    </section>
  )
}
