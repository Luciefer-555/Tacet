"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useAuth } from "@/app/providers"
import Navbar from "@/components/navbar"
import EmailVerificationBanner from "@/components/email-verification-banner"
import { NotesRichEditor, plainTextToNoteHtml } from "@/components/notes-rich-editor"

type NoteSummary = { id: string; title: string; createdAt: string; updatedAt: string }
type NoteDetail = NoteSummary & { content: string; contentFormat?: "text" | "html" }
type Draft = { id: string; title: string; content: string }
type PanelSize = { width: number; height: number }
type SaveState = "saved" | "saving" | "error"
type NotesResponse = { error?: string; note?: NoteDetail; notes?: NoteSummary[] }

const PANEL_SIZE_KEY = "tacet_notes_panel_size"
const DEFAULT_PANEL_SIZE = { width: 820, height: 650 }
const SAVE_RETRY_DELAYS = [2_000, 5_000, 15_000]

async function responseBody(response: Response, fallback: string): Promise<NotesResponse> {
  let body: NotesResponse
  try {
    const text = await response.text()
    if (!text) throw new Error("Empty response")
    const parsed: unknown = JSON.parse(text)
    if (!parsed || typeof parsed !== "object") throw new Error("Invalid response")
    body = parsed as NotesResponse
  } catch {
    throw new Error(fallback)
  }
  if (!response.ok) {
    throw new Error(body.error && body.error !== "Internal error" ? body.error : fallback)
  }
  return body
}

async function responseNote(response: Response, fallback: string): Promise<NoteDetail> {
  const body = await responseBody(response, fallback)
  if (!body.note) throw new Error(fallback)
  return body.note
}

export function NotesRoute() {
  const router = useRouter()
  const { isLoggedIn, isLoading, user } = useAuth()

  useEffect(() => {
    if (!isLoading && !isLoggedIn) router.replace('/login')
    else if (!isLoading && isLoggedIn && user?.role !== "student") router.replace('/')
  }, [isLoading, isLoggedIn, user?.role, router])

  if (isLoading || !isLoggedIn || user?.role !== "student") return null

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#1A1A1A]">
      <Navbar currentPage="notes" onNavigate={() => router.push("/")} />
      <main className="min-h-screen pt-16">
        <EmailVerificationBanner />
        <NotesWorkspace />
      </main>
    </div>
  )
}

