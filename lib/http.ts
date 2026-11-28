import { NextResponse } from 'next/server';

export async function readJson(request: Request, maxBytes?: number): Promise<any> {
  try {
    if (maxBytes === undefined) return await request.json();
    const result = await readBoundedBody(request, maxBytes);
    if (result instanceof Response) return result;
    return JSON.parse(new TextDecoder().decode(result));
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON payload.' }, { status: 400 });
  }
}

/** Read a request body without trusting Content-Length; useful for bounded multipart parsing too. */
export async function readBoundedBody(request: Request, maxBytes: number): Promise<Uint8Array | Response> {
  const contentLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return NextResponse.json({ success: false, error: 'Request body is too large.' }, { status: 413 });
  }
  if (!request.body) return new Uint8Array();

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return NextResponse.json({ success: false, error: 'Request body is too large.' }, { status: 413 });
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
