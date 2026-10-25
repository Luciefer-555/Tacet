import { NextResponse } from 'next/server';

export async function readJson(request: Request): Promise<any> {
  try {
    return await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON payload.' }, { status: 400 });
  }
}
