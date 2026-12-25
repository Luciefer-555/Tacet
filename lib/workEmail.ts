/**
 * Free and throwaway email providers a company may not sign up with. To block
 * another one, add its domain here; its subdomains are covered.
 *
 * Passing this check means only that the domain is not on this list. It does
 * not prove that the person works at the company: an admin decides that by hand.
 */
export const FREE_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  // Google
  'gmail.com', 'googlemail.com',
  // Microsoft
  'outlook.com', 'outlook.in', 'outlook.co.uk', 'outlook.fr', 'outlook.de', 'outlook.es', 'outlook.it',
  'hotmail.com', 'hotmail.co.uk', 'hotmail.co.in', 'hotmail.in', 'hotmail.fr', 'hotmail.de', 'hotmail.es', 'hotmail.it',
  'live.com', 'live.in', 'live.co.uk', 'live.fr', 'msn.com', 'passport.com',
  // Yahoo and AOL
  'yahoo.com', 'yahoo.in', 'yahoo.co.in', 'yahoo.co.uk', 'yahoo.co.jp', 'yahoo.ca', 'yahoo.com.au', 'yahoo.com.br',
  'yahoo.com.sg', 'yahoo.fr', 'yahoo.de', 'yahoo.es', 'yahoo.it', 'ymail.com', 'rocketmail.com', 'myyahoo.com', 'aol.com', 'aim.com',
  // Proton and other private mail
  'proton.me', 'protonmail.com', 'protonmail.ch', 'pm.me', 'tutanota.com', 'tutanota.de', 'tutamail.com', 'tuta.com', 'tuta.io',
  'hushmail.com', 'mailfence.com', 'fastmail.com', 'fastmail.fm', 'hey.com', 'duck.com',
  // Apple
  'icloud.com', 'me.com', 'mac.com',
  // Other free providers
  'zoho.com', 'zohomail.com', 'zohomail.in', 'rediffmail.com', 'rediff.com', 'gmx.com', 'gmx.net', 'gmx.de', 'gmx.at', 'gmx.ch',
  'web.de', 't-online.de', 'mail.com', 'email.com', 'usa.com', 'inbox.com', 'inbox.lv', 'mail.ru', 'bk.ru', 'list.ru', 'inbox.ru',
  'yandex.com', 'yandex.ru', 'ya.ru', 'rambler.ru', 'ukr.net', 'qq.com', 'foxmail.com', '163.com', '126.com', 'yeah.net',
  'sina.com', 'sohu.com', 'naver.com', 'daum.net', 'hanmail.net', 'libero.it', 'virgilio.it', 'orange.fr', 'laposte.net', 'free.fr',
  'seznam.cz', 'wp.pl', 'o2.pl', 'interia.pl', 'onet.pl', 'comcast.net', 'verizon.net', 'att.net', 'sbcglobal.net', 'btinternet.com',
  'lycos.com', 'excite.com',
  // Throwaway addresses
  'mailinator.com', 'guerrillamail.com', 'sharklasers.com', '10minutemail.com', 'tempmail.com', 'temp-mail.org', 'temp-mail.io',
  'yopmail.com', 'trashmail.com', 'getnada.com', 'maildrop.cc', 'dispostable.com', 'throwawaymail.com', 'mailnesia.com',
  'mintemail.com', 'fakeinbox.com', 'emailondeck.com', 'moakt.com', 'simplelogin.com', 'mozmail.com',
]);

export const WORK_EMAIL_REQUIRED =
  'Use your work email. Free and throwaway providers such as Gmail, Outlook and Yahoo are not accepted for a company account.';

/** False when the address is at a listed provider, or at a subdomain of one. */
export function isWorkEmail(email: string): boolean {
  const labels = (email.trim().toLowerCase().split('@').pop() ?? '').split('.');
  return labels.length > 1 && !labels.some((_, index) => FREE_EMAIL_DOMAINS.has(labels.slice(index).join('.')));
}
