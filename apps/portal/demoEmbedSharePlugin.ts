import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Plugin } from "vite";

const SHARE_FILE = path.join(os.tmpdir(), "booking-lumin-demo-embed-catalog.json");
const MAX_BODY_BYTES = 8_000_000;

function allowLocalOrigin(origin: string | undefined, res: { setHeader(name: string, value: string): void }): void {
  if (origin && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
}

/** Local demo bridge so checkout on port 5173 can read a catalog that is too large for cookies. */
export function demoEmbedSharePlugin(): Plugin {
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
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json");
          res.end(fs.existsSync(SHARE_FILE) ? fs.readFileSync(SHARE_FILE) : JSON.stringify({ latestId: null, services: [] }));
          return;
        }
        if (req.method !== "POST") {
          next();
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        req.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BODY_BYTES) {
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        req.on("end", () => {
          try {
            const body = Buffer.concat(chunks).toString("utf8");
            const parsed = JSON.parse(body) as { services?: unknown };
            if (!parsed || !Array.isArray(parsed.services)) {
              res.statusCode = 400;
              res.end();
              return;
            }
            fs.writeFileSync(SHARE_FILE, body);
            res.statusCode = 204;
            res.end();
          } catch {
            res.statusCode = 400;
            res.end();
          }
        });
      });
    },
  };
}
