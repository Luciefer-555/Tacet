"use client"

import { useEditor, EditorContent, type Editor } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import Highlight from "@tiptap/extension-highlight"
import CharacterCount from "@tiptap/extension-character-count"
import { Bold, Heading2, Highlighter, Italic, List, ListOrdered, Mic, MicOff, Quote, Redo2, Strikethrough, Undo2 } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"

type Props = {
  content: string
  onChange: (content: string, characterCount: number) => void
}

function encodeWav(buffer: AudioBuffer): Blob {
  const channels = Math.min(1, buffer.numberOfChannels)
  const samples = buffer.getChannelData(0)
  const bytes = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(bytes)
  const write = (offset: number, value: string) => [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)))
  write(0, "RIFF")
  view.setUint32(4, 36 + samples.length * 2, true)
  write(8, "WAVE")
  write(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, buffer.sampleRate, true)
  view.setUint32(28, buffer.sampleRate * channels * 2, true)
  view.setUint16(32, channels * 2, true)
  view.setUint16(34, 16, true)
  write(36, "data")
  view.setUint32(40, samples.length * 2, true)
  for (let index = 0; index < samples.length; index++) {
    const sample = Math.max(-1, Math.min(1, samples[index]))
    view.setInt16(44 + index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
  }
  return new Blob([bytes], { type: "audio/wav" })
}

type Tool = {
  label: string
  icon: typeof Bold
  active?: (editor: Editor) => boolean
  run: (editor: Editor) => void
}

const tools: Tool[] = [
  { label: "Bold", icon: Bold, active: (editor) => editor.isActive("bold"), run: (editor) => editor.chain().focus().toggleBold().run() },
  { label: "Italic", icon: Italic, active: (editor) => editor.isActive("italic"), run: (editor) => editor.chain().focus().toggleItalic().run() },
  { label: "Strikethrough", icon: Strikethrough, active: (editor) => editor.isActive("strike"), run: (editor) => editor.chain().focus().toggleStrike().run() },
  { label: "Heading", icon: Heading2, active: (editor) => editor.isActive("heading", { level: 2 }), run: (editor) => editor.chain().focus().toggleHeading({ level: 2 }).run() },
  { label: "Bullet list", icon: List, active: (editor) => editor.isActive("bulletList"), run: (editor) => editor.chain().focus().toggleBulletList().run() },
  { label: "Numbered list", icon: ListOrdered, active: (editor) => editor.isActive("orderedList"), run: (editor) => editor.chain().focus().toggleOrderedList().run() },
  { label: "Quote", icon: Quote, active: (editor) => editor.isActive("blockquote"), run: (editor) => editor.chain().focus().toggleBlockquote().run() },
  { label: "Highlight", icon: Highlighter, active: (editor) => editor.isActive("highlight"), run: (editor) => editor.chain().focus().toggleHighlight().run() },
]

export function plainTextToNoteHtml(value: string): string {
  if (!value) return ""
  return value.split(/\r?\n/).map((line) => {
    const escaped = line
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;")
    return `<p>${escaped || "<br>"}</p>`
  }).join("")
}

