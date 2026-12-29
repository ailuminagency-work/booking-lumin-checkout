import type { SavedEmbedService } from "./catalog";

/**
 * Portal and checkout run on different localhost ports, so they cannot share
 * localStorage. Host cookies are visible to both apps. The payload is
 * base64url so the Cookie header stays small enough for the demo servers.
 */
export const DEMO_EMBED_CATALOG_META_COOKIE = "booking-lumin-demo-embed-meta";
export const DEMO_EMBED_CATALOG_CHUNK_PREFIX = "booking-lumin-demo-embed-";

const CHUNK_SIZE = 3000;
const MAX_CHUNKS = 12;
const MAX_COOKIE_CHARS = 12000;
const COOKIE_TAIL = "Path=/; SameSite=Lax";

export interface EmbedCatalogShare {
  latestId: string | null;
  services: SavedEmbedService[];
}

function emptyShare(): EmbedCatalogShare {
  return { latestId: null, services: [] };
}

function cookieValue(name: string): string | null {
  if (typeof document === "undefined") return null;
  const prefix = `${name}=`;
  const part = document.cookie.split("; ").find((row) => row.startsWith(prefix));
  return part ? part.slice(prefix.length) : null;
}

function writeCookie(name: string, value: string): void {
  document.cookie = `${name}=${value}; ${COOKIE_TAIL}; Max-Age=604800`;
}

