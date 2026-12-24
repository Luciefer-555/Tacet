"use client"

/** The problem pane of a coding challenge: the student's page and the poster's preview draw the same one. */

export function MarkdownDescription({ text }: { text: string }) {
  const inline = (value: string) => value.split(/(`[^`]+`)/g).map((part, index) => part.startsWith("`") && part.endsWith("`")
    ? <code key={index} className="rounded bg-zinc-800 px-1 py-0.5 font-mono text-indigo-200">{part.slice(1, -1)}</code>
    : part)
  return <div className="space-y-3 text-sm leading-6 text-zinc-300">{text.split(/\n{2,}/).map((block, index) => {
    const heading = block.match(/^(#{1,4})\s+(.+)$/)
    if (heading) return <h2 key={index} className="text-base font-semibold text-white">{inline(heading[2])}</h2>
    const lines = block.split("\n")
    if (lines.every((line) => /^\s*[-*]\s+/.test(line))) return <ul key={index} className="list-disc space-y-1 pl-5">{lines.map((line, i) => <li key={i}>{inline(line.replace(/^\s*[-*]\s+/, ""))}</li>)}</ul>
    return <p key={index}>{inline(block)}</p>
  })}</div>
}

export function ChallengeStatement({ title, description, testCases }: {
  title: string
  description: string
  testCases: Array<{ input: string; expectedOutput?: string }>
}) {
  return <><h1 className="mb-3 text-2xl font-bold">{title}</h1><div className="mb-5"><MarkdownDescription text={description} /></div><h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">Examples</h2>{testCases.map((test, i) => <pre key={i} className="mb-3 overflow-auto rounded-lg border border-zinc-800 bg-zinc-900 p-3 text-xs text-zinc-300">{`TC ${String(i + 1).padStart(2, "0")}\nInput:\n${test.input}${test.expectedOutput ? `\nOutput:\n${test.expectedOutput}` : ""}`}</pre>)}</>
}

/** What the editor holds when a challenge has no starting code of its own. */
export const FALLBACK_STARTER: Record<string, string> = {
  python: "import sys\n\n# Write your solution here\n",
  java: "public class Main {\n    public static void main(String[] args) {\n        // Write your solution here\n    }\n}\n",
  c: "#include <stdio.h>\n\nint main(void) {\n    // Write your solution here\n    return 0;\n}\n",
  cpp: "#include <iostream>\nusing namespace std;\n\nint main() {\n    // Write your solution here\n    return 0;\n}\n",
  rust: "use std::io::{self, Read};\n\nfn main() {\n    let mut input = String::new();\n    io::stdin().read_to_string(&mut input).unwrap();\n    // Write your solution here\n}\n",
}