export function NotesRichEditor({ content, onChange }: Props) {
  const [recording, setRecording] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const [dictationError, setDictationError] = useState("")
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const mediaStreamRef = useRef<MediaStream | null>(null)
  const recordTimeoutRef = useRef<number | null>(null)
  const editorRef = useRef<Editor | null>(null)

  const editor = useEditor({
    extensions: [StarterKit, Highlight, CharacterCount.configure({ limit: 50_000 })],
    content,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        "aria-label": "Note content",
        class: "min-h-[240px] px-6 py-5 font-sans text-[15px] leading-7 text-[#292524] outline-none",
        spellcheck: "true",
      },
    },
    onUpdate: ({ editor: current }) => {
      onChange(current.getText().trim() ? current.getHTML() : "", current.getText().length)
    },
  })

  useEffect(() => { editorRef.current = editor }, [editor])

  const startDictation = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setDictationError("Audio recording is not supported in this browser.")
      return
    }
    setDictationError("")
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      mediaStreamRef.current = stream
      const recorder = new MediaRecorder(stream)
      const chunks: BlobPart[] = []
      mediaRecorderRef.current = recorder
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data) }
      recorder.onerror = () => setDictationError("Recording failed. Please try again.")
      recorder.onstop = async () => {
        if (recordTimeoutRef.current !== null) window.clearTimeout(recordTimeoutRef.current)
        recordTimeoutRef.current = null
        mediaStreamRef.current?.getTracks().forEach((track) => track.stop())
        mediaStreamRef.current = null
        if (!chunks.length) { setRecording(false); return }
        setTranscribing(true)
        try {
          const audioBlob = new Blob(chunks, { type: recorder.mimeType })
          const audioContext = new AudioContext()
          try {
            const decoded = await audioContext.decodeAudioData(await audioBlob.arrayBuffer())
            const wav = encodeWav(decoded)
            const form = new FormData()
            form.append("audio", wav, "note-dictation.wav")
            const response = await fetch("/api/notes/transcribe", { method: "POST", credentials: "include", body: form })
            const body = await response.json() as { transcript?: string; error?: string }
            if (!response.ok || !body.transcript?.trim()) throw new Error(body.error || "Could not transcribe this recording.")
            const current = editorRef.current
            if (current) current.chain().focus().insertContent(body.transcript.trim()).run()
          } finally {
            await audioContext.close()
          }
        } catch (cause) {
          setDictationError(cause instanceof Error ? cause.message : "Could not transcribe this recording.")
        } finally {
          setTranscribing(false)
          setRecording(false)
        }
      }
      recorder.start()
      setRecording(true)
      recordTimeoutRef.current = window.setTimeout(() => recorder.state === "recording" && recorder.stop(), 30_000)
    } catch {
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop())
      mediaStreamRef.current = null
      setDictationError("Microphone access was blocked. Allow microphone access and try again.")
      setRecording(false)
    }
  }, [])

  useEffect(() => () => {
    if (recordTimeoutRef.current !== null) window.clearTimeout(recordTimeoutRef.current)
    if (mediaRecorderRef.current?.state === "recording") mediaRecorderRef.current.stop()
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop())
  }, [])

  useEffect(() => {
    if (!editor || editor.getHTML() === content) return
    editor.commands.setContent(content, { emitUpdate: false })
  }, [content, editor])

  return (
    <div className="relative z-10 flex min-h-0 flex-1 flex-col">
      <div role="toolbar" aria-label="Note formatting" className="flex flex-wrap items-center gap-1 border-b border-[#EEEAE4] bg-[#FAF7F2]/80 px-4 py-2">
        <button type="button" aria-label={recording ? "Stop dictation" : "Start dictation"} title={recording ? "Stop dictation" : "Dictate with Gnani"} disabled={!editor || transcribing} onMouseDown={(event) => event.preventDefault()} onClick={() => {
          if (recording) mediaRecorderRef.current?.stop()
          else void startDictation()
        }} className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2 text-xs ${recording ? "border-red-200 bg-red-50 text-red-700" : "border-[#D8D4FF] bg-white text-[#3F3FF3] hover:bg-[#F6F5FF]"}`}>
          {recording ? <MicOff aria-hidden="true" className="h-4 w-4" /> : <Mic aria-hidden="true" className="h-4 w-4" />}
          <span>{transcribing ? "Transcribing…" : recording ? "Stop" : "Dictate"}</span>
        </button>
        <span className="mx-1 h-5 border-l border-[#E8E2D9]" aria-hidden="true" />
        {tools.map(({ label, icon: Icon, active, run }) => {
          const pressed = Boolean(editor && active?.(editor))
          return (
            <button
              key={label}
              type="button"
              aria-label={`${label} selected text`}
              aria-pressed={pressed}
              title={label}
              disabled={!editor}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => editor && run(editor)}
              className={`inline-flex h-8 min-w-8 items-center justify-center rounded-md border px-2 text-xs transition ${pressed ? "border-[#D8D4FF] bg-[#E9E8FF] text-[#3F3FF3]" : "border-transparent text-[#57534E] hover:border-[#E8E2D9] hover:bg-white"}`}
            >
              <Icon aria-hidden="true" className="h-4 w-4" />
              <span className="sr-only">{label}</span>
            </button>
          )
        })}
        <span className="mx-1 h-5 border-l border-[#E8E2D9]" aria-hidden="true" />
        <button type="button" aria-label="Undo" title="Undo" disabled={!editor?.can().undo()} onMouseDown={(event) => event.preventDefault()} onClick={() => editor?.chain().focus().undo().run()} className="inline-flex h-8 min-w-8 items-center justify-center rounded-md border border-transparent px-2 text-[#57534E] hover:border-[#E8E2D9] hover:bg-white disabled:opacity-35">
          <Undo2 aria-hidden="true" className="h-4 w-4" />
        </button>
        <button type="button" aria-label="Redo" title="Redo" disabled={!editor?.can().redo()} onMouseDown={(event) => event.preventDefault()} onClick={() => editor?.chain().focus().redo().run()} className="inline-flex h-8 min-w-8 items-center justify-center rounded-md border border-transparent px-2 text-[#57534E] hover:border-[#E8E2D9] hover:bg-white disabled:opacity-35">
          <Redo2 aria-hidden="true" className="h-4 w-4" />
        </button>
        <span className="ml-auto text-[11px] text-[#78716C]">Select text, then highlight or format</span>
      </div>
      {dictationError && <p role="alert" className="border-b border-red-100 bg-red-50 px-4 py-2 text-xs text-red-700">{dictationError}</p>}
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        {editor?.isEmpty && <p aria-hidden="true" className="pointer-events-none absolute left-6 top-5 z-10 text-[15px] leading-7 text-[#A8A29E]">Start writing or dictate…</p>}
        <EditorContent editor={editor} className="h-full [&_.tiptap]:min-h-full [&_.tiptap]:whitespace-pre-wrap [&_.tiptap_p]:my-2 [&_.tiptap_h2]:mb-2 [&_.tiptap_h2]:mt-5 [&_.tiptap_h2]:font-serif [&_.tiptap_h2]:text-xl [&_.tiptap_h2]:text-[#1A1A1A] [&_.tiptap_ul]:my-2 [&_.tiptap_ul]:list-disc [&_.tiptap_ul]:pl-6 [&_.tiptap_ol]:my-2 [&_.tiptap_ol]:list-decimal [&_.tiptap_ol]:pl-6 [&_.tiptap_blockquote]:my-3 [&_.tiptap_blockquote]:border-l-2 [&_.tiptap_blockquote]:border-[#3F3FF3] [&_.tiptap_blockquote]:pl-4 [&_.tiptap_blockquote]:text-[#57534E] [&_.tiptap_mark]:rounded-sm [&_.tiptap_mark]:bg-[#FFF0A8] [&_.tiptap_mark]:px-0.5 [&_.tiptap_mark]:text-[#292524]" />
      </div>
    </div>
  )
}