function clearCookie(name: string): void {
  document.cookie = `${name}=; ${COOKIE_TAIL}; Max-Age=0`;
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): string {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function readMetaChunks(): number {
  const raw = cookieValue(DEMO_EMBED_CATALOG_META_COOKIE);
  if (!raw) return 0;
  try {
    const parsed = JSON.parse(fromBase64Url(raw)) as { chunks?: unknown };
    return typeof parsed.chunks === "number" && parsed.chunks > 0 ? Math.min(MAX_CHUNKS, Math.round(parsed.chunks)) : 0;
  } catch {
    return 0;
  }
}

function isSavedService(row: unknown): row is SavedEmbedService {
  if (!row || typeof row !== "object") return false;
  const value = row as Partial<SavedEmbedService>;
  return typeof value.id === "string" && Boolean(value.draft);
}

function encodeShare(share: EmbedCatalogShare): string | null {
  const encoded = toBase64Url(JSON.stringify(share));
  const chunks = Math.ceil(encoded.length / CHUNK_SIZE) || 1;
  if (chunks > MAX_CHUNKS || encoded.length > MAX_COOKIE_CHARS) return null;
  return encoded;
}

/** Drop older services first when the shared cookie would be too large. */
function fitShare(share: EmbedCatalogShare): EmbedCatalogShare | null {
  const services = share.services.filter(isSavedService);
  if (services.length === 0) return null;
  const latestId = share.latestId && services.some((row) => row.id === share.latestId) ? share.latestId : services[services.length - 1]!.id;
  const latest = services.find((row) => row.id === latestId)!;
  const ordered = [latest, ...services.filter((row) => row.id !== latestId).reverse()];
  for (let count = ordered.length; count >= 1; count -= 1) {
    const next = { latestId, services: ordered.slice(0, count) };
    if (encodeShare(next)) return next;
  }
  return null;
}

let lastRevision = 0;
let lastPublished = "";

function nextRevision(): number {
  lastRevision = Math.max(Date.now(), lastRevision + 1);
  return lastRevision;
}

/** Publish the saved catalog so the checkout app can show the same card. */
export function publishEmbedCatalogShare(share: EmbedCatalogShare): void {
  if (typeof document === "undefined") return;
  const services = share.services.filter(isSavedService);
  const fingerprint = JSON.stringify({
    latestId: share.latestId,
    services: services.map(({ savedAt: _savedAt, ...row }) => row),
  });
  if (fingerprint === lastPublished) return;
  lastPublished = fingerprint;
  void postEmbedCatalogShare({
    latestId: share.latestId,
    services,
    revision: nextRevision(),
  });
  const fitted = fitShare(share);
  if (!fitted) {
    // A photo can make the cookie too large. The local demo share still carries the card.
    for (let index = 0; index < MAX_CHUNKS; index += 1) {
      clearCookie(`${DEMO_EMBED_CATALOG_CHUNK_PREFIX}${index}`);
    }
    clearCookie(DEMO_EMBED_CATALOG_META_COOKIE);
    return;
  }
  const encoded = encodeShare(fitted);
  if (!encoded) {
    for (let index = 0; index < MAX_CHUNKS; index += 1) {
      clearCookie(`${DEMO_EMBED_CATALOG_CHUNK_PREFIX}${index}`);
    }
    clearCookie(DEMO_EMBED_CATALOG_META_COOKIE);
    return;
  }
  const chunks: string[] = [];
  for (let index = 0; index < encoded.length; index += CHUNK_SIZE) {
    chunks.push(encoded.slice(index, index + CHUNK_SIZE));
  }
  const previous = readMetaChunks();
  chunks.forEach((chunk, index) => writeCookie(`${DEMO_EMBED_CATALOG_CHUNK_PREFIX}${index}`, chunk));
  for (let index = chunks.length; index < Math.max(previous, MAX_CHUNKS); index += 1) {
    clearCookie(`${DEMO_EMBED_CATALOG_CHUNK_PREFIX}${index}`);
  }
  writeCookie(DEMO_EMBED_CATALOG_META_COOKIE, toBase64Url(JSON.stringify({ chunks: chunks.length })));
}

export function readEmbedCatalogShare(): EmbedCatalogShare {
  const count = readMetaChunks();
  if (count === 0) return emptyShare();
  let encoded = "";
  for (let index = 0; index < count; index += 1) {
    const chunk = cookieValue(`${DEMO_EMBED_CATALOG_CHUNK_PREFIX}${index}`);
    if (chunk == null) return emptyShare();
    encoded += chunk;
  }
  try {
    const parsed = JSON.parse(fromBase64Url(encoded)) as Partial<EmbedCatalogShare>;
    const services = Array.isArray(parsed.services) ? parsed.services.filter(isSavedService) : [];
    return {
      latestId: typeof parsed.latestId === "string" ? parsed.latestId : null,
      services,
    };
  } catch {
    return emptyShare();
  }
}

export function clearEmbedCatalogShare(): void {
  if (typeof document === "undefined") return;
  for (let index = 0; index < MAX_CHUNKS; index += 1) {
    clearCookie(`${DEMO_EMBED_CATALOG_CHUNK_PREFIX}${index}`);
  }
  clearCookie(DEMO_EMBED_CATALOG_META_COOKIE);
  lastPublished = "";
  void postEmbedCatalogShare({ ...emptyShare(), revision: nextRevision() });
}

const SHARE_PATH = "/__demo/embed-catalog";

function localShareOrigin(): string | null {
  if (typeof window === "undefined") return null;
  const host = window.location.hostname;
  if (host !== "localhost" && host !== "127.0.0.1") return null;
  return `${window.location.protocol}//${host}:5174`;
}

function shareFetchAllowed(): boolean {
  if (typeof fetch !== "function") return false;
  if (import.meta.env.MODE !== "test") return true;
  return Boolean((globalThis as { __luminAllowEmbedShareFetch?: boolean }).__luminAllowEmbedShareFetch);
}

function postEmbedCatalogShare(share: EmbedCatalogShare & { revision?: number }): Promise<void> {
  const origin = localShareOrigin();
  if (!origin || !shareFetchAllowed()) return Promise.resolve();
  return fetch(`${origin}${SHARE_PATH}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(share),
  }).then(
    () => undefined,
    () => undefined,
  );
}

/** Checkout reads this when a photo makes the cookie share too large. Null means the local share was unreachable or not published yet. */
export async function fetchEmbedCatalogShare(): Promise<EmbedCatalogShare | null> {
  const origin = localShareOrigin();
  if (!origin || !shareFetchAllowed()) return null;
  try {
    const response = await fetch(`${origin}${SHARE_PATH}`);
    if (response.status === 404) return null;
    if (!response.ok) return null;
    const parsed = (await response.json()) as Partial<EmbedCatalogShare>;
    const services = Array.isArray(parsed.services) ? parsed.services.filter(isSavedService) : [];
    return {
      latestId: typeof parsed.latestId === "string" ? parsed.latestId : null,
      services,
    };
  } catch {
    return null;
  }
}
