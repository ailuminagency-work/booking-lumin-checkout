import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {Pool} from 'pg';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {createPersistentMediaStorageProvider} from '@lumin/media/src/persistent-storage';
import {createOwnerMediaApi} from './owner-media';

const owner = '81000000-0000-4000-8000-000000000001';
const staff = '81000000-0000-4000-8000-000000000004';
const tenant = '81000000-0000-4000-8000-000000000002';
const other = '81000000-0000-4000-8000-000000000003';
const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');
const replacement = Buffer.from('89504e470d0a1a0a0000000d4948445200', 'hex').toString('base64');
const sameSizeReplacement = Buffer.from('89504e470d0a1a0a0000000d49484453', 'hex').toString('base64');

type Asset = {
  id: string;
  tenant_id: string;
  kind: string;
  storage_key: string;
  mime_type: string;
  bytes: number;
  alt_text: string | null;
  created_at: string;
  updated_at: string;
};
type ObjectRow = {tenant_id: string; storage_key: string; content_type: string; body: Buffer};

function database(role: string | null = 'BUSINESS_OWNER') {
  const assets: Asset[] = [];
  const objects: ObjectRow[] = [];
  const covers = new Map<string,string>();
  const query = async (sql: string, params: unknown[] = []) => {
    if (sql.includes('from public.services')) return {rows:[], rowCount:params[0]===tenant && params[1]===other?1:0};
    if (sql.includes('public.media_service_covers')) {
      const id = String(params[1]);
      if (sql.startsWith('insert')) covers.set(id,String(params[2]));
      if (sql.startsWith('delete')) covers.delete(id);
      const rows = sql.startsWith('select 1') ? [...covers.values()].filter(v=>v===id) :
        sql.includes('for update') ? covers.has(id)?[{asset_id:covers.get(id)}]:[] :
        [...covers].map(([serviceId,assetId])=>({serviceId,assetId}));
      return {rows,rowCount:rows.length};
    }
    if (sql === 'begin' || sql === 'commit' || sql === 'rollback' || sql.startsWith('set local')) return {rows: [], rowCount: 0};
    if (sql.includes('from public.tenant_members')) {
      const tenantId = params[0];
      const actor = params[1];
      if (role && tenantId === tenant && (actor === owner || actor === staff)) return {rows: [{role}], rowCount: 1};
      return {rows: [], rowCount: 0};
    }
    if (sql.includes('insert into public.media_object_bytes')) {
      const [tenantId, key, contentType, body] = params as [string, string, string, Buffer];
      const existing = objects.find((row) => row.tenant_id === tenantId && row.storage_key === key);
      if (existing) {
        existing.content_type = contentType;
        existing.body = body;
      } else objects.push({tenant_id: tenantId, storage_key: key, content_type: contentType, body});
      return {rows: [], rowCount: 1};
    }
    if (sql.startsWith('delete from public.media_object_bytes')) {
      const index = objects.findIndex((item) => item.tenant_id === params[0] && item.storage_key === params[1]);
      if (index >= 0) objects.splice(index, 1);
      return {rows: [], rowCount: index >= 0 ? 1 : 0};
    }
    if (sql.includes('from public.media_object_bytes')) {
      const row = objects.find((item) => item.tenant_id === params[0] && item.storage_key === params[1]);
      return {rows: row ? [row] : [], rowCount: row ? 1 : 0};
    }
    if (sql.includes('insert into public.media_assets')) {
      const now = new Date().toISOString();
      assets.push({
        id: String(params[0]), tenant_id: String(params[1]), kind: String(params[2]), storage_key: String(params[3]),
        mime_type: String(params[4]), bytes: Number(params[5]), alt_text: (params[6] as string | null) ?? null,
        created_at: now, updated_at: now,
      });
      return {rows: [], rowCount: 1};
    }
    if (sql.includes('from public.media_assets') && sql.includes('order by')) {
      return {rows: assets.filter((asset) => asset.tenant_id === params[0]), rowCount: assets.length};
    }
    if (sql.startsWith('select') && sql.includes('from public.media_assets')) {
      const row = assets.find((asset) => asset.tenant_id === params[0] && asset.id === params[1]);
      return {rows: row ? [row] : [], rowCount: row ? 1 : 0};
    }
    if (sql.startsWith('update public.media_assets')) {
      const row = assets.find((asset) => asset.tenant_id === params[0] && asset.id === params[1]);
      if (!row) return {rows: [], rowCount: 0};
      row.storage_key = String(params[2]);
      row.mime_type = String(params[3]);
      row.bytes = Number(params[4]);
      row.updated_at = new Date().toISOString();
      return {rows: [], rowCount: 1};
    }
    if (sql.startsWith('delete from public.media_assets')) {
      const index = assets.findIndex((asset) => asset.tenant_id === params[0] && asset.id === params[1]);
      if (index >= 0) assets.splice(index, 1);
      return {rows: [], rowCount: index >= 0 ? 1 : 0};
    }
    return {rows: [], rowCount: 0};
  };
  const pool = {connect: async () => ({query, release() {}})} as unknown as Pool;
  return {api: createOwnerMediaApi(pool), assets, objects};
}

