import { NextResponse } from "next/server";
import { readJson } from "@/lib/http";
import { z } from "zod";

import { connectToDatabase } from "@/lib/mongodb";
import User from "@/models/user";
import { allowRecoveryAttempt } from "@/lib/recoveryRateLimit";
import { recoveryCodeMatches } from "@/lib/emailSecurity";

export const runtime = "nodejs";

const verifySchema = z.object({
  email: z.string().email("A valid college email is required"),
  code: z.string().regex(/^\d{6}$/, "Recovery code must be 6 digits"),
});

export async function POST(request: Request) {
  try {
    const payload = await readJson(request); if (payload instanceof Response) return payload;
    const parseResult = verifySchema.safeParse(payload);

    if (!parseResult.success) {
      const issue = parseResult.error.issues[0];
      return NextResponse.json(
        { success: false, error: issue?.message ?? "Invalid request" },
        { status: 400 },
      );
    }

    const { email, code } = parseResult.data;
    const normalizedEmail = email.toLowerCase();

    await connectToDatabase();

    if (!(await allowRecoveryAttempt(normalizedEmail, request, 'verify'))) {
      return NextResponse.json({ success: false, error: "Invalid or expired recovery code." }, { status: 400 });
    }

    const user = await User.findOne({
      email: normalizedEmail,
      credentialRecoveryExpires: { $gt: new Date() },
    });

    if (user?.role === 'student' && !user.$isDefault('emailVerified') && !user.emailVerified) {
      return NextResponse.json(
        { success: false, error: "Invalid or expired recovery code." },
        { status: 400 },
      );
    }

    if (!user || !user.credentialRecoveryCode || !recoveryCodeMatches(code, user.credentialRecoveryCode)) {
      return NextResponse.json(
        { success: false, error: "Invalid or expired recovery code." },
        { status: 400 },
      );
    }

    const responsePayload = {
      success: true,
      message: "Recovery successful.",
      credentials: {
        profileId: user.profileId,
        collegeId: user.collegeId,
        username: user.username,
      },
    };

    user.credentialRecoveryCode = null;
    user.credentialRecoveryExpires = null;
    await user.save();

    return NextResponse.json(responsePayload);
  } catch (error) {
    console.error("Error verifying credential recovery code:", error);
    return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 });
  }
}
