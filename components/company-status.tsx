"use client"

import { useAuth } from "@/app/providers"
import ResendVerification from "@/components/resend-verification"

/** What a company sees instead of its dashboard until its email is verified and an admin has approved it. */
export default function CompanyStatus() {
  const { user, logout } = useAuth()
  const rejected = user?.companyApprovalStatus === "rejected"
  const unverified = !rejected && user?.emailVerified !== true

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#FAF7F2] px-6 text-center text-[#1A1A1A]">
      <div className="max-w-md space-y-5">
        <h1 className="font-serif text-4xl">
          {rejected ? "Company not approved" : unverified ? "Verify your work email" : "Awaiting approval"}
        </h1>
        <p className="text-sm leading-6 text-[#78716C]">
          {rejected
            ? "TACET did not approve this company account. The reason was sent to your email. Contact an administrator if you think this is a mistake."
            : unverified
              ? "Open the link we sent to your work email. It works once and expires in 24 hours."
              : "Your email is verified. A person at TACET now reviews your company by hand; this is not automatic. You can post challenges once they approve it, and we will email you when they decide."}
        </p>
        {unverified && <ResendVerification />}
        {unverified && <p className="text-xs leading-5 text-[#78716C]">After that, a person at TACET reviews your company by hand before you can post.</p>}
        <button type="button" onClick={logout} className="text-sm underline">Log out</button>
      </div>
    </main>
  )
}
