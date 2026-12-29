import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Plugin } from "vite";

const SHARE_FILE = path.join(os.tmpdir(), "booking-lumin-demo-embed-catalog.json");
const MAX_BODY_BYTES = 32_000_000;

function allowLocalOrigin(origin: string | undefined, res: { setHeader(name: string, value: string): void }): void {
  if (origin && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
}

function catalogBody(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw) as { latestId?: unknown; services?: unknown; revision?: unknown };
    if (!parsed || !Array.isArray(parsed.services)) return null;
    return JSON.stringify({
      latestId: typeof parsed.latestId === "string" ? parsed.latestId : null,
      services: parsed.services,
    });
  } catch {
    return null;
  }
}

/** Local demo bridge so checkout on port 5173 can read a catalog that is too large for cookies. */
export function demoEmbedSharePlugin(): Plugin {
  let lastRevision = 0;
  return {
    name: "demo-embed-share",
    configureServer(server) {
      server.middlewares.use("/__demo/embed-catalog", (req, res, next) => {
        allowLocalOrigin(typeof req.headers.origin === "string" ? req.headers.origin : undefined, res);
        if (req.method === "OPTIONS") {
          res.statusCode = 204;
          res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
          res.setHeader("Access-Control-Allow-Headers", "Content-Type");
          res.end();
          return;
        }
        if (req.method === "GET") {
          if (!fs.existsSync(SHARE_FILE)) {
            res.statusCode = 404;
            res.end();
            return;
          }
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json");
          res.end(fs.readFileSync(SHARE_FILE));
          return;
        }
        if (req.method !== "POST") {
          next();
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        let overflow = false;
        let failed = false;
        const fail = (status: number) => {
          if (failed || res.writableEnded) return;
          failed = true;
          res.statusCode = status;
          res.end();
        };
        req.on("error", () => fail(400));
        req.on("aborted", () => fail(400));
        req.on("data", (chunk: Buffer) => {
          if (overflow || failed) return;
          size += chunk.length;
          if (size > MAX_BODY_BYTES) {
            overflow = true;
            chunks.length = 0;
            return;
          }
          chunks.push(chunk);
        });
        req.on("end", () => {
          if (failed) return;
          if (overflow) {
            fail(413);
            return;
          }
          try {
            const body = Buffer.concat(chunks).toString("utf8");
            const parsed = JSON.parse(body) as { revision?: unknown };
            const stored = catalogBody(body);
            if (!stored) {
              fail(400);
              return;
            }
            const revision = typeof parsed.revision === "number" && Number.isFinite(parsed.revision) ? parsed.revision : 0;
            if (revision > 0 && revision < lastRevision) {
              res.statusCode = 204;
              res.end();
              return;
            }
            if (revision > lastRevision) lastRevision = revision;
            fs.writeFileSync(SHARE_FILE, stored);
            res.statusCode = 204;
            res.end();
          } catch {
            fail(400);
          }
        });
      });
    },
  };
}
