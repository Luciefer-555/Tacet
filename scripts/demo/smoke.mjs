/**
 * npm run demo:smoke - a browser looks at the running demo's seed the way each
 * person would. It only reads: no code is run and no model is called.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

import { DEMO_ACCOUNTS } from './seed.mjs';

const demo = JSON.parse(readFileSync(path.resolve('.tacet-demo', 'demo.json'), 'utf8'));
const link = (start) => {
  const found = demo.links.find(({ title }) => title.startsWith(start));
  assert.ok(found, `no challenge link for "${start}"`);
  return `${demo.baseUrl}${found.url}`;
};

const browser = await chromium.launch();

async function as(key) {
  const account = DEMO_ACCOUNTS.find((entry) => entry.key === key);
  const context = await browser.newContext({ viewport: { width: 1600, height: 1200 } });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  await page.goto(`${demo.baseUrl}/login`);
  await page.locator('#profileId').fill(account.profileId);
  await page.locator('#password').fill(account.password);
  const login = page.waitForResponse((response) => response.url().endsWith('/api/user/login'));
  await page.getByRole('button', { name: 'Log In', exact: true }).click();
  assert.equal((await login).status(), 200, `${key} could not log in`);
  return page;
}

const visible = (locator) => locator.first().waitFor({ state: 'visible' });

async function check(name, run) {
  await run();
  console.log(`ok - ${name}`);
}

try {
  await check('the company sees eight challenges and ranked, released, unnamed candidates', async () => {
    const page = await as('company');
    await page.goto(`${demo.baseUrl}/problem-statements`);
    await visible(page.getByText('Showing 8 challenge(s)'));
    await visible(page.getByText('APPROVED', { exact: false }));
    await page.getByText('Which ranks survived every run?').last()
      .locator('xpath=ancestor::*[.//button[contains(., "Inspect Submissions")]][1]')
      .getByRole('button', { name: /Inspect/ }).click();
    await visible(page.getByText(/Results released to students/));
    await visible(page.getByText('Candidate #1', { exact: true }));
    await visible(page.getByRole('button', { name: 'Shortlist', exact: true }));
    assert.equal(await page.getByText(/Asha|Bala/).count(), 0, 'a candidate is named before being shortlisted');
    await page.context().close();
  });

  await check('a student who has submitted is offered the explanation and quiz', async () => {
    const page = await as('asha');
    await page.goto(link('Which ranks'));
    await page.getByRole('button', { name: 'My Submissions', exact: true }).click();
    await visible(page.getByText('Explain your code', { exact: true }));
    await page.context().close();
  });

  await check('a new student can open every challenge link', async () => {
    const page = await as('chitra');
    for (const { title, url } of demo.links) {
      await page.goto(`${demo.baseUrl}${url}`);
      await visible(page.getByText(title, { exact: true }));
    }
    await page.goto(link('Fix the bug'));
    await visible(page.getByText('wait = wait * 2'));
    await page.context().close();
  });

  await check('the admin reaches the approvals page', async () => {
    const page = await as('admin');
    await page.goto(`${demo.baseUrl}/admin`);
    await visible(page.getByText(/approv/i));
    await page.context().close();
  });
} finally {
  await browser.close();
}
