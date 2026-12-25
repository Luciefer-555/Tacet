import { NextResponse } from 'next/server';
import { z } from 'zod';

import { AuthError, requireAuth } from '@/lib/auth';
import { COMPANY_NAME_MAX } from '@/lib/companyImages';
import { decideCompanyName } from '@/lib/companyProfileStore';
import { readJson } from '@/lib/http';
import { connectToDatabase } from '@/lib/mongodb';

export const runtime = 'nodejs';

/** `name` is the new name the admin was shown, so a later change is never approved by mistake. */
const decisionSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  name: z.string().min(1).max(COMPANY_NAME_MAX),
}).strict();

/** Approve or refuse the new name of a company, admin only. GET /api/admin/companies lists them. */
export async function PATCH(request: Request, { params }: { params: Promise<{ companyId: string }> }) {
  let admin;
  try {
    admin = await requireAuth(['admin']);
  } catch (error) {
    if (error instanceof AuthError) return error;
    throw error;
  }

  const body = await readJson(request, 2 * 1024);
  if (body instanceof Response) return body;
  const parsed = decisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message ?? 'Invalid decision.' }, { status: 400 });
  }

  const { companyId } = await params;
  await connectToDatabase();
  const decided = await decideCompanyName({ companyId, ...parsed.data, adminId: admin.userId });
  if (!decided) {
    return NextResponse.json({ success: false, error: 'This name is no longer waiting for a decision. Reload the page.' }, { status: 409 });
  }
  return NextResponse.json({ success: true });
}