function NotesWorkspace() {
  const [notes, setNotes] = useState<NoteSummary[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [title, setTitle] = useState("")
  const [content, setContent] = useState("")
  const [characterCount, setCharacterCount] = useState(0)
  const [saveState, setSaveState] = useState<SaveState>("saved")
  const [error, setError] = useState("")
  const [retryCreate, setRetryCreate] = useState(false)
  const [panelSize, setPanelSize] = useState<PanelSize>(DEFAULT_PANEL_SIZE)
  const [loading, setLoading] = useState(true)
  const panelRef = useRef<HTMLElement>(null)
  const latestDraftRef = useRef<Draft | null>(null)
  const savedDraftRef = useRef<Draft | null>(null)
  const saveInFlightRef = useRef<Promise<boolean> | null>(null)
  const retryTimerRef = useRef<number | null>(null)
  const retryCountRef = useRef(0)

  latestDraftRef.current = selectedId ? { id: selectedId, title, content } : null

  const saveDraft = useCallback((draft: Draft): Promise<boolean> => {
    if (saveInFlightRef.current) return saveInFlightRef.current
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
    }

    const task = (async () => {
      let nextDraft = latestDraftRef.current?.id === draft.id ? latestDraftRef.current : draft
      while (nextDraft) {
        const alreadySaved = savedDraftRef.current
        if (alreadySaved?.id === nextDraft.id && alreadySaved.title === nextDraft.title && alreadySaved.content === nextDraft.content) {
          setSaveState("saved")
          setError("")
          return true
        }

        setSaveState("saving")
        try {
          const response = await fetch(`/api/notes/${nextDraft.id}`, {
            method: "PATCH",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ title: nextDraft.title, content: nextDraft.content, contentFormat: "html" }),
          })
          const saved = await responseNote(response, "Could not save this note. Please retry.")
          savedDraftRef.current = { id: saved.id, title: saved.title, content: saved.content }
          setNotes((current) => current.map((note) => note.id === saved.id
            ? { id: saved.id, title: saved.title, createdAt: saved.createdAt, updatedAt: saved.updatedAt }
            : note).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)))
          retryCountRef.current = 0

          const latest = latestDraftRef.current
          if (latest?.id === saved.id && (latest.title !== saved.title || latest.content !== saved.content)) {
            nextDraft = latest
            continue
          }
          setSaveState("saved")
          setError("")
          return true
        } catch (cause: unknown) {
          const latest = latestDraftRef.current
          if (latest?.id === nextDraft.id) {
            setSaveState("error")
            setError(cause instanceof Error ? cause.message : "Could not save this note.")
            const delay = SAVE_RETRY_DELAYS[retryCountRef.current]
            if (delay !== undefined) {
              retryCountRef.current += 1
              retryTimerRef.current = window.setTimeout(() => {
                retryTimerRef.current = null
                const current = latestDraftRef.current
                if (current?.id === nextDraft?.id) void saveDraft(current)
              }, delay)
            }
          }
          return false
        }
      }
      return true
    })()

    saveInFlightRef.current = task
    void task.finally(() => {
      if (saveInFlightRef.current === task) saveInFlightRef.current = null
    })
    return task
  }, [])

  const isDirty = Boolean(selectedId && (
    savedDraftRef.current?.id !== selectedId
    || savedDraftRef.current.title !== title
    || savedDraftRef.current.content !== content
  ))

  const flushSave = useCallback(async () => {
    const draft = latestDraftRef.current
    if (!draft) return true
    const saved = savedDraftRef.current
    if (saved?.id === draft.id && saved.title === draft.title && saved.content === draft.content) return true
    return saveDraft(draft)
  }, [saveDraft])

  useEffect(() => {
    let active = true
    fetch("/api/notes", { credentials: "include" })
      .then(async (response) => {
        const body = await responseBody(response, "Could not load notes. Please retry.")
        if (!Array.isArray(body.notes)) throw new Error("Could not load notes. Please retry.")
        if (active) setNotes(body.notes)
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load notes.")
      })
      .finally(() => { if (active) setLoading(false) })
    try {
      const stored = localStorage.getItem(PANEL_SIZE_KEY)
      if (stored) {
        const size = JSON.parse(stored) as Partial<PanelSize>
        if (Number.isFinite(size.width) && Number.isFinite(size.height)) {
          setPanelSize({
            width: Math.min(1200, Math.max(360, size.width!)),
            height: Math.min(1000, Math.max(400, size.height!)),
          })
        }
      }
    } catch { /* Storage may be unavailable; use the default panel size. */ }
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!isDirty || !selectedId) return
    const draft = { id: selectedId, title, content }
    setSaveState("saving")
    const timer = window.setTimeout(() => { void saveDraft(draft) }, 800)
    return () => window.clearTimeout(timer)
  }, [selectedId, title, content, isDirty, saveDraft])

  useEffect(() => {
    const retryWhenOnline = () => {
      const draft = latestDraftRef.current
      const saved = savedDraftRef.current
      if (!draft || (saved?.id === draft.id && saved.title === draft.title && saved.content === draft.content)) return
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current)
        retryTimerRef.current = null
      }
      retryCountRef.current = 0
      void saveDraft(draft)
    }
    window.addEventListener("online", retryWhenOnline)
    return () => {
      window.removeEventListener("online", retryWhenOnline)
      if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current)
    }
  }, [saveDraft])

  useEffect(() => {
    const saveBeforeLeave = () => {
      const draft = latestDraftRef.current
      const saved = savedDraftRef.current
      if (saveInFlightRef.current || !draft || (saved?.id === draft.id && saved.title === draft.title && saved.content === draft.content)) return
      const task = fetch(`/api/notes/${draft.id}`, {
        method: "PATCH",
        credentials: "include",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: draft.title, content: draft.content, contentFormat: "html" }),
      }).then(async (response) => {
        const note = await responseNote(response, "Could not save this note.")
        savedDraftRef.current = { id: note.id, title: note.title, content: note.content }
        return true
      }).catch(() => false)
      saveInFlightRef.current = task
      void task.finally(() => {
        if (saveInFlightRef.current === task) saveInFlightRef.current = null
      })
    }
    window.addEventListener("beforeunload", saveBeforeLeave)
    return () => window.removeEventListener("beforeunload", saveBeforeLeave)
  }, [])

  async function openNote(id: string) {
    if (!(await flushSave())) return
    setError("")
    try {
      const note = await responseNote(
        await fetch(`/api/notes/${id}`, { credentials: "include" }),
        "Could not open note. Please retry."
      )
      const richContent = note.contentFormat === "html" ? note.content : plainTextToNoteHtml(note.content)
      const draft = { id: note.id, title: note.title, content: richContent }
      setSelectedId(note.id)
      setTitle(note.title)
      setContent(richContent)
      setCharacterCount(note.contentFormat === "html" ? note.content.replace(/<[^>]*>/g, "").replace(/&(?:amp|lt|gt|quot|#39);/g, "x").length : note.content.length)
      latestDraftRef.current = draft
      savedDraftRef.current = draft
      setSaveState("saved")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open note.")
    }
  }

  async function createNote() {
    if (!(await flushSave())) return
    setError("")
    setRetryCreate(false)
    try {
      const response = await fetch("/api/notes", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Untitled note", content: "", contentFormat: "html" }),
      })
      const note = await responseNote(response, "Could not create note. Please retry.")
      const draft = { id: note.id, title: note.title, content: note.content }
      setNotes((current) => [
        { id: note.id, title: note.title, createdAt: note.createdAt, updatedAt: note.updatedAt },
        ...current,
      ])
      setSelectedId(note.id)
      setTitle(note.title)
      setContent(note.content)
      setCharacterCount(0)
      latestDraftRef.current = draft
      savedDraftRef.current = draft
      setSaveState("saved")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create note.")
      setRetryCreate(true)
    }
  }

  async function renameNote(note: NoteSummary) {
    const nextTitle = window.prompt("Rename note", note.title)?.trim()
    if (!nextTitle || nextTitle === note.title) return
    if (selectedId === note.id && !(await flushSave())) return
    try {
      const response = await fetch(`/api/notes/${note.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: nextTitle }),
      })
      const updated = await responseNote(response, "Could not rename note. Please retry.")
      setNotes((current) => current.map((item) => item.id === updated.id
        ? { id: updated.id, title: updated.title, createdAt: updated.createdAt, updatedAt: updated.updatedAt }
        : item))
      if (selectedId === updated.id) {
        setTitle(updated.title)
        const draft = { id: updated.id, title: updated.title, content: updated.content }
        latestDraftRef.current = draft
        savedDraftRef.current = draft
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not rename note.")
    }
  }

  async function deleteNote(note: NoteSummary) {
    if (!window.confirm(`Delete “${note.title}”? This cannot be undone.`)) return
    if (selectedId === note.id && !(await flushSave())) return
    try {
      const response = await fetch(`/api/notes/${note.id}`, { method: "DELETE", credentials: "include" })
      if (!response.ok) throw new Error("Could not delete note.")
      setNotes((current) => current.filter((item) => item.id !== note.id))
      if (selectedId === note.id) {
        setSelectedId(null)
        setTitle("")
        setContent("")
        setCharacterCount(0)
        latestDraftRef.current = null
        savedDraftRef.current = null
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete note.")
    }
  }

  function savePanelSize() {
    const panel = panelRef.current
    if (!panel) return
    const rect = panel.getBoundingClientRect()
    try { localStorage.setItem(PANEL_SIZE_KEY, JSON.stringify({ width: rect.width, height: rect.height })) }
    catch { /* Resizing still works if browser storage is unavailable. */ }
  }

  return (
    <section className="relative min-h-[calc(100vh-4rem)] overflow-hidden bg-white px-4 py-7 sm:px-8">
      <div aria-hidden="true" className="notes-paper-grid pointer-events-none absolute inset-0" />
      <div className="relative z-10 mx-auto flex min-h-[calc(100vh-8rem)] max-w-[1500px] flex-col gap-5 md:flex-row md:items-start">
        <aside className="w-full shrink-0 rounded-2xl border border-[#E8E2D9] bg-white/85 p-4 shadow-sm backdrop-blur-sm md:mt-3 md:w-72">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <p className="font-serif text-2xl text-[#1A1A1A]">Notes</p>
              <p className="mt-0.5 text-xs text-[#78716C]">Your private writing space</p>
            </div>
            <button type="button" onClick={() => void createNote()} className="rounded-full bg-[#1A1A1A] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-[#3F3FF3]">
              New note
            </button>
          </div>
          {loading ? <p className="py-5 text-sm text-[#78716C]">Loading notes…</p> : notes.length === 0 ? (
            <p className="rounded-xl bg-[#FAF7F2] px-3 py-4 text-sm leading-6 text-[#78716C]">No notes yet. Create one to get started.</p>
          ) : (
            <ul className="max-h-[min(65vh,720px)] space-y-1 overflow-y-auto">
              {notes.map((note) => (
                <li key={note.id} className={`group rounded-xl border px-3 py-2.5 ${selectedId === note.id ? "border-[#D8D4FF] bg-[#F6F5FF]" : "border-transparent hover:bg-[#FAF7F2]"}`}>
                  <button type="button" onClick={() => void openNote(note.id)} className="block w-full min-w-0 text-left">
                    <span className="block truncate text-sm font-medium text-[#1A1A1A]">{note.title}</span>
                    <span className="mt-1 block text-[11px] text-[#78716C]">Updated {new Date(note.updatedAt).toLocaleDateString()}</span>
                  </button>
                  <div className="mt-2 flex gap-3 text-[11px] text-[#78716C]">
                    <button type="button" onClick={() => void renameNote(note)} className="hover:text-[#3F3FF3]">Rename</button>
                    <button type="button" onClick={() => void deleteNote(note)} className="hover:text-red-600">Delete</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <section
          ref={panelRef}
          onMouseUp={savePanelSize}
          onTouchEnd={savePanelSize}
          style={{ width: panelSize.width, height: panelSize.height, maxWidth: "min(100%, 1200px)", maxHeight: "min(1000px, calc(100vh - 6rem))", resize: "both" }}
          className="relative flex min-h-[400px] min-w-0 max-w-full flex-col overflow-auto rounded-2xl border border-[#E8E2D9] bg-white shadow-sm md:mt-3 md:min-w-[360px]"
        >
          <div aria-hidden="true" className="notes-paper-grid pointer-events-none absolute inset-0" />
          {selectedId ? (
            <>
              <div className="relative z-10 flex items-center gap-3 border-b border-[#EEEAE4] bg-white/90 px-5 py-4">
                <input aria-label="Note title" value={title} maxLength={120} onChange={(event) => setTitle(event.target.value)} onBlur={() => void flushSave()} className="min-w-0 flex-1 border-0 bg-transparent font-serif text-2xl text-[#1A1A1A] outline-none placeholder:text-[#A8A29E]" />
                <span role="status" aria-live="polite" className={`shrink-0 text-xs ${saveState === "error" ? "text-red-600" : "text-[#78716C]"}`}>
                  {saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : "Save failed"}
                </span>
                {saveState === "error" && <button type="button" onClick={() => {
                  retryCountRef.current = 0
                  if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current)
                  retryTimerRef.current = null
                  void flushSave()
                }} className="text-xs font-medium text-[#3F3FF3]">Retry</button>}
              </div>
              <NotesRichEditor
                key={selectedId}
                content={content}
                onChange={(nextContent, nextCount) => {
                  setContent(nextContent)
                  setCharacterCount(nextCount)
                }}
              />
              <div className="relative z-10 flex justify-end border-t border-[#EEEAE4] bg-white/90 px-5 py-2 text-[11px] text-[#78716C]">
                {characterCount.toLocaleString()} / 50,000 characters
              </div>
            </>
          ) : (
            <div className="relative z-10 flex flex-1 items-center justify-center bg-white/70 px-8 text-center">
              <div>
                <p className="font-serif text-3xl text-[#1A1A1A]">A little room to think.</p>
                <p className="mt-2 text-sm text-[#78716C]">Choose a note or create a new one.</p>
              </div>
            </div>
          )}
        </section>
      </div>
      {error && <div role="alert" className="fixed bottom-5 right-5 z-20 flex max-w-sm items-center gap-3 rounded-xl border border-red-200 bg-white px-4 py-3 text-sm text-red-700 shadow-lg">
        <span>{error}</span>
        {retryCreate && <button type="button" onClick={() => void createNote()} className="shrink-0 font-medium text-[#3F3FF3]">Retry</button>}
      </div>}
    </section>
  )
}
