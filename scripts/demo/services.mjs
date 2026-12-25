/**
 * The two small servers the local demo puts between the app and the outside
 * world. Both listen on 127.0.0.1 only and neither is part of the app.
 *
 *   - The email stand-in answers the Resend API and mails nobody: it prints
 *     each link and Profile ID and keeps the latest messages in a file.
 *   - The spend meter passes E2B and model calls through, counts them and
 *     refuses past a cap. It adds no credential of its own.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';

import { assertDemoShell } from './env.mjs';

const KEPT_MESSAGES = 20;
const MAX_MAIL_BYTES = 256 * 1024;

async function listen(handler, port) {
  const server = http.createServer(handler);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}

function reply(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
}

async function readMail(req) {
  // Decodes across chunks, so a character split between two arrives whole.
  req.setEncoding('utf8');
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > MAX_MAIL_BYTES) throw new Error('too large');
  }
  return JSON.parse(text);
}

export async function startEmailStandIn({ env, file, log = console.log, port = 0 }) {
  assertDemoShell(env);
  mkdirSync(path.dirname(file), { recursive: true });
  const messages = [];
  const waiting = new Map();

  const server = await listen(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/emails') return reply(res, 404, { message: 'not found' });
    let mail;
    try {
      mail = await readMail(req);
    } catch {
      return reply(res, 400, { message: 'unreadable' });
    }
    const to = [mail.to].flat().join(', ').toLowerCase();
    const text = String(mail.text ?? '');
    const links = text.match(/https?:\/\/\S+/g) ?? [];
    const profileId = /Profile ID is (\S+?)\./.exec(text)?.[1];
    const message = { to, subject: String(mail.subject ?? ''), text, link: links[0], profileId, at: new Date().toISOString() };

    messages.unshift(message);
    messages.length = Math.min(messages.length, KEPT_MESSAGES);
    writeFileSync(file, messages.map((m) => `${m.at}\nTo: ${m.to}\nSubject: ${m.subject}\n\n${m.text}\n`).join('\n----------\n\n'));
    log([`[email, not sent] to ${to}: ${message.subject}`, ...links.map((link) => `  Link: ${link}`), ...(profileId ? [`  Profile ID: ${profileId}`] : [])].join('\n'));
    for (const resolve of waiting.get(to) ?? []) resolve(message);
    waiting.delete(to);
    return reply(res, 200, { id: randomUUID() });
  }, port);

  return {
    ...server,
    /** The latest message to this address, waiting for one if none has arrived. */
    waitFor(address, timeoutMs = 30_000) {
      const to = address.toLowerCase();
      const found = messages.find((message) => message.to === to);
      if (found) return Promise.resolve(found);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`No email arrived for ${to}.`)), timeoutMs);
        const done = (message) => { clearTimeout(timer); resolve(message); };
        waiting.set(to, [...(waiting.get(to) ?? []), done]);
      });
    },
  };
}

const SANDBOX_CREATE = /^\/(v\d+\/)?sandboxes\/?(\?.*)?$/;

function forward(req, res, origin, target) {
  const url = new URL(target, origin);
  const headers = { ...req.headers, host: url.host };
  delete headers.connection;
  const upstream = (url.protocol === 'https:' ? https : http).request(url, { method: req.method, headers }, (answer) => {
    res.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(res);
  });
  upstream.on('error', () => {
    if (res.headersSent) res.destroy();
    else reply(res, 502, { message: 'The service could not be reached.' });
  });
  req.pipe(upstream);
}

export async function startMeter({
  sandboxLimit, modelLimit, log = console.log, port = 0,
  e2bOrigin = 'https://api.e2b.app', nimOrigin = 'https://integrate.api.nvidia.com',
}) {
  const used = { sandboxes: 0, modelCalls: 0 };

  function spend(key, limit, label) {
    if (used[key] >= limit) {
      log(`[spend] ${label}: cap of ${limit} reached, refusing`);
      return false;
    }
    used[key] += 1;
    log(`[spend] ${label}: ${used[key]}/${limit}`);
    return true;
  }
  const spendModelCall = () => spend('modelCalls', modelLimit, 'model calls');
  const refused = { code: 429, message: 'The local demo spend cap is reached.' };

  const server = await listen((req, res) => {
    const url = req.url ?? '/';
    if (url === '/model-call' && req.method === 'POST') {
      return spendModelCall() ? reply(res, 200, {}) : reply(res, 429, refused);
    }
    if (url.startsWith('/e2b/')) {
      const target = url.slice('/e2b'.length);
      if (req.method === 'POST' && SANDBOX_CREATE.test(target) && !spend('sandboxes', sandboxLimit, 'E2B sandboxes')) {
        return reply(res, 429, refused);
      }
      return forward(req, res, e2bOrigin, target);
    }
    if (url.startsWith('/nim/')) {
      if (req.method === 'POST' && !spendModelCall()) return reply(res, 429, refused);
      return forward(req, res, nimOrigin, url.slice('/nim'.length));
    }
    return reply(res, 404, { message: 'not found' });
  }, port);

  return {
    close: server.close,
    e2bUrl: `${server.url}/e2b`,
    nimUrl: `${server.url}/nim/v1/chat/completions`,
    modelCallUrl: `${server.url}/model-call`,
    counts: () => ({ ...used }),
  };
}
