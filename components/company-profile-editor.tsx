"use client"

import { useState } from "react"

import CompanyLogo from "@/components/company-logo"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { COMPANY_DESCRIPTION_MAX, COMPANY_IMAGE_MAX_BYTES, COMPANY_NAME_MAX } from "@/lib/companyImages"
import type { CompanyProfile } from "@/lib/companyProfileStore"

const FIELD = "bg-[#FAF7F2] border-[#E8E2D9] text-[#1A1A1A] placeholder:text-[#78716C]"

/** The company edits its own profile. Every rule here is checked again on the server. */
export default function CompanyProfileEditor({ company, onSaved }: { company: CompanyProfile | null; onSaved: (company: CompanyProfile) => void }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    for (const kind of ["logo", "banner"]) {
      const file = form.get(kind)
      if (!(file instanceof File) || file.size === 0) form.delete(kind)
      else if (file.size > COMPANY_IMAGE_MAX_BYTES) {
        setError(`The ${kind} is larger than 1 MB.`)
        return
      }
    }
    setSaving(true)
    try {
      const response = await fetch("/api/company/onboard", { method: "POST", body: form })
      const json = await response.json().catch(() => ({}))
      if (!response.ok || !json.success) throw new Error(json.error ?? "The profile could not be saved.")
      onSaved(json.company)
    } catch (err) {
      setError(err instanceof Error ? err.message : "The profile could not be saved.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save} aria-label="Company profile" className="space-y-5 rounded-2xl border border-[#E8E2D9] bg-white p-6 shadow-sm">
      <div>
        <h2 className="font-serif text-2xl text-[#1A1A1A]">Company profile</h2>
        <p className="mt-1 text-sm text-[#78716C]">Students see your company name and logo on your challenges.</p>
      </div>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="space-y-2">
        <Label htmlFor="company-name">Company name</Label>
        <Input id="company-name" name="name" required maxLength={COMPANY_NAME_MAX} defaultValue={company?.pendingName ?? company?.name ?? ""} className={FIELD} />
        {company && (
          <p className="text-xs text-[#78716C]">
            {company.pendingName
              ? `“${company.pendingName}” is waiting for approval. Students still see “${company.name}”.`
              : "Students see a new name after an admin approves it."}
          </p>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor="company-description">What we do</Label>
        <Textarea id="company-description" name="description" rows={3} maxLength={COMPANY_DESCRIPTION_MAX} defaultValue={company?.description ?? ""} className={FIELD} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="company-website">Website (optional)</Label>
        <Input id="company-website" name="website" maxLength={200} defaultValue={company?.website ?? ""} placeholder="https://example.com" className={FIELD} />
      </div>

      {(["logo", "banner"] as const).map((kind) => {
        const current = kind === "logo" ? company?.logoUrl : company?.bannerUrl
        return (
          <div key={kind} className="space-y-2">
            <Label htmlFor={`company-${kind}`}>{kind === "logo" ? "Logo" : "Banner (optional)"}</Label>
            <div className="flex items-center gap-4">
              {kind === "logo" && <CompanyLogo url={current} size={48} className="text-[#1A1A1A]" />}
              <Input id={`company-${kind}`} name={kind} type="file" accept="image/png,image/jpeg" className={`${FIELD} text-xs file:text-[#1A1A1A]`} />
            </div>
            <p className="text-xs text-[#78716C]">
              PNG or JPEG, up to 1 MB.{" "}
              {kind === "logo" ? "Without one, the TACET logo is shown." : "Without one, a plain band is shown."}
            </p>
            {current && (
              <label className="flex items-center gap-2 text-xs text-[#1A1A1A]">
                <input type="checkbox" name={kind === "logo" ? "removeLogo" : "removeBanner"} value="true" />
                Remove the current {kind}
              </label>
            )}
          </div>
        )
      })}

      <Button type="submit" disabled={saving} className="rounded-full bg-black px-6 text-white hover:bg-zinc-800">
        {saving ? "Saving…" : "Save profile"}
      </Button>
    </form>
  )
}
