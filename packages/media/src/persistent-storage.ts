import {mkdir, readFile, rm, writeFile} from "node:fs/promises";
import {dirname, resolve, sep} from "node:path";
import {
  assertTenantKey,
  type MediaStorageProvider,
  type PutMediaOptions,
  type StoredMediaObject,
} from "./storage";

export interface PersistentMediaStorageOptions {
  /** Absolute directory that holds tenant-scoped objects. Not a hosted bucket. */
  root: string;
  publicHost?: string;
}

interface StoredMeta {
  contentType: string;
  tenantId: string;
}

function objectPath(root: string, key: string): string {
  if (key.includes("\0") || key.split("/").some((part) => part === ".." || part === "")) {
    throw new Error("invalid media storage key");
  }
  const target = resolve(root, key);
  const base = resolve(root);
  if (target !== base && !target.startsWith(base + sep)) {
    throw new Error("invalid media storage key");
  }
  return target;
}

/**
 * Filesystem MediaStorageProvider. Bytes survive process restart under `root`.
 * Every method still rejects a key outside the caller's tenant prefix.
 * This is local persistent storage. It does not create a hosted bucket.
 */
export function createPersistentMediaStorageProvider(options: PersistentMediaStorageOptions): MediaStorageProvider {
  const root = resolve(options.root);
  const publicHost = options.publicHost ?? "https://media.persistent.local";
  const defaultContentType = "application/octet-stream";

  async function ensureRoot() {
    await mkdir(root, {recursive: true});
  }

  return {
    providerName: "persistent-media-storage",

    async put(tenantId, key, body, putOpts?: PutMediaOptions) {
      assertTenantKey(tenantId, key);
      await ensureRoot();
      const path = objectPath(root, key);
      const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
      await mkdir(dirname(path), {recursive: true});
      await writeFile(path, bytes);
      const meta: StoredMeta = {contentType: putOpts?.contentType ?? defaultContentType, tenantId};
      await writeFile(path + ".meta.json", JSON.stringify(meta));
      return {key};
    },

    async get(tenantId, key) {
      assertTenantKey(tenantId, key);
      const path = objectPath(root, key);
      try {
        const [body, metaRaw] = await Promise.all([readFile(path), readFile(path + ".meta.json", "utf8")]);
        const meta = JSON.parse(metaRaw) as StoredMeta;
        if (meta.tenantId !== tenantId) return undefined;
        const stored: StoredMediaObject = {
          key,
          tenantId,
          body: new Uint8Array(body),
          contentType: meta.contentType,
          bytes: body.byteLength,
        };
        return stored;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw error;
      }
    },

    async delete(tenantId, key) {
      assertTenantKey(tenantId, key);
      const path = objectPath(root, key);
      await rm(path, {force: true});
      await rm(path + ".meta.json", {force: true});
    },

    getPublicUrl(tenantId, key) {
      assertTenantKey(tenantId, key);
      return `${publicHost}/${key}`;
    },

    signUploadUrl(tenantId, key, signOpts) {
      assertTenantKey(tenantId, key);
      return {
        url: `${publicHost}/upload/${key}`,
        key,
        method: "PUT",
        contentType: signOpts?.contentType ?? defaultContentType,
      };
    },
  };
}
