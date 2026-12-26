import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach, describe, expect, it} from "vitest";
import {assetStorageKey} from "../src/index";
import {createPersistentMediaStorageProvider} from "../src/persistent-storage";
import {TENANT_A, TENANT_B} from "./fixtures";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, {recursive: true, force: true})));
});

async function store() {
  const root = await mkdtemp(join(tmpdir(), "lumin-media-"));
  roots.push(root);
  return {root, media: createPersistentMediaStorageProvider({root})};
}

describe("persistent media storage", () => {
  it("keeps bytes after a new provider opens the same directory", async () => {
    const {root, media} = await store();
    const key = assetStorageKey(TENANT_A, "asset-1", "png");
    await media.put(TENANT_A, key, "persisted-bytes", {contentType: "image/png"});
    const reopened = createPersistentMediaStorageProvider({root});
    const got = await reopened.get(TENANT_A, key);
    expect(got?.contentType).toBe("image/png");
    expect(new TextDecoder().decode(got!.body)).toBe("persisted-bytes");
  });

  it("rejects cross-tenant reads, writes, and deletes", async () => {
    const {media} = await store();
    const key = assetStorageKey(TENANT_A, "asset-1", "png");
    await media.put(TENANT_A, key, "secret", {contentType: "image/png"});
    await expect(media.get(TENANT_B, key)).rejects.toThrow(/cross-tenant/);
    await expect(media.put(TENANT_B, key, "overwrite")).rejects.toThrow(/cross-tenant/);
    await expect(media.delete(TENANT_B, key)).rejects.toThrow(/cross-tenant/);
    expect(new TextDecoder().decode((await media.get(TENANT_A, key))!.body)).toBe("secret");
  });

  it("replaces and deletes only the owning tenant object", async () => {
    const {media} = await store();
    const key = assetStorageKey(TENANT_A, "asset-1", "png");
    await media.put(TENANT_A, key, "first", {contentType: "image/png"});
    await media.put(TENANT_A, key, "second", {contentType: "image/jpeg"});
    expect(new TextDecoder().decode((await media.get(TENANT_A, key))!.body)).toBe("second");
    await media.delete(TENANT_A, key);
    expect(await media.get(TENANT_A, key)).toBeUndefined();
  });
});
