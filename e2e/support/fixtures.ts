import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';

type JourneyFixtures = { journeyRole: string };
type Finding = { type: string; pageUrl: string; detail: string; status?: number };

const findings = new Map<string, Finding[]>();
const watchedPages = new WeakSet<Page>();
const screenshotCounts = new Map<string, number>();

function addFinding(role: string, finding: Finding): void {
  const roleFindings = findings.get(role) ?? [];
  roleFindings.push(finding);
  findings.set(role, roleFindings);
}

export function watchPage(page: Page, role: string): void {
  if (watchedPages.has(page)) return;
  watchedPages.add(page);
  page.on('console', (message) => {
    if (message.type() === 'error') addFinding(role, { type: 'Console error', pageUrl: page.url(), detail: message.text() });
  });
  page.on('pageerror', (error) => addFinding(role, { type: 'Page error', pageUrl: page.url(), detail: error.message }));
  page.on('response', (response) => {
    if (response.status() >= 400) {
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
  const testSlug = test.info().title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'test';
  const countKey = `${role}:${testSlug}`;
  const number = (screenshotCounts.get(countKey) ?? 0) + 1;
  screenshotCounts.set(countKey, number);
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'state';
  const directory = path.join(process.cwd(), 'e2e-artifacts', role, testSlug);
  const file = path.join(directory, `${String(number).padStart(2, '0')}-${slug}.png`);
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: file, fullPage: true });
  console.log(`Screenshot: ${file}`);
  return file;
}

export async function writeFindings(role: string): Promise<string> {
  const directory = path.join(process.cwd(), 'e2e-artifacts', role);
  const file = path.join(directory, 'findings.md');
  await mkdir(directory, { recursive: true });
  const entries = findings.get(role) ?? [];
  const body = entries.length
    ? entries.map((finding) => `- **${finding.type}${finding.status ? ` (${finding.status})` : ''}** at ${finding.pageUrl}: ${finding.detail}`).join('\n')
    : '- No console errors, page errors, or HTTP responses with status 400 or above were recorded.';
  await writeFile(file, `# ${role} journey findings\n\n${body}\n`, 'utf8');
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
    const serverErrors = (findings.get(journeyRole) ?? []).filter((finding) => (finding.status ?? 0) >= 500);
    expect(serverErrors, `Unexpected 5xx response(s) recorded for ${journeyRole}`).toEqual([]);
  },
});

test.afterEach(async ({ journeyRole }) => {
  await writeFindings(journeyRole);
});

export { expect };
