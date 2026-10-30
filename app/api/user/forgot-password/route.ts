import { NextResponse } from "next/server";
import { readJson } from "@/lib/http";
import { z } from "zod";
import { randomBytes } from "crypto";

import { connectToDatabase } from "@/lib/mongodb";
import User from "@/models/user";
import { deliverEmailOrRespond, getAppBaseUrl, sendPasswordResetEmail } from "@/lib/email";
import { allowRecoveryAttempt } from "@/lib/recoveryRateLimit";
import { hashResetToken } from "@/lib/emailSecurity";
import { getSession } from "@/lib/auth";
import { studentEmailVerificationGate } from "@/lib/emailVerificationGate";

export const runtime = "nodejs";

const requestSchema = z.object({
  email: z.string().email("A valid college email is required"),
  profileId: z.string().trim().optional(),
});
const genericResponse = { success: true, message: "If an account exists, password reset instructions have been generated." };

export async function POST(request: Request) {
  try {
    const payload = await readJson(request); if (payload instanceof Response) return payload;

    const session = await getSession();
    const gate = studentEmailVerificationGate(session?.role, session?.emailVerified, session?.emailVerificationLegacy);
    if (!gate.allowed) return NextResponse.json(gate.body, { status: gate.status });

    const parseResult = requestSchema.safeParse(payload);

    if (!parseResult.success) {
      const issue = parseResult.error.issues[0];
      return NextResponse.json(
        { success: false, error: issue?.message ?? "Invalid request" },
        { status: 400 },
      );
    }

    const { email, profileId } = parseResult.data;
    const normalizedEmail = email.toLowerCase();

    await connectToDatabase();

    if (!(await allowRecoveryAttempt(normalizedEmail, request, 'request'))) {
      return NextResponse.json(genericResponse);
    }

    const user = await User.findOne(
      profileId
        ? { email: normalizedEmail, profileId }
        : { email: normalizedEmail },
    );

    if (!user) {
      // Do not reveal which emails exist
      return NextResponse.json(genericResponse);
    }

    if (user.role === 'student' && !user.$isDefault('emailVerified') && !user.emailVerified) return NextResponse.json(genericResponse);

    let resetBaseUrl: string;
    try {
      resetBaseUrl = getAppBaseUrl();
    } catch {
      console.error("Password reset email delivery failed.");
      return NextResponse.json(genericResponse);
    }
    const resetToken = randomBytes(32).toString("hex");
    const resetLink = `${resetBaseUrl}/reset-password?token=${resetToken}`;
    user.passwordResetToken = hashResetToken(resetToken);
    user.passwordResetExpires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
    await user.save();

    const response = await deliverEmailOrRespond(
      () => sendPasswordResetEmail(user.email, resetLink),
      genericResponse,
      "Password reset email delivery failed."
    );
    return NextResponse.json(response);
  } catch (error) {
    console.error("Password reset request could not be processed.");
    return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 });
  }
}
