import { randomBytes } from 'node:crypto';

// Only a short-lived wrapping key crosses this boundary. Passwords, access
// tokens and the encrypted browser session never enter this handler.
export function portalSession({ host, origin, site, action, cookie = '', draftId }) {
  const headers = {
    'Cache-Control': 'no-store',
    'Content-Type': 'text/plain',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
  };
  const loopback = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  if (!host || (origin !== 'https://' + host && !(loopback && origin === 'http://' + host))
      || site !== 'same-origin' || !['begin', 'resume', 'end', 'draft-begin', 'draft-consume'].includes(action)) {
    return { status: 403, headers, body: null };
  }
  // Independent from sign-in and tab resume. Only used to cross a Google
  // redirect. Reading the wrapping key also expires it in this browser.
  if (action === 'draft-begin' || action === 'draft-consume') {
    // Cookies are shared across tabs. Give each Google return a separate
    // short-lived slot, bounded even if earlier redirects were abandoned.
    if (typeof draftId !== 'string' || !/^[a-f0-9]{32}$/.test(draftId)) return { status: 403, headers, body: null };
    const issue = action === 'draft-begin';
    const name = '__Host-lumin-service-draft-' + draftId + '=';
    const slots = cookie.split(/;\s*/).filter(value => /^__Host-lumin-service-draft-[a-f0-9]{32}=[a-f0-9]{64}$/.test(value));
    const previous = slots.filter(slot => slot.startsWith(name));
    if (issue && (slots.length >= 4 || previous.length)) return { status: 429, headers, body: null };
    const draftKey = issue ? randomBytes(32).toString('hex')
      : previous.length === 1 ? previous[0].slice(name.length) : undefined;
    headers['Set-Cookie'] = name + (issue ? draftKey : '')
      + '; Max-Age=' + (issue ? 600 : 0) + '; Path=/; Secure; HttpOnly; SameSite=Strict';
    return { status: draftKey ? 200 : 204, headers, body: draftKey ?? null };
  }
  const key = action === 'begin' ? randomBytes(32).toString('hex')
    : cookie.match(/(?:^|;\s*)__Host-lumin-resume=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (action !== 'resume') {
    headers['Set-Cookie'] = '__Host-lumin-resume=' + (action === 'end' ? '' : key)
      + '; Max-Age=' + (action === 'end' ? 0 : 1800) + '; Path=/; Secure; HttpOnly; SameSite=Strict';
  }
  if (action === 'end' || !key) return { status: 204, headers, body: null };
  return { status: 200, headers, body: key };
}
