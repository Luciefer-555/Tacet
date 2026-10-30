export const EMAIL_VERIFICATION_REQUIRED_CODE = "EMAIL_VERIFICATION_REQUIRED"

export function studentEmailVerificationGate(role?: string, emailVerified?: boolean, legacyRecord = false) {
  if (role === "student" && !emailVerified && !legacyRecord) {
    return {
      allowed: false as const,
      status: 403 as const,
      body: {
        success: false,
        error: "Please verify your email from the TACET dashboard banner before requesting account recovery.",
        code: EMAIL_VERIFICATION_REQUIRED_CODE,
      },
    }
  }
  return { allowed: true as const }
}
