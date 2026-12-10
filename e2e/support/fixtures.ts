import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test as base, type BrowserContext, type Page, type Response } from '@playwright/test';

type JourneyFixtures = { journeyRole: string };
type Finding = { type: string; pageUrl: string; detail: string; status?: number };

const findings = new Map<string, Finding[]>();
const watchedPages = new WeakSet<Page>();
const screenshotCounts = new Map<string, number>();
const responseAttachments = new WeakMap<Page, Promise<void>[]>();

function addFinding(role: string, finding: Finding): void {
  const roleFindings = findings.get(role) ?? [];
  roleFindings.push(finding);
  findings.set(role, roleFindings);
}

async function responseBodyForAttachment(response: Response): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      response.text(),
      new Promise<string>((resolve) => {
        timer = setTimeout(() => resolve('<response body capture timed out>'), 1_000);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function watchPage(page: Page, role: string): void {
  if (watchedPages.has(page)) return;
  watchedPages.add(page);
  const attachments = responseAttachments.get(page) ?? [];
  responseAttachments.set(page, attachments);
  page.on('console', (message) => {
    if (message.type() === 'error') addFinding(role, { type: 'Console error', pageUrl: page.url(), detail: message.text() });
  });
  page.on('pageerror', (error) => addFinding(role, { type: 'Page error', pageUrl: page.url(), detail: error.message }));
  page.on('response', (response) => {
    if (response.status() >= 400) {
      const pathname = new URL(response.url()).pathname;
      const isKnownNoise = (response.status() === 404 && pathname === '/_vercel/insights/script.js')
        || (response.status() === 401 && pathname === '/api/user/profile');
      if (isKnownNoise) {
        addFinding(role, {
          type: 'HTTP response',
          pageUrl: page.url(),
          detail: `${response.url()} — ${response.statusText() || `HTTP ${response.status()}`}`,
          status: response.status(),
        });
        return;
      }

      const artifact = (async () => {
        const body = await responseBodyForAttachment(response).catch(() => '<response body unavailable>');
        console.error(`[e2e response] ${response.request().method()} ${response.url()} -> HTTP ${response.status()}: ${body}`);
        const name = response.url().replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(-90) || 'request';
        await test.info().attach(`http-${response.status()}-${name}.txt`, {
          body: Buffer.from(body),
          contentType: response.headers()['content-type'] ?? 'text/plain',
        });
      })().catch((error: unknown) => {
        console.error(`[e2e response] Could not attach HTTP ${response.status()} body: ${error instanceof Error ? error.message : String(error)}`);
      });
      attachments.push(artifact);
      addFinding(role, {
        type: 'HTTP response',
        pageUrl: page.url(),
        detail: `${response.url()} — ${response.statusText() || `HTTP ${response.status()}`}`,
        status: response.status(),
      });
    }
  });
}

export async function shot(page: Page, role: string, name: string): Promise<string> {
  if (process.env.E2E_SCREENSHOTS === '0') return '';
  const testSlug = test.info().title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'test';
  const countKey = `${role}:${testSlug}`;
  const number = (screenshotCounts.get(countKey) ?? 0) + 1;
  screenshotCounts.set(countKey, number);
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'state';
  const directory = path.join(process.cwd(), 'e2e-artifacts', role, testSlug);
  const file = path.join(directory, `${String(number).padStart(2, '0')}-${slug}.png`);
  await mkdir(directory, { recursive: true });
  try {
    await page.screenshot({ path: file, fullPage: true });
  } catch (error) {
    // A screenshot is a diagnostic, never an assertion. Headless Chromium on a
    // CI runner occasionally answers a full-page capture with "Protocol error
    // (Page.captureScreenshot): Unable to capture screenshot", most often just
    // after a viewport change. Failing the demo path because a picture of a
    // passing page could not be taken would report a problem that does not
    // exist — and, worse, train us to ignore this job. The miss is logged so
    // it stays visible.
    const reason = error instanceof Error ? error.message.split('\n')[0] : String(error);
    console.log(`Screenshot skipped (${file}): ${reason}`);
    return '';
  }
  console.log(`Screenshot: ${file}`);
  return file;
}

export async function writeFindings(role: string): Promise<string> {
  const directory = path.join(process.cwd(), 'e2e-artifacts', role);
  const file = path.join(directory, 'findings.md');
  await mkdir(directory, { recursive: true });
  const entries = findings.get(role) ?? [];
  const isKnownNoise = (finding: Finding) => {
    const pathname = new URL(finding.pageUrl).pathname;
    return (finding.status === 404 && pathname === '/_vercel/insights/script.js')
      || (finding.status === 401 && pathname === '/api/user/profile');
  };
  const knownNoise = [
    '- `/_vercel/insights/script.js 404`',
    '- logged-out `/api/user/profile 401`',
  ];
  const otherFindings = entries.filter((finding) => !isKnownNoise(finding));
  const findingsBody = otherFindings.length
    ? otherFindings.map((finding) => `- **${finding.type}${finding.status ? ` (${finding.status})` : ''}** at ${finding.pageUrl}: ${finding.detail}`).join('\n')
    : '- No other console errors, page errors, or HTTP responses with status 400 or above were recorded.';
  await writeFile(file, `# ${role} journey findings\n\n## Known noise\n\n${knownNoise.join('\n')}\n\n## Findings\n\n${findingsBody}\n`, 'utf8');
  console.log(`Findings: ${file}`);
  return file;
}

async function watchContext(context: BrowserContext, role: string): Promise<void> {
  const attach = (page: Page) => watchPage(page, role);
  context.on('page', attach);
  context.pages().forEach(attach);
}

export const test = base.extend<JourneyFixtures>({
  journeyRole: ['unspecified', { option: true }],
  context: async ({ context, journeyRole }, use) => {
    await watchContext(context, journeyRole);
    await use(context);
    await Promise.all(context.pages().flatMap((page) => responseAttachments.get(page) ?? []));
    const serverErrors = (findings.get(journeyRole) ?? []).filter((finding) => (finding.status ?? 0) >= 500);
    expect(serverErrors, `Unexpected 5xx response(s) recorded for ${journeyRole}`).toEqual([]);
  },
});

test.afterEach(async ({ journeyRole }) => {
  await writeFindings(journeyRole);
});

export { expect };
