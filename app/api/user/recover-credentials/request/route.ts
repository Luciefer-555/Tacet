import { NextResponse } from "next/server";
import { readJson } from "@/lib/http";
import { z } from "zod";
import { randomInt } from "crypto";

import { connectToDatabase } from "@/lib/mongodb";
import User from "@/models/user";
import { sendCredentialRecoveryEmail } from "@/lib/email";
import { allowRecoveryAttempt } from "@/lib/recoveryRateLimit";
import { hashRecoveryCode } from "@/lib/emailSecurity";

export const runtime = "nodejs";

const requestSchema = z.object({
  email: z.string().email("A valid college email is required"),
});

export async function POST(request: Request) {
  try {
    const payload = await readJson(request); if (payload instanceof Response) return payload;
    const parseResult = requestSchema.safeParse(payload);

    if (!parseResult.success) {
      const issue = parseResult.error.issues[0];
      return NextResponse.json(
        { success: false, error: issue?.message ?? "Invalid request" },
        { status: 400 },
      );
    }

    const { email } = parseResult.data;
    const normalizedEmail = email.toLowerCase();

    await connectToDatabase();

    if (!(await allowRecoveryAttempt(normalizedEmail, request, 'request'))) {
      return NextResponse.json({ success: true, message: "If that email is registered, an access code has been generated." });
    }

    const user = await User.findOne({ email: normalizedEmail });

    if (!user) {
      return NextResponse.json({
        success: true,
        message: "If that email is registered, an access code has been generated.",
      });
    }

    try {
      const recoveryCode = randomInt(100000, 999999).toString();
      user.credentialRecoveryCode = hashRecoveryCode(recoveryCode);
      user.credentialRecoveryExpires = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes
      await user.save();
      await sendCredentialRecoveryEmail(user.email, recoveryCode);
    } catch {
      console.error("Credential recovery email delivery failed.");
    }

    return NextResponse.json({
      success: true,
      message: "If that email is registered, an access code has been generated.",
    });
  } catch (error) {
    console.error("Credential recovery request could not be processed.");
    return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 });
  }
}
