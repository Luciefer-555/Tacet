"use client"

import { useAuth } from "./providers"
import Navbar from "@/components/navbar"
import EmailVerificationBanner from "@/components/email-verification-banner"
import HomePage from "@/components/home-page"
import ProblemStatements from "@/components/pages/problem-statements"
import Profile from "@/components/pages/profile"
import AboutTacet from "@/components/pages/about-tacet"
import WrappedDashboard from "@/components/pages/wrapped-dashboard"
import CompanyStatus from "@/components/company-status"
import { HeroSplash } from "@/components/hero-splash"
import { useState } from "react"

export default function Page() {
  const { isLoggedIn, user, pilotMode } = useAuth()
  // Companies, and mentors in PILOT_MODE, only create, share, and rank: their home is their challenges.
  const challengesHome = user?.role === "hiring_manager" || (pilotMode && user?.role === "mentor")
  const [currentPage, setCurrentPage] = useState("dashboard")
  const [heroDone, setHeroDone] = useState(false)

  if (isLoggedIn && user?.role === "mentor" && user.mentorApprovalStatus !== "approved") {
    const rejected = user.mentorApprovalStatus === "rejected"
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#FAF7F2] px-6 text-center text-[#1A1A1A]">
        <div className="max-w-md space-y-3">
          <h1 className="font-serif text-4xl">{rejected ? "Mentor application rejected" : "Awaiting approval"}</h1>
          <p className="text-sm leading-6 text-[#78716C]">
            {rejected
              ? "Your mentor application was rejected. Contact an administrator if you think this is a mistake."
              : "Your mentor account is awaiting approval. You can use mentor features after an administrator approves it."}
          </p>
        </div>
      </main>
    )
  }

  if (isLoggedIn && user?.role === "hiring_manager" && (user.emailVerified !== true || user.companyApprovalStatus !== "approved")) {
    return <CompanyStatus />
  }

  if (!heroDone) {
    return <HeroSplash onComplete={() => setHeroDone(true)} />
  }

  const renderPage = () => {
    if (!isLoggedIn) {
      return <HomePage />
    }

    switch (currentPage) {
      case "dashboard":
      case "wrapped":
        return challengesHome ? <ProblemStatements /> : <WrappedDashboard />
      case "problem-statements":
        return <ProblemStatements />
      case "profile":
        return <Profile />
      case "about":
        return <AboutTacet />
      default:
        return challengesHome ? <ProblemStatements /> : <WrappedDashboard />
    }
  }

  return (
    <div className={`min-h-screen ${isLoggedIn ? "bg-[#FAF7F2] text-[#1A1A1A]" : "bg-background"}`}>
      {isLoggedIn && <Navbar currentPage={currentPage} onNavigate={setCurrentPage} />}
      <main className={isLoggedIn ? "pt-16 min-h-screen bg-[#FAF7F2] text-[#1A1A1A]" : ""}>
        {isLoggedIn && <EmailVerificationBanner />}
        {renderPage()}
      </main>
    </div>
  )
}

