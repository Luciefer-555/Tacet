/**
 * The one look every TACET email has (lib/email.ts). The plain-text body is the
 * source of the wording: the HTML is built from it, so the two cannot disagree.
 *
 * The body carries user-supplied text (a challenge title, a reviewer's reason,
 * a Profile ID), so every character of it is escaped, and the only addresses
 * made clickable are the ones the caller names in `links`.
 */

export interface EmailLink {
  url: string;
  /** With a label, a paragraph that is only this address becomes a button. */
  label?: string;
}

import { EMAIL_LOGO } from './emailLogo';

const NAVY = '#0c1222';
const GOLD = '#c8a74c';
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isWebAddress(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

function anchor(url: string): string {
  return `<a class="link" href="${escapeHtml(url)}" style="color:#7a5f12;word-break:break-all">${escapeHtml(url)}</a>`;
}

/** Escaped text in which each of the caller's addresses is a link. */
function inline(text: string, links: EmailLink[]): string {
  if (!links.length) return escapeHtml(text);
  const pattern = links.map(({ url }) => url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return text
    .split(new RegExp(`(${pattern})`))
    .map((part) => (links.some(({ url }) => url === part) ? anchor(part) : escapeHtml(part)))
    .join('');
}

function button({ url, label }: Required<EmailLink>): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 12px"><tr><td bgcolor="${NAVY}" style="border-radius:6px;border:1px solid ${GOLD}"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 24px;font-weight:600;color:${GOLD};text-decoration:none">${escapeHtml(label)}</a></td></tr></table>
<p style="margin:0 0 16px;font-size:12px">${anchor(url)}</p>`;
}

function footerLine(): string {
  return `© ${new Date().getFullYear()} Tacet. All rights reserved.`;
}

export function renderEmail(body: string, links: EmailLink[] = []): { html: string; text: string } {
  const usable = links.filter(({ url }) => isWebAddress(url));
  const content = body
    .split(/\n{2,}/)
    .map((paragraph) => {
      const action = usable.find(({ url, label }) => label && paragraph.trim() === url);
      if (action) return button(action as Required<EmailLink>);
      return `<p style="margin:0 0 16px">${inline(paragraph, usable).replace(/\n/g, '<br>')}</p>`;
    })
    .join('\n');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<style>
@media (prefers-color-scheme: dark) {
  .page { background:#05070d !important; }
  .card { background:#141b2d !important; color:#e8ecf4 !important; }
  .link { color:${GOLD} !important; }
  .footer { color:#9aa3b5 !important; }
}
</style>
</head>
<body class="page" style="margin:0;padding:0;background:#f2f3f5">
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f3f5"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;font-family:${FONT}">
<tr><td bgcolor="${NAVY}" style="padding:16px 24px;border-radius:10px 10px 0 0"><img src="cid:${EMAIL_LOGO.contentId}" width="48" height="48" alt="" style="vertical-align:middle;border:0;margin-right:12px"><span style="vertical-align:middle;font-size:20px;font-weight:700;letter-spacing:4px;color:${GOLD}">TACET</span></td></tr>
<tr><td class="card" style="padding:24px;background:#ffffff;color:#1a1f2b;font-size:15px;line-height:1.6;border-radius:0 0 10px 10px">
${content}
</td></tr>
<tr><td class="footer" style="padding:16px 24px;font-size:12px;color:#6b7280;text-align:center">${footerLine()}</td></tr>
</table>
</td></tr></table>
</body>
</html>`;

  return { html, text: `${body}\n\n${footerLine()}` };
}
