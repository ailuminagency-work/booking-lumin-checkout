import { randomBytes } from 'node:crypto';

// Only a short-lived wrapping key crosses this boundary. Passwords, access
// tokens and the encrypted browser session never enter this handler.
export function portalSession({ host, origin, site, action, cookie = '' }) {
  const headers = {
    'Cache-Control': 'no-store',
    'Content-Type': 'text/plain',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
  };
  const loopback = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  if (!host || (origin !== 'https://' + host && !(loopback && origin === 'http://' + host))
      || site !== 'same-origin' || !['begin', 'resume', 'end'].includes(action)) {
    return { status: 403, headers, body: null };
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