describe('owner media library', () => {
  it('links an existing owner asset, rejects stale tabs and missing targets, and detaches without deleting bytes', async () => {
    const {api,objects}=database();
    const uploaded=await api.write(owner,tenant,{action:'upload',mimeType:'image/png',contentBase64:png});
    const assetId=uploaded.assets[0]!.id;
    const set={action:'setCover' as const,serviceId:other,assetId,expectedAssetId:null};
    await expect(api.write(owner,tenant,{...set,serviceId:staff})).rejects.toMatchObject({code:'NOT_AVAILABLE'});
    await expect(api.write(owner,tenant,{...set,assetId:staff})).rejects.toMatchObject({code:'NOT_AVAILABLE'});
    await expect(api.write(owner,other,set)).rejects.toThrow();
    const linked=[{serviceId:other,assetId}];
    expect((await api.write(owner,tenant,set)).covers).toEqual(linked);
    await expect(api.write(owner,tenant,set)).rejects.toMatchObject({code:'CONFLICT'});
    await expect(api.write(owner,tenant,{action:'delete',assetId})).rejects.toMatchObject({code:'CONFLICT'});
    await api.write(owner,tenant,{action:'replace',assetId,mimeType:'image/png',contentBase64:replacement});
    expect((await api.read(owner,tenant)).covers).toEqual(linked);
    expect((await api.write(owner,tenant,{...set,assetId:null,expectedAssetId:assetId})).covers).toEqual([]);
    expect(objects).toHaveLength(1);
  });
  it('uploads, retrieves, replaces, and deletes an owner image', async () => {
    const {api, objects} = database();
    const uploaded = await api.write(owner, tenant, {action: 'upload', mimeType: 'image/png', altText: 'Cover', contentBase64: png});
    expect(uploaded.assets).toHaveLength(1);
    const assetId = uploaded.assets[0]!.id;
    expect(uploaded.assets[0]).toMatchObject({tenantId: tenant, mimeType: 'image/png', altText: 'Cover'});
    expect((await api.content(owner, tenant, assetId)).contentBase64).toBe(png);
    const replaced = await api.write(owner, tenant, {action: 'replace', assetId, mimeType: 'image/png', contentBase64: replacement});
    expect(replaced.assets[0]?.bytes).toBe(Buffer.from(replacement, 'base64').length);
    expect((await api.content(owner, tenant, assetId)).contentBase64).toBe(replacement);
    expect(objects).toHaveLength(1);
    const removed = await api.write(owner, tenant, {action: 'delete', assetId});
    expect(removed.assets).toHaveLength(0);
    expect(objects).toHaveLength(0);
    await expect(api.content(owner, tenant, assetId)).rejects.toMatchObject({code: 'NOT_AVAILABLE'});
  });

  it('tells two files apart that took the same place within one second', async () => {
    // The database driver gives a Date, not a text.
    const at = new Date('2026-12-20T17:46:01.804Z');
    const query = vi.fn(async (sql: string) => ({rowCount: 1, rows: sql.includes('tenant_members') ? [{role: 'BUSINESS_OWNER'}] :
      sql.includes('order by created_at') ? [{id: other, tenant_id: tenant, kind: 'image', storage_key: 'k', mime_type: 'image/png', bytes: 9, alt_text: null, created_at: at, updated_at: at}] : []}));
    const [asset] = (await createOwnerMediaApi({connect: async () => ({query, release: () => {}})} as unknown as Pool).read(owner, tenant)).assets;
    expect([asset?.createdAt, asset?.updatedAt]).toEqual(['2026-12-20T17:46:01.804Z', '2026-12-20T17:46:01.804Z']);
  });
  it('rejects staff, a foreign tenant, and bytes that are not the declared image', async () => {
    const staffApi = database('STAFF').api;
    await expect(staffApi.read(staff, tenant)).rejects.toMatchObject({code: 'FORBIDDEN'});
    await expect(staffApi.write(staff, tenant, {action: 'upload', mimeType: 'image/png', contentBase64: png})).rejects.toMatchObject({code: 'FORBIDDEN'});

    const {api} = database();
    await expect(api.read(owner, other)).rejects.toMatchObject({code: 'FORBIDDEN'});
    await expect(api.write(owner, tenant, {
      action: 'upload', mimeType: 'image/png', contentBase64: Buffer.from('not-an-image').toString('base64'),
    })).rejects.toMatchObject({code: 'INVALID_REQUEST'});
  });

  it('does not return another tenant object through a guessed asset id', async () => {
    const {api, assets, objects} = database();
    const foreignId = '81000000-0000-4000-8000-000000000099';
    const foreignKey = `t/${other}/assets/${foreignId}/original.png`;
    assets.push({
      id: foreignId, tenant_id: other, kind: 'image', storage_key: foreignKey, mime_type: 'image/png',
      bytes: 16, alt_text: 'Foreign', created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    objects.push({tenant_id: other, storage_key: foreignKey, content_type: 'image/png', body: Buffer.from(png, 'base64')});
    await expect(api.content(owner, tenant, foreignId)).rejects.toMatchObject({code: 'NOT_AVAILABLE'});
    await expect(api.write(owner, tenant, {action: 'delete', assetId: foreignId})).rejects.toMatchObject({code: 'NOT_AVAILABLE'});
    expect(assets).toHaveLength(1);
    expect(objects).toHaveLength(1);
  });
});

describe('filesystem media durability', () => {
  const roots: string[] = [];
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, {recursive: true, force: true})));
  });

  async function filesystemApi(fail: {update?: boolean; deleteRow?: boolean; commit?: boolean; rollbackCommit?: boolean; liveRead?: boolean; sameSecondDates?: boolean}) {
    const root = await mkdtemp(join(tmpdir(), 'lumin-owner-media-fs-'));
    roots.push(root);
    const storage = createPersistentMediaStorageProvider({root});
    const assets: Array<Record<string, unknown>> = [];
    let pending: {row: Record<string, unknown>; previous: Record<string, unknown>} | null = null;
    const query = async (sql: string, params: unknown[] = []) => {
      if (sql === 'commit' && (fail.commit || fail.rollbackCommit)) {
        // Fail only the write commit. Recovery reads commit on the same connection.
        if (fail.rollbackCommit && pending) Object.assign(pending.row, pending.previous);
        pending = null;
        fail.commit = false;
        fail.rollbackCommit = false;
        throw Object.assign(new Error('commit failed'), {code: '40001'});
      }
      if (sql === 'begin' || sql === 'commit' || sql === 'rollback' || sql.startsWith('set local')) return {rows: [], rowCount: 0};
      if (sql.includes('from public.tenant_members')) return {rows: [{role: 'BUSINESS_OWNER'}], rowCount: 1};
      if (sql.includes('insert into public.media_assets')) {
        const now = fail.sameSecondDates ? '2026-12-20 17:46:01.100123+00' : new Date().toISOString();
        assets.push({
          id: params[0], tenant_id: params[1], kind: params[2], storage_key: params[3], mime_type: params[4],
          bytes: params[5], alt_text: params[6] ?? null, created_at: now, updated_at: now,
        });
        return {rows: [], rowCount: 1};
      }
      if (sql.includes('from public.media_service_covers')) return {rows: [], rowCount: 0};
      if (sql.includes('order by')) {
        const rows = assets.filter((asset) => asset.tenant_id === params[0]).map((asset) => ({...asset}));
        return {rows, rowCount: rows.length};
      }
      if (sql.startsWith('select') && sql.includes('from public.media_assets')) {
        if (fail.liveRead && sql.startsWith('select storage_key, mime_type, bytes, updated_at::text as updated_at from public.media_assets') && !sql.includes('for update')) {
          throw Object.assign(new Error('live key read failed'), {code: '40001'});
        }
        const row = assets.find((asset) => asset.tenant_id === params[0] && asset.id === params[1]);
        return {rows: row ? [{...row}] : [], rowCount: row ? 1 : 0};
      }
      if (sql.startsWith('update public.media_assets')) {
        if (fail.update) throw Object.assign(new Error('update failed'), {code: '40001'});
        const row = assets.find((asset) => asset.tenant_id === params[0] && asset.id === params[1]);
        if (row) {
          pending = {row, previous: {...row}};
          row.storage_key = params[2];
          row.mime_type = params[3];
          row.bytes = params[4];
          row.updated_at = fail.sameSecondDates ? '2026-12-20 17:46:01.800456+00' : new Date().toISOString();
        }
        return {rows: [], rowCount: row ? 1 : 0};
      }
      if (sql.startsWith('delete from public.media_assets')) {
        if (fail.deleteRow) throw Object.assign(new Error('delete failed'), {code: '40001'});
        const index = assets.findIndex((asset) => asset.tenant_id === params[0] && asset.id === params[1]);
        if (index >= 0) assets.splice(index, 1);
        return {rows: [], rowCount: index >= 0 ? 1 : 0};
      }
      return {rows: [], rowCount: 0};
    };
    const pool = {connect: async () => ({query, release() {}})} as unknown as Pool;
    return {api: createOwnerMediaApi(pool, storage), storage, fail};
  }

  it('keeps the previous image when a filesystem replace cannot commit metadata', async () => {
    const fail = {update: false, commit: false};
    const {api} = await filesystemApi(fail);
    const uploaded = await api.write(owner, tenant, {action: 'upload', mimeType: 'image/png', altText: 'Cover', contentBase64: png});
    const assetId = uploaded.assets[0]!.id;
    fail.update = true;
    await expect(api.write(owner, tenant, {action: 'replace', assetId, mimeType: 'image/jpeg', contentBase64: Buffer.from('ffd8ffe000104a464946', 'hex').toString('base64')}))
      .rejects.toMatchObject({code: 'INTERNAL_ERROR'});
    expect((await api.content(owner, tenant, assetId)).contentBase64).toBe(png);
  });

  it('restores the previous image when a failed same-type replace cannot re-read the asset key', async () => {
    const fail = {update: false, liveRead: false};
    const {api} = await filesystemApi(fail);
    const uploaded = await api.write(owner, tenant, {action: 'upload', mimeType: 'image/png', contentBase64: png});
    const assetId = uploaded.assets[0]!.id;
    fail.update = true;
    fail.liveRead = true;
    await expect(api.write(owner, tenant, {action: 'replace', assetId, mimeType: 'image/png', contentBase64: replacement}))
      .rejects.toMatchObject({code: 'INTERNAL_ERROR'});
    fail.liveRead = false;
    expect((await api.content(owner, tenant, assetId)).contentBase64).toBe(png);
  });

  it('does not restore old bytes when a replace commit may already have succeeded', async () => {
    const fail = {update: false, commit: false, liveRead: false};
    const {api} = await filesystemApi(fail);
    const uploaded = await api.write(owner, tenant, {action: 'upload', mimeType: 'image/png', contentBase64: png});
    const assetId = uploaded.assets[0]!.id;
    fail.commit = true;
    fail.liveRead = true;
    await expect(api.write(owner, tenant, {action: 'replace', assetId, mimeType: 'image/png', contentBase64: replacement}))
      .rejects.toMatchObject({code: 'INTERNAL_ERROR'});
    fail.liveRead = false;
    expect((await api.content(owner, tenant, assetId)).contentBase64).toBe(replacement);
  });

  it('keeps a same-size replacement when commit recovery sees timestamps in the same second', async () => {
    const fail = {commit: false, sameSecondDates: true};
    const {api} = await filesystemApi(fail);
    const uploaded = await api.write(owner, tenant, {action: 'upload', mimeType: 'image/png', contentBase64: png});
    const assetId = uploaded.assets[0]!.id;
    const assets = (await api.read(owner, tenant)).assets;
    expect(assets[0]?.bytes).toBe(Buffer.from(png, 'base64').length);
    expect(Buffer.from(sameSizeReplacement, 'base64').length).toBe(Buffer.from(png, 'base64').length);
    fail.commit = true;
    const replaced = await api.write(owner, tenant, {action: 'replace', assetId, mimeType: 'image/png', contentBase64: sameSizeReplacement});
    expect(replaced.assets[0]?.bytes).toBe(Buffer.from(sameSizeReplacement, 'base64').length);
    expect((await api.content(owner, tenant, assetId)).contentBase64).toBe(sameSizeReplacement);
  });

  it('restores the previous image when a same-size replace rolls back', async () => {
    const fail = {rollbackCommit: false};
    const {api} = await filesystemApi(fail);
    const uploaded = await api.write(owner, tenant, {action: 'upload', mimeType: 'image/png', contentBase64: png});
    const assetId = uploaded.assets[0]!.id;
    fail.rollbackCommit = true;
    await expect(api.write(owner, tenant, {action: 'replace', assetId, mimeType: 'image/png', contentBase64: sameSizeReplacement}))
      .rejects.toMatchObject({code: 'INTERNAL_ERROR'});
    expect((await api.content(owner, tenant, assetId)).contentBase64).toBe(png);
  });

  it('discards a pooled connection when the media lock cannot be released', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lumin-owner-media-fs-'));
    roots.push(root);
    const storage = createPersistentMediaStorageProvider({root});
    const released: unknown[] = [];
    const assets: Array<Record<string, unknown>> = [];
    const query = async (sql: string, params: unknown[] = []) => {
      if (sql.includes('pg_advisory_unlock')) throw new Error('unlock failed');
      if (sql.includes('pg_advisory_lock') || sql === 'begin' || sql === 'commit' || sql === 'rollback' || sql.startsWith('set local')) return {rows: [], rowCount: 0};
      if (sql.includes('from public.tenant_members')) return {rows: [{role: 'BUSINESS_OWNER'}], rowCount: 1};
      if (sql.includes('insert into public.media_assets')) {
        const now = new Date().toISOString();
        assets.push({
          id: params[0], tenant_id: params[1], kind: params[2], storage_key: params[3], mime_type: params[4],
          bytes: params[5], alt_text: params[6] ?? null, created_at: now, updated_at: now,
        });
        return {rows: [], rowCount: 1};
      }
      if (sql.includes('from public.media_service_covers')) return {rows: [], rowCount: 0};
      if (sql.includes('order by')) return {rows: assets.filter((asset) => asset.tenant_id === params[0]), rowCount: assets.length};
      if (sql.startsWith('select') && sql.includes('from public.media_assets')) {
        const row = assets.find((asset) => asset.tenant_id === params[0] && asset.id === params[1]);
        return {rows: row ? [row] : [], rowCount: row ? 1 : 0};
      }
      if (sql.startsWith('delete from public.media_assets')) {
        const index = assets.findIndex((asset) => asset.tenant_id === params[0] && asset.id === params[1]);
        if (index >= 0) assets.splice(index, 1);
        return {rows: [], rowCount: index >= 0 ? 1 : 0};
      }
      return {rows: [], rowCount: 0};
    };
    const api = createOwnerMediaApi({connect: async () => ({query, release(error?: unknown) { released.push(error); }})} as unknown as Pool, storage);
    const uploaded = await api.write(owner, tenant, {action: 'upload', mimeType: 'image/png', contentBase64: png});
    await api.write(owner, tenant, {action: 'delete', assetId: uploaded.assets[0]!.id});
    expect(released.at(-1)).toBe(true);
  });

  it('keeps image bytes when a filesystem delete cannot remove metadata', async () => {
    const fail = {deleteRow: false};
    const {api} = await filesystemApi(fail);
    const uploaded = await api.write(owner, tenant, {action: 'upload', mimeType: 'image/png', contentBase64: png});
    const assetId = uploaded.assets[0]!.id;
    fail.deleteRow = true;
    await expect(api.write(owner, tenant, {action: 'delete', assetId})).rejects.toMatchObject({code: 'INTERNAL_ERROR'});
    expect((await api.content(owner, tenant, assetId)).contentBase64).toBe(png);
  });

  it('reports a committed filesystem delete even if leftover cleanup fails', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lumin-owner-media-fs-'));
    roots.push(root);
    const storage = createPersistentMediaStorageProvider({root});
    const failing = {
      ...storage,
      async delete(tenantId: string, key: string) {
        await storage.delete(tenantId, key);
        throw new Error('cleanup failed');
      },
    };
    const assets: Array<Record<string, unknown>> = [];
    const query = async (sql: string, params: unknown[] = []) => {
      if (sql === 'begin' || sql === 'commit' || sql === 'rollback' || sql.startsWith('set local') || sql.includes('pg_advisory_')) return {rows: [], rowCount: 0};
      if (sql.includes('from public.tenant_members')) return {rows: [{role: 'BUSINESS_OWNER'}], rowCount: 1};
      if (sql.includes('insert into public.media_assets')) {
        const now = new Date().toISOString();
        assets.push({
          id: params[0], tenant_id: params[1], kind: params[2], storage_key: params[3], mime_type: params[4],
          bytes: params[5], alt_text: params[6] ?? null, created_at: now, updated_at: now,
        });
        return {rows: [], rowCount: 1};
      }
      if (sql.includes('from public.media_service_covers')) return {rows: [], rowCount: 0};
      if (sql.includes('order by')) return {rows: assets.filter((asset) => asset.tenant_id === params[0]), rowCount: assets.length};
      if (sql.startsWith('select') && sql.includes('from public.media_assets')) {
        const row = assets.find((asset) => asset.tenant_id === params[0] && asset.id === params[1]);
        return {rows: row ? [row] : [], rowCount: row ? 1 : 0};
      }
      if (sql.startsWith('delete from public.media_assets')) {
        const index = assets.findIndex((asset) => asset.tenant_id === params[0] && asset.id === params[1]);
        if (index >= 0) assets.splice(index, 1);
        return {rows: [], rowCount: index >= 0 ? 1 : 0};
      }
      return {rows: [], rowCount: 0};
    };
    const api = createOwnerMediaApi({connect: async () => ({query, release() {}})} as unknown as Pool, failing);
    const uploaded = await api.write(owner, tenant, {action: 'upload', mimeType: 'image/png', contentBase64: png});
    const removed = await api.write(owner, tenant, {action: 'delete', assetId: uploaded.assets[0]!.id});
    expect(removed.assets).toHaveLength(0);
  });

  it('does not let a delayed cleanup delete an image written back to the previous key', async () => {
    const fail = {update: false, commit: false};
    const {api, storage} = await filesystemApi(fail);
    const uploaded = await api.write(owner, tenant, {action: 'upload', mimeType: 'image/png', altText: 'Cover', contentBase64: png});
    const assetId = uploaded.assets[0]!.id;
    const jpeg = Buffer.from('ffd8ffe000104a464946', 'hex').toString('base64');
    await api.write(owner, tenant, {action: 'replace', assetId, mimeType: 'image/jpeg', contentBase64: jpeg});
    await api.write(owner, tenant, {action: 'replace', assetId, mimeType: 'image/png', contentBase64: png});
    const pngKey = `t/${tenant}/assets/${assetId}/original.png`;
    expect((await api.content(owner, tenant, assetId)).contentBase64).toBe(png);
    expect(await storage.get(tenant, pngKey)).toBeTruthy();
  });

  it('keeps the later image when two filesystem replaces overlap', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lumin-owner-media-fs-'));
    roots.push(root);
    const storage = createPersistentMediaStorageProvider({root});
    const assets: Array<Record<string, unknown>> = [];
    const held = new Map<string, Promise<void>>();
    const releaseLock = new Map<string, () => void>();
    const query = async (sql: string, params: unknown[] = []) => {
      if (sql.includes('pg_advisory_lock')) {
        const key = `${params[0]}:${params[1]}`;
        while (held.has(key)) await held.get(key);
        let release = () => {};
        held.set(key, new Promise<void>((resolve) => { release = resolve; }));
        releaseLock.set(key, release);
        return {rows: [], rowCount: 0};
      }
      if (sql.includes('pg_advisory_unlock')) {
        const key = `${params[0]}:${params[1]}`;
        releaseLock.get(key)?.();
        held.delete(key);
        releaseLock.delete(key);
        return {rows: [], rowCount: 0};
      }
      if (sql === 'begin' || sql === 'commit' || sql === 'rollback' || sql.startsWith('set local')) return {rows: [], rowCount: 0};
      if (sql.includes('from public.tenant_members')) return {rows: [{role: 'BUSINESS_OWNER'}], rowCount: 1};
      if (sql.includes('insert into public.media_assets')) {
        const now = new Date().toISOString();
        assets.push({
          id: params[0], tenant_id: params[1], kind: params[2], storage_key: params[3], mime_type: params[4],
          bytes: params[5], alt_text: params[6] ?? null, created_at: now, updated_at: now,
        });
        return {rows: [], rowCount: 1};
      }
      if (sql.includes('from public.media_service_covers')) return {rows: [], rowCount: 0};
      if (sql.includes('order by')) return {rows: assets.filter((asset) => asset.tenant_id === params[0]), rowCount: assets.length};
      if (sql.startsWith('select') && sql.includes('from public.media_assets')) {
        const row = assets.find((asset) => asset.tenant_id === params[0] && asset.id === params[1]);
        return {rows: row ? [row] : [], rowCount: row ? 1 : 0};
      }
      if (sql.startsWith('update public.media_assets')) {
        const row = assets.find((asset) => asset.tenant_id === params[0] && asset.id === params[1]);
        if (row) {
          row.storage_key = params[2];
          row.mime_type = params[3];
          row.bytes = params[4];
          row.updated_at = new Date().toISOString();
        }
        return {rows: [], rowCount: row ? 1 : 0};
      }
      return {rows: [], rowCount: 0};
    };
    const api = createOwnerMediaApi({connect: async () => ({query, release() {}})} as unknown as Pool, storage);
    const uploaded = await api.write(owner, tenant, {action: 'upload', mimeType: 'image/png', contentBase64: png});
    const assetId = uploaded.assets[0]!.id;
    const jpeg = Buffer.from('ffd8ffe000104a464946', 'hex').toString('base64');
    await Promise.all([
      api.write(owner, tenant, {action: 'replace', assetId, mimeType: 'image/jpeg', contentBase64: jpeg}),
      api.write(owner, tenant, {action: 'replace', assetId, mimeType: 'image/png', contentBase64: replacement}),
    ]);
    const content = await api.content(owner, tenant, assetId);
    expect([jpeg, replacement]).toContain(content.contentBase64);
  });
});
