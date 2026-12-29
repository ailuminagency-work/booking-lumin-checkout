import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {createPersistentMediaStorageProvider} from '@lumin/media/src/persistent-storage';
import {createFlowHttpServer} from './http';
import {FlowError} from './repository';
import type {OwnerMediaApi} from './owner-media';

const origin = 'https://portal.example.test';
const owner = '81000000-0000-4000-8000-000000000001';
const tenant = '81000000-0000-4000-8000-000000000002';
const other = '81000000-0000-4000-8000-000000000003';
const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');

function memoryApi(storageRoot: string): OwnerMediaApi {
  const storage = createPersistentMediaStorageProvider({root: storageRoot});
  const assets = new Map<string, {id: string; tenantId: string; mimeType: 'image/png'; bytes: number; storageKey: string; altText: string | null; createdAt: string; updatedAt: string}>();
  const library = (tenantId: string) => ({
    tenantId,
    assets: [...assets.values()].filter((asset) => asset.tenantId === tenantId).map((asset) => ({...asset, kind: 'image' as const})),
  });
  return {
    async read(actor, tenantId) {
      if (actor !== owner || tenantId !== tenant) throw new FlowError('FORBIDDEN');
      return library(tenantId);
    },
    async write(actor, tenantId, input) {
      if (actor !== owner || tenantId !== tenant) throw new FlowError('FORBIDDEN');
      if (input.action === 'setCover') throw new FlowError('NOT_AVAILABLE');
      if (input.action === 'upload') {
        const id = '81000000-0000-4000-8000-000000000010';
        const storageKey = `t/${tenantId}/assets/${id}/original.png`;
        const bytes = Buffer.from(input.contentBase64, 'base64');
        await storage.put(tenantId, storageKey, bytes, {contentType: input.mimeType});
        const now = new Date().toISOString();
        assets.set(id, {id, tenantId, mimeType: 'image/png', bytes: bytes.length, storageKey, altText: input.altText ?? null, createdAt: now, updatedAt: now});
      } else if (input.action === 'replace') {
        const current = assets.get(input.assetId);
        if (!current || current.tenantId !== tenantId) throw new FlowError('NOT_AVAILABLE');
        const bytes = Buffer.from(input.contentBase64, 'base64');
        await storage.put(tenantId, current.storageKey, bytes, {contentType: input.mimeType});
        assets.set(input.assetId, {...current, bytes: bytes.length, updatedAt: new Date().toISOString()});
      } else {
        const current = assets.get(input.assetId);
        if (!current || current.tenantId !== tenantId) throw new FlowError('NOT_AVAILABLE');
        await storage.delete(tenantId, current.storageKey);
        assets.delete(input.assetId);
      }
      return library(tenantId);
    },
    async content(actor, tenantId, assetId) {
      if (actor !== owner || tenantId !== tenant) throw new FlowError('FORBIDDEN');
      const current = assets.get(assetId);
      if (!current || current.tenantId !== tenantId) throw new FlowError('NOT_AVAILABLE');
      const stored = await storage.get(tenantId, current.storageKey);
      if (!stored) throw new FlowError('NOT_AVAILABLE');
      return {tenantId, assetId, mimeType: 'image/png', contentBase64: Buffer.from(stored.body).toString('base64')};
    },
  };
}

describe('owner media HTTP', () => {
  const servers: Array<ReturnType<typeof createFlowHttpServer>> = [];
  const roots: string[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
    await Promise.all(roots.splice(0).map((root) => rm(root, {recursive: true, force: true})));
  });

  async function start() {
    const root = await mkdtemp(join(tmpdir(), 'lumin-owner-media-'));
    roots.push(root);
    const api = memoryApi(root);
    const server = createFlowHttpServer({
      repository: {call: async () => { throw new Error('unexpected'); }},
      ownerOrigins: [origin],
      customerOrigins: [],
      authenticateOwner: async (token) => token === 'owner-token-123456' ? owner : token === 'staff-token-123456' ? other : null,
      ownerMedia: api,
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as {port: number}).port;
    const call = (path: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:${port}${path}`, {
      ...init,
      headers: {origin, authorization: 'Bearer owner-token-123456', ...(init.headers ?? {})},
    });
    return {call, api};
  }

  it('uploads, retrieves, replaces, and deletes an owner asset', async () => {
    const {call} = await start();
    const uploaded = await call(`/api/owner-media?tenantId=${tenant}`, {
      method: 'POST', headers: {'content-type': 'application/json'},
      body: JSON.stringify({action: 'upload', mimeType: 'image/png', altText: 'Cover', contentBase64: png}),
    });
    expect(uploaded.status).toBe(200);
    const created = await uploaded.json();
    expect(created.data.assets).toHaveLength(1);
    const assetId = created.data.assets[0].id;
    const content = await call(`/api/owner-media/content?tenantId=${tenant}&assetId=${assetId}`);
    expect(content.status).toBe(200);
    expect((await content.json()).data.contentBase64).toBe(png);
    const replaced = Buffer.from('89504e470d0a1a0a0000000d4948445200', 'hex').toString('base64');
    const replace = await call(`/api/owner-media?tenantId=${tenant}`, {
      method: 'POST', headers: {'content-type': 'application/json'},
      body: JSON.stringify({action: 'replace', assetId, mimeType: 'image/png', contentBase64: replaced}),
    });
    expect(replace.status).toBe(200);
    expect((await (await call(`/api/owner-media/content?tenantId=${tenant}&assetId=${assetId}`)).json()).data.contentBase64).toBe(replaced);
    const removed = await call(`/api/owner-media?tenantId=${tenant}`, {
      method: 'POST', headers: {'content-type': 'application/json'},
      body: JSON.stringify({action: 'delete', assetId}),
    });
    expect(removed.status).toBe(200);
    expect((await removed.json()).data.assets).toHaveLength(0);
  });

  it('denies missing auth, staff, foreign tenant, and foreign origin', async () => {
    const {call} = await start();
    expect((await call(`/api/owner-media?tenantId=${tenant}`, {headers: {authorization: ''}})).status).toBe(401);
    expect((await call(`/api/owner-media?tenantId=${tenant}`, {headers: {authorization: 'Bearer staff-token-123456'}})).status).toBe(403);
    expect((await call(`/api/owner-media?tenantId=${other}`)).status).toBe(403);
    expect((await fetch(`http://127.0.0.1:${(servers[0]!.address() as {port: number}).port}/api/owner-media?tenantId=${tenant}`, {
      headers: {origin: 'https://foreign.example.test', authorization: 'Bearer owner-token-123456'},
    })).status).toBe(403);
  });
});
