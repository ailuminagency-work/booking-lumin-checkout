import { createReadStream } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { lstat, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const applications = new Set(['checkout', 'portal', 'command-center']);
const contentTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.avif', 'image/avif'],
  ['.gif', 'image/gif'],
  ['.ico', 'image/x-icon'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
]);

// Build output is immutable for the lifetime of the deploy. Index only files
// emitted under dist, so an incoming URL is never used as a filesystem path.
async function indexBuild(directory, prefix, files) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!/^[a-z0-9_-][a-z0-9._-]*$/i.test(entry.name)) continue;
    const path = join(directory, entry.name);
    const route = prefix + '/' + entry.name;
    if (entry.isDirectory()) {
      await indexBuild(path, route, files);
      continue;
    }
    const contentType = contentTypes.get(extname(entry.name).toLowerCase());
    if (!entry.isFile() || !contentType) continue;
    files.set(route, {
      path,
      contentType,
      size: (await lstat(path)).size,
      immutable: /^\/assets\/[^/]+-[a-z0-9_-]{8,}\.[a-z0-9]+$/i.test(route),
    });
  }
}

function requestPath(target) {
  const path = target.split('?', 1)[0];
  if (!path.startsWith('/') || path.startsWith('//')) return null;
  try {
    const decoded = decodeURIComponent(path);
    return /[\\?#\u0000-\u001f\u007f]/.test(decoded) ||
      decoded.split('/').some(segment => segment.startsWith('.')) ? null : decoded;
  } catch {
    return null;
  }
}

function isNavigation(path, accept) {
  if (path === '/') return true;
  if (!/^\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\/?$/i.test(path)) return false;
  if (/^\/(assets|api|src|node_modules)(\/|$)/i.test(path)) return false;
  return /(?:^|,)\s*text\/html(?:\s*[;,]|\s*$)/i.test(accept ?? '');
}

export async function createFrontendServer(app, directory, {
  embedOrigins = (process.env.BOOKING_LUMIN_EMBED_ORIGINS ?? '').split(',').map(s => s.trim()),
} = {}) {
  const allowed = new Set(embedOrigins.filter(s => URL.canParse(s) && new URL(s).origin === s &&
    s.startsWith('https://') && !s.includes('*')));
  if (!applications.has(app)) throw new Error('Unknown frontend application.');
  if (!(await lstat(directory)).isDirectory()) throw new Error('Invalid frontend build directory.');
  const files = new Map();
  await indexBuild(directory, '', files);
  const index = files.get('/index.html');
  if (!index || index.size === 0) throw new Error('Frontend build is missing index.html.');

  return createServer((request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    response.setHeader('Cache-Control', 'no-store');
    if (app !== 'checkout') {
      response.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
      response.setHeader('X-Frame-Options', 'DENY');
    }
    // Origin-bound, short-lived wrapping key only. This host never receives
    // a password, Supabase token, or the encrypted session in browser storage.
    if (app === 'portal' && request.url === '/_portal/session' && request.method === 'POST') {
      const { origin, host, cookie = '' } = request.headers;
      const action = request.headers['x-portal-session'];
      const loopback = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
      if (!host || (origin !== 'https://' + host && !(loopback && origin === 'http://' + host))
          || request.headers['sec-fetch-site'] !== 'same-origin' || !['begin','resume','end'].includes(action)) {
        response.writeHead(403).end();
        return;
      }
      const key = action === 'begin' ? randomBytes(32).toString('hex')
        : cookie.match(/(?:^|;\s*)__Host-lumin-resume=([a-f0-9]{64})(?:;|$)/)?.[1];
      if (action !== 'resume') {
        response.setHeader('Set-Cookie', '__Host-lumin-resume=' + (action === 'end' ? '' : key)
          + '; Max-Age=' + (action === 'end' ? 0 : 1800) + '; Path=/; Secure; HttpOnly; SameSite=Strict');
      }
      response.setHeader('Content-Type', 'text/plain');
      response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      if (action === 'end' || !key) response.writeHead(204).end();
      else response.writeHead(200).end(key);
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.setHeader('Allow', 'GET, HEAD');
      response.writeHead(405).end();
      return;
    }
    const path = requestPath(request.url ?? '');
    const file = path && (files.get(path) ?? (isNavigation(path, request.headers.accept) ? index : null));
    if (!file) {
      response.writeHead(404).end();
      return;
    }
    response.setHeader('Content-Type', file.contentType);
    if (app === 'checkout' && path === '/journey-embed.js') {
      response.setHeader('Vary', 'Origin');
      const site = request.headers.origin;
      if (allowed.has(site)) response.setHeader('Access-Control-Allow-Origin', site);
    }
    response.setHeader('Content-Length', file.size);
    if (file.immutable) response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    if (file === index) response.setHeader('Vary', 'Accept');
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    const stream = createReadStream(file.path);
    stream.on('error', () => response.destroy());
    response.on('close', () => stream.destroy());
    stream.pipe(response);
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const app = process.argv[2];
  if (!applications.has(app)) throw new Error('Specify checkout, portal, or command-center.');
  const port = Number(process.env.PORT ?? '8080');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port.');
  const directory = fileURLToPath(new URL(`../apps/${app}/dist/`, import.meta.url));
  const server = await createFrontendServer(app, directory);
  server.listen(port, '0.0.0.0', () => console.log(`Serving ${app} build on port ${port}`));
}
