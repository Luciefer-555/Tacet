"use client"

import { useState } from "react"

import { CODE_CLASS, Field, INPUT_CLASS } from "@/components/posting/field"
import { buildSqlSeed, DATASET_MAX_BYTES, parseCsv, parseMongoJson, type DatasetColumn, type DatasetType } from "@/lib/datasetParser"
import type { PostingDraft } from "@/lib/postingForm"

type Dataset = { fileName: string; table: string; columns: DatasetColumn[]; rows: Record<string, unknown>[] }

const TYPE_LABELS: Record<DatasetType, string> = { int: "Whole number", float: "Decimal", date: "Date", text: "Text" }
const PREVIEW_ROWS = 10

function retypeDocument(row: Record<string, unknown>, name: string, type: DatasetType) {
  if (row[name] === null || row[name] === undefined) return row
  const value = String(row[name])
  const converted = type === "int" ? Number.parseInt(value, 10) : type === "float" ? Number.parseFloat(value) : value
  return Number.isNaN(converted) ? row : { ...row, [name]: converted }
}

/** The data students query, and the query that gives the right answer. */
export function QueryFields({ draft, update }: { draft: PostingDraft; update: (change: Partial<PostingDraft>) => void }) {
  const isSql = draft.kind === "sql"
  const [dataset, setDataset] = useState<Dataset | null>(null)
  const [error, setError] = useState("")

  async function upload(file: File) {
    setError("")
    if (file.size > DATASET_MAX_BYTES) { setError("The file must be 2 MB or smaller."); return }
    try {
      const text = await file.text()
      if (isSql) {
        const parsed = parseCsv(text, file.name)
        setDataset({ fileName: file.name, table: parsed.table, columns: parsed.columns, rows: parsed.rows })
        update({ schemaDefinition: buildSqlSeed(parsed.table, parsed.columns, parsed.rows) })
      } else {
        const parsed = parseMongoJson(text)
        setDataset({ fileName: file.name, table: "", columns: parsed.columns, rows: parsed.docs })
        update({ schemaDefinition: JSON.stringify(parsed.docs, null, 2) })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "We could not read that file.")
    }
  }

  function retype(name: string, type: DatasetType) {
    if (!dataset) return
    const columns = dataset.columns.map((column) => (column.name === name ? { ...column, type } : column))
    const rows = isSql ? dataset.rows : dataset.rows.map((row) => retypeDocument(row, name, type))
    setDataset({ ...dataset, columns, rows })
    update({ schemaDefinition: isSql ? buildSqlSeed(dataset.table, columns, rows as Record<string, string>[]) : JSON.stringify(rows, null, 2) })
  }

  return (
    <div className="space-y-6">
      <Field id="posting-dataset" label={isSql ? "Upload a CSV file (optional)" : "Upload a JSON file (optional)"} help={`${isSql ? "One file becomes one table." : "A JSON list becomes the documents."} Up to 2 MB and 1,000 rows. It fills in the box below.`}>
        <input key={draft.kind} id="posting-dataset" type="file" accept={isSql ? ".csv,text/csv" : ".json,application/json"} onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file) }} className="block text-xs text-[#1A1A1A]" />
      </Field>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      {dataset && (
        <div className="space-y-2 rounded-xl border border-[#E8E2D9] bg-[#FAF7F2] p-3 text-xs text-[#1A1A1A]">
          <p className="font-medium">Check the columns we found in {dataset.fileName}</p>
          <div className="flex flex-wrap gap-3">
            {dataset.columns.map((column) => (
              <label key={column.name} className="flex items-center gap-1.5"><span className="font-mono">{column.name}</span>
                <select value={column.type} onChange={(event) => retype(column.name, event.target.value as DatasetType)} className="rounded border border-[#E8E2D9] bg-white px-1.5 py-1">
                  {(Object.keys(TYPE_LABELS) as DatasetType[]).map((type) => <option key={type} value={type}>{TYPE_LABELS[type]}</option>)}
                </select>
              </label>
            ))}
          </div>
          <div className="overflow-x-auto rounded-lg border border-[#E8E2D9] bg-white">
            <table className="min-w-full text-left text-[11px]" aria-label="First rows of your file">
              <thead><tr>{dataset.columns.map((column) => <th key={column.name} className="px-2 py-1.5 font-medium">{column.name}</th>)}</tr></thead>
              <tbody>{dataset.rows.slice(0, PREVIEW_ROWS).map((row, index) => <tr key={index} className="border-t border-[#E8E2D9]">{dataset.columns.map((column) => <td key={column.name} className="px-2 py-1.5 font-mono">{typeof row[column.name] === "object" ? JSON.stringify(row[column.name]) : String(row[column.name] ?? "")}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </div>
      )}
      <Field id="posting-data" label="The data students query" help={isSql ? "SQL that creates your tables and fills them. Students see the tables and columns." : "A JSON list of documents. Students see the field names."}>
        <textarea id="posting-data" value={draft.schemaDefinition} onChange={(event) => update({ schemaDefinition: event.target.value })} placeholder={isSql ? "CREATE TABLE users (id INT, role TEXT);\nINSERT INTO users VALUES (1, 'engineer');" : '[{"_id": 1, "name": "Alice", "role": "engineer"}]'} className={CODE_CLASS} />
      </Field>
      <Field id="posting-answer-query" label="The query that gives the right answer" help="We run it when you publish, and compare every student's result with it. Students never see it.">
        <textarea id="posting-answer-query" value={draft.referenceQuery} onChange={(event) => update({ referenceQuery: event.target.value })} placeholder={isSql ? "SELECT id FROM users WHERE role = 'engineer'" : '{"role": "engineer"}'} className={`${INPUT_CLASS} min-h-20 font-mono text-xs`} />
      </Field>
    </div>
  )
}

/** Behind the Advanced toggle. */
export function QueryAdvancedFields({ draft, update }: { draft: PostingDraft; update: (change: Partial<PostingDraft>) => void }) {
  return (
    <Field id="posting-row-order" label="Row order" help="Choose the second one only if your description asks for a certain order.">
      <select id="posting-row-order" value={draft.rowOrderMatters ? "ordered" : "any"} onChange={(event) => update({ rowOrderMatters: event.target.value === "ordered" })} className={INPUT_CLASS}>
        <option value="any">Any order is fine</option>
        <option value="ordered">Rows must be in the same order as yours</option>
      </select>
    </Field>
  )
}
