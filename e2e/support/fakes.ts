import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface LocalService {
  url: string;
  close: () => Promise<void>;
}

async function listen(handler: (request: IncomingMessage, response: ServerResponse) => void | Promise<void>): Promise<LocalService> {
  const server: Server = createServer((request, response) => {
    void Promise.resolve(handler(request, response)).catch(() => {
      if (!response.headersSent) json(response, 500, { error: 'Fake service request failed.' });
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}

async function readJson(request: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

/**
 * A local stand-in for NVIDIA NIM, so a debate round can be played in the
 * browser without reaching an outside service. It answers every request with
 * two sentences, which is the shape a ghost's reply has to be, and it refuses a
 * request with no bearer credential so a probe can tell the difference between
 * "the key was not sent" and "the model said nothing".
 */
export function startFakeNim(): Promise<LocalService> {
  return listen(async (request, response) => {
    if (!String(request.headers.authorization ?? '').startsWith('Bearer ')) {
      request.resume();
      json(response, 401, { error: 'Missing credential.' });
      return;
    }
    await readJson(request);
    json(response, 200, {
      choices: [{ message: { content: 'That does not answer the question. Put a number on it.' } }],
    });
  });
}

/**
 * A local stand-in for ElevenLabs, so the call panel can be driven in the
 * browser without a key and without spending anything. It answers with a few
 * bytes that begin with an MP3 frame header, which is all the page does with
 * the response - it hands it to an <audio> element as a blob.
 *
 * It refuses a request without the `xi-api-key` header, so a test can tell the
 * difference between "the key was not sent" and "the provider said nothing".
 */
export function startFakeElevenLabs(): Promise<LocalService> {
  return listen(async (request, response) => {
    if (!request.headers['xi-api-key']) {
      request.resume();
      json(response, 401, { detail: 'Missing credential.' });
      return;
    }
    await readJson(request);
    // ID3 header followed by one silent frame: enough to be audio, small
    // enough to cost nothing.
    const mp3 = Buffer.from('494433030000000000005454414c4c000000010000fffb9064000000000000', 'hex');
    response.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': String(mp3.length) });
    response.end(mp3);
  });
}

/**
 * A local stand-in for Gnani. It answers only the request Gnani documents —
 * multipart/form-data to `/stt/v3` with the audio in `audio_file` — and 404s
 * anything else, as the live API did to the old raw-bytes request. Whatever
 * audio arrives gets a fixed transcript, which is enough to exercise the upload
 * path and the caption that follows it.
 */
export function startFakeGnani(): Promise<LocalService> {
  return listen(async (request, response) => {
    if (!request.headers['x-api-key-id']) {
      request.resume();
      json(response, 401, { error: 'Missing credential.' });
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const contentType = String(request.headers['content-type'] ?? '');
    if (request.method !== 'POST' || request.url !== '/stt/v3' || !contentType.startsWith('multipart/form-data')) {
      json(response, 404, { detail: 'Not Found' });
      return;
    }
    const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': contentType } }).formData();
    if (!(form.get('audio_file') instanceof Blob)) {
      json(response, 400, { success: false, error: { type: 'INVALID_REQUEST', message: 'audio_file is required.' } });
      return;
    }
    json(response, 200, { success: true, transcript: 'the failure mode is a cold cache stampede' });
  });
}

export function startFakeRankingService(secret: string): Promise<LocalService> {
  // Background ranking jobs finish immediately; the app sees them on its next poll.
  const rankJobs = new Map<string, unknown[]>();
  return listen(async (request, response) => {
    if (request.headers['x-ranking-service-secret'] !== secret) {
      json(response, 401, { error: 'Invalid ranking service secret.' });
      return;
    }

    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'GET' && url.pathname.startsWith('/rank-jobs/')) {
      const jobId = decodeURIComponent(url.pathname.slice('/rank-jobs/'.length));
      const results = rankJobs.get(jobId);
      if (!results) json(response, 404, { detail: 'Unknown ranking job.' });
      else json(response, 200, { jobId, status: 'done', results });
      return;
    }
    if (request.method !== 'POST') {
      json(response, 405, { error: 'Method not allowed.' });
      return;
    }

    if (url.pathname === '/extract-document') {
      request.resume();
      json(response, 200, { extractedText: 'E2E extracted document text with realistic project details.', confidence: 1 });
      return;
    }

    const body = await readJson(request);
    if (url.pathname === '/generate-variants') {
      const count = Math.max(1, Math.min(Number(body.variantCount) || 1, 5));
      const variants = Array.from({ length: count }, (_, index) => ({
        variantId: `e2e-variant-${index + 1}`,
        title: `E2E ${body.rawData?.slice(0, 48) || 'Generated'} challenge ${index + 1}`,
        description: 'Use the supplied requirements to implement a clear, testable solution.',
      }));
      const coding = body.problemFormat === 'coding';
      json(response, 200, {
        coreChallenge: 'Implement the requested solution and explain its behavior.',
        requiredSkills: [{ name: 'Problem solving', weight: 1 }],
        rubric: 'Correctness, clarity, and completeness.',
        datasetSummary: 'A deterministic fixture generated for the end-to-end journey.',
        variants,
        problemFormat: body.problemFormat ?? 'open_ended',
        language: body.language ?? 'python',
        ...(coding ? {
          testCases: [{ input: '1 2', expectedOutput: '3', hidden: false }],
          referenceSolution: 'Read two integers and print their sum.',
        } : {}),
      });
      return;
    }

    if (url.pathname === '/rank-jobs') {
      const jobId = `e2e-job-${rankJobs.size + 1}`;
      rankJobs.set(jobId, (body.submissions ?? []).map((submission: { id: string }, index: number) => ({
        submissionId: submission.id,
        finalScore: 90 - index,
        rationale: 'Strong alignment with the stated criteria and a complete response.',
        flags: [],
      })));
      json(response, 202, { jobId, status: 'running' });
      return;
    }

    if (url.pathname === '/rank') {
      json(response, 200, {
        results: (body.submissions ?? []).map((submission: { id: string }, index: number) => ({
          submissionId: submission.id,
          finalScore: 90 - index,
          rationale: 'Strong alignment with the stated criteria and a complete response.',
          flags: [],
        })),
      });
      return;
    }

    if (url.pathname === '/grade-sql') {
      json(response, 200, { success: true, results: [], passed: true, error: null });
      return;
    }

    json(response, 404, { error: 'Unknown fake ranking-service route.' });
  });
}

/**
 * Stand-in for the code runner, answering the runTests contract the app's E2B
 * runner implements (lib/runner). Every program prints 3 and exits cleanly.
 */
export function startFakeCodeRunner(): Promise<LocalService> {
  return listen(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method !== 'POST' || url.pathname !== '/runner') {
      json(response, 404, { error: 'Unknown fake code-runner route.' });
      return;
    }
    const body = await readJson(request) as { programs?: unknown[] };
    const programs = Array.isArray(body?.programs) ? body.programs : [];
    json(response, 200, {
      results: programs.map(() => ({
        stdout: '3\n', stderr: '', exitCode: 0, runtimeMs: 10, timedOut: false, outputLimited: false, compileError: false,
      })),
    });
  });
}
