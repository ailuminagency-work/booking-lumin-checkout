import {randomUUID} from 'node:crypto';
import type {Pool, PoolClient, QueryResult} from 'pg';
import {z} from 'zod';
import {
  assertTenantKey,
  assetStorageKey,
  type MediaStorageProvider,
} from '@lumin/media';
import {createPersistentMediaStorageProvider} from '@lumin/media/src/persistent-storage';
import {FlowError} from './repository';

const Id = z.string().guid().transform((value) => value.toLowerCase());
const Mime = z.enum(['image/png', 'image/jpeg', 'image/webp']);
const MAX_BYTES = 1_500_000;

export const OwnerMediaAsset = z.object({
  id: Id,
  tenantId: Id,
  kind: z.literal('image'),
  mimeType: Mime,
  bytes: z.number().int().positive().max(MAX_BYTES),
  altText: z.string().min(1).max(200).nullable(),
  storageKey: z.string().min(1),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
}).strict();
export type OwnerMediaAsset = z.infer<typeof OwnerMediaAsset>;

export const OwnerMediaLibrary = z.object({
  tenantId: Id,
  assets: z.array(OwnerMediaAsset),
  covers: z.array(z.object({serviceId:Id, assetId:Id}).strict()).optional(),
}).strict();

export const OwnerMediaWrite = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('setCover'),
    serviceId: Id,
    expectedAssetId: Id.nullable(),
    assetId: Id.nullable(),
  }).strict(),
  z.object({
    action: z.literal('upload'),
    cover: z.object({serviceId:Id, expectedAssetId:Id.nullable()}).strict().optional(),
    mimeType: Mime,
    altText: z.string().min(1).max(200).nullable().optional(),
    contentBase64: z.string().min(1).max(2_100_000),
  }).strict(),
  z.object({
    action: z.literal('replace'),
    assetId: Id,
    mimeType: Mime,
    contentBase64: z.string().min(1).max(2_100_000),
  }).strict(),
  z.object({
    action: z.literal('delete'),
    assetId: Id,
  }).strict(),
]);
export type OwnerMediaWrite = z.infer<typeof OwnerMediaWrite>;

export const OwnerMediaContent = z.object({
  tenantId: Id,
  assetId: Id,
  mimeType: Mime,
  contentBase64: z.string().min(1),
}).strict();

export type OwnerMediaApi = {
  read: (actor: string, tenant: string) => Promise<z.infer<typeof OwnerMediaLibrary>>;
  write: (actor: string, tenant: string, input: OwnerMediaWrite) => Promise<z.infer<typeof OwnerMediaLibrary>>;
  content: (actor: string, tenant: string, assetId: string) => Promise<z.infer<typeof OwnerMediaContent>>;
};

const extFor = (mime: z.infer<typeof Mime>) => mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : 'webp';

export function decodeImage(mime: z.infer<typeof Mime>, contentBase64: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(contentBase64) || contentBase64.length % 4 !== 0) throw new FlowError('INVALID_REQUEST');
  const bytes = Buffer.from(contentBase64, 'base64');
  if (bytes.length < 1 || bytes.length > MAX_BYTES || bytes.toString('base64') !== contentBase64) throw new FlowError('INVALID_REQUEST');
  const png = bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const jpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const webp = bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  if ((mime === 'image/png' && !png) || (mime === 'image/jpeg' && !jpeg) || (mime === 'image/webp' && !webp)) {
    throw new FlowError('INVALID_REQUEST');
  }
  return bytes;
}

function kindFor(): 'image' { return 'image'; }

async function requireOwner(client: PoolClient, actor: string, tenant: string) {
  const scope = z.tuple([Id, Id]).safeParse([actor, tenant]);
  if (!scope.success) throw new FlowError('INVALID_REQUEST');
  const member = await client.query<{role: string}>(
    `select m.role from public.tenant_members m
      join public.tenants t on t.id = m.tenant_id
     where m.tenant_id = $1 and m.user_id = $2 and t.status = 'active'`,
    [scope.data[1], scope.data[0]],
  );
  if (member.rows[0]?.role !== 'BUSINESS_OWNER') throw new FlowError('FORBIDDEN');
  return scope.data;
}

// Writing a Date as text first would cut it to whole seconds, and a file replaced within one second would look unchanged.
const instant = (value: unknown) => (value instanceof Date ? value : new Date(String(value))).toISOString();

function rowAsset(row: Record<string, unknown>): OwnerMediaAsset {
  return OwnerMediaAsset.parse({
    id: row.id,
    tenantId: row.tenant_id,
    kind: row.kind,
    mimeType: row.mime_type,
    bytes: row.bytes,
    altText: row.alt_text,
    storageKey: row.storage_key,
    createdAt: instant(row.created_at),
    updatedAt: instant(row.updated_at),
  });
}

async function listAssets(client: PoolClient, tenant: string) {
  const rows = await client.query(
    `select id, tenant_id, kind, storage_key, mime_type, bytes, alt_text, created_at, updated_at
       from public.media_assets where tenant_id = $1 order by created_at desc, id`,
    [tenant],
  );
  const assets = rows.rows.map(rowAsset);
  const links = await client.query(
    'select service_id as "serviceId", asset_id as "assetId" from public.media_service_covers where tenant_id=$1 order by service_id',
    [tenant],
  );
  const ids = new Set(assets.map(a => a.id));
  if (links.rows.some(c => !ids.has(c.assetId))) throw new FlowError('CONFLICT');
  return OwnerMediaLibrary.parse({tenantId: tenant, assets, covers: links.rows});
}

type Queryable = {query: (sql: string, params?: unknown[]) => Promise<QueryResult>};

/** Postgres byte store. Implements the existing media port without a hosted bucket. */
export function createPostgresMediaStorage(db: Queryable): MediaStorageProvider {
  return {
    providerName: 'postgres-media-storage',
    async put(tenantId, key, body, opts) {
      assertTenantKey(tenantId, key);
      const bytes = typeof body === 'string' ? Buffer.from(body) : Buffer.from(body);
      await db.query(
        `insert into public.media_object_bytes(tenant_id, storage_key, content_type, body)
         values ($1,$2,$3,$4)
         on conflict (tenant_id, storage_key) do update set content_type = excluded.content_type, body = excluded.body`,
        [tenantId, key, opts?.contentType ?? 'application/octet-stream', bytes],
      );
      return {key};
    },
    async get(tenantId, key) {
      assertTenantKey(tenantId, key);
      const row = (await db.query(
        'select body, content_type from public.media_object_bytes where tenant_id = $1 and storage_key = $2',
        [tenantId, key],
      )).rows[0] as {body: Buffer; content_type: string} | undefined;
      if (!row) return undefined;
      return {key, tenantId, body: new Uint8Array(row.body), contentType: row.content_type, bytes: row.body.byteLength};
    },
    async delete(tenantId, key) {
      assertTenantKey(tenantId, key);
      await db.query('delete from public.media_object_bytes where tenant_id = $1 and storage_key = $2', [tenantId, key]);
    },
    getPublicUrl(tenantId, key) {
      assertTenantKey(tenantId, key);
      return `https://media.postgres.local/${key}`;
    },
    signUploadUrl(tenantId, key, opts) {
      assertTenantKey(tenantId, key);
      return {url: `https://media.postgres.local/upload/${key}`, key, method: 'PUT', contentType: opts?.contentType ?? 'application/octet-stream'};
    },
  };
}

type MediaWriteHooks = {
  compensate?: () => Promise<void>;
  confirmCommit?: () => Promise<'committed' | 'rolled_back' | 'unknown'>;
  afterCommit?: () => Promise<void>;
  unlock?: () => Promise<void>;
};

async function lockExternalAsset(client: PoolClient, tenantId: string, assetId: string, hooks: MediaWriteHooks) {
  if (hooks.unlock) return;
  // Register unlock before the wait. A timed-out lock request can still leave the session holding the lock.
  hooks.unlock = async () => {
    await client.query('select pg_advisory_unlock(hashtext($1), hashtext($2))', [tenantId, assetId]);
  };
  await client.query('select pg_advisory_lock(hashtext($1), hashtext($2))', [tenantId, assetId]);
}

function mediaStamp(value: unknown) {
  // Text keeps PostgreSQL microseconds. A Date has already dropped them.
  if (typeof value === 'string') return value;
  if (value instanceof Date) return value.toISOString();
  return String(value ?? '');
}

async function liveAsset(client: PoolClient, tenantId: string, assetId: string) {
  await client.query('begin');
  try {
    await client.query('set local role service_role');
    const row = (await client.query(
      'select storage_key, mime_type, bytes, updated_at::text as updated_at from public.media_assets where tenant_id = $1 and id = $2',
      [tenantId, assetId],
    )).rows[0] as {storage_key: string; mime_type: string; bytes: number; updated_at: string} | undefined;
    await client.query('commit');
    return row;
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  }
}

async function liveStorageKey(client: PoolClient, tenantId: string, assetId: string) {
  const row = await liveAsset(client, tenantId, assetId);
  return typeof row?.storage_key === 'string' ? row.storage_key : undefined;
}

export function createOwnerMediaApi(pool: Pool, storage?: MediaStorageProvider): OwnerMediaApi {
  async function withOwner<T>(actor: string, tenant: string, work: (client: PoolClient, owner: string, tenantId: string, store: MediaStorageProvider, hooks: MediaWriteHooks) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    const hooks: MediaWriteHooks = {};
    let committed = false;
    let commitAttempted = false;
    let broken = false;
    let result: T | undefined;
    try {
      await client.query('begin');
      await client.query("set local statement_timeout='8s'");
      await client.query('set local role service_role');
      const [owner, tenantId] = await requireOwner(client, actor, tenant);
      result = await work(client, owner, tenantId, storage ?? createPostgresMediaStorage(client), hooks);
      commitAttempted = true;
      await client.query('commit');
      committed = true;
      // Metadata is already durable. A leftover object is safer than reporting a committed change as failed.
      if (hooks.afterCommit) await hooks.afterCommit().catch(() => {});
      return result;
    } catch (error) {
      if (!committed && commitAttempted && hooks.confirmCommit) {
        broken = true;
        const outcome = await hooks.confirmCommit().catch(() => 'unknown' as const);
        if (outcome === 'committed') {
          committed = true;
          if (hooks.afterCommit) await hooks.afterCommit().catch(() => {});
          return result as T;
        }
        if (outcome === 'rolled_back') {
          await client.query('rollback').catch(() => { broken = true; });
          if (hooks.compensate) await hooks.compensate().catch(() => {});
        }
        // An unknown commit outcome must not restore old bytes over a replacement that may already be committed.
      } else if (!committed) {
        await client.query('rollback').catch(() => { broken = true; });
        if (hooks.compensate) await hooks.compensate().catch(() => {});
      }
      if (error instanceof FlowError) throw error;
      const code = (error as {code?: string}).code;
      throw new FlowError(code === '42501' ? 'FORBIDDEN' : code === '23505' ? 'CONFLICT' : 'INTERNAL_ERROR');
    } finally {
      if (hooks.unlock) await hooks.unlock().catch(() => { broken = true; });
      // A pooled session keeps a session advisory lock. Discard the connection if unlock did not run.
      client.release(broken);
    }
  }

  return {
    read: (actor, tenant) => withOwner(actor, tenant, (client, _owner, tenantId) => listAssets(client, tenantId)),
    content: (actor, tenant, assetId) => withOwner(actor, tenant, async (client, _owner, tenantId, store) => {
      const id = Id.parse(assetId);
      const row = (await client.query('select id, mime_type, storage_key from public.media_assets where tenant_id = $1 and id = $2', [tenantId, id])).rows[0];
      if (!row) throw new FlowError('NOT_AVAILABLE');
      const stored = await store.get(tenantId, row.storage_key);
      if (!stored) throw new FlowError('NOT_AVAILABLE');
      return OwnerMediaContent.parse({
        tenantId,
        assetId: id,
        mimeType: row.mime_type,
        contentBase64: Buffer.from(stored.body).toString('base64'),
      });
    }),
    write: (actor, tenant, input) => withOwner(actor, tenant, async (client, _owner, tenantId, store, hooks) => {
      const body = OwnerMediaWrite.parse(input);
      const external = store.providerName !== 'postgres-media-storage';
      async function setCover({serviceId,assetId,expectedAssetId}:{serviceId:string;assetId:string|null;expectedAssetId:string|null}) {
        // Serialize assignments even when there is no previous cover row.
        const service = await client.query(
          `select id from public.services where tenant_id=$1 and id=$2
           and ($3::boolean or (inventory->>'mode' is not null and inventory->>'mode'<>'RESERVATION_GROUP')) for update`,
          [tenantId, serviceId, assetId===null],
        );
        if (!service.rowCount) throw new FlowError('NOT_AVAILABLE');
        if (assetId) {
          const asset = await client.query(
            "select id from public.media_assets where tenant_id=$1 and id=$2 and kind='image' for share",
            [tenantId, assetId],
          );
          if (!asset.rowCount) throw new FlowError('NOT_AVAILABLE');
        }
        const key = [tenantId, serviceId];
        const previous = await client.query(
          'select asset_id from public.media_service_covers where tenant_id=$1 and service_id=$2 for update', key,
        );
        if ((previous.rows[0]?.asset_id ?? null) !== expectedAssetId) throw new FlowError('CONFLICT');
        if (assetId) {
          await client.query(
            `insert into public.media_service_covers (tenant_id, service_id, asset_id) values ($1,$2,$3)
             on conflict (tenant_id, service_id) do update set asset_id=excluded.asset_id`,
            [...key, assetId],
          );
        } else {
          await client.query('delete from public.media_service_covers where tenant_id=$1 and service_id=$2', key);
        }
      }
      if (body.action === 'setCover') {
        await setCover(body);
      } else if (body.action === 'upload') {
        const bytes = decodeImage(body.mimeType, body.contentBase64);
        const id = randomUUID();
        const key = assetStorageKey(tenantId, id, extFor(body.mimeType));
        await store.put(tenantId, key, bytes, {contentType: body.mimeType});
        if (external) {
          hooks.compensate = () => store.delete(tenantId, key);
          hooks.confirmCommit = async () => {
            const live = await liveAsset(client, tenantId, id);
            if (!live) return 'rolled_back';
            return live.storage_key === key ? 'committed' : 'unknown';
          };
        }
        try {
          await client.query(
            `insert into public.media_assets(id, tenant_id, kind, storage_key, mime_type, bytes, alt_text)
             values ($1,$2,$3,$4,$5,$6,$7)`,
            [id, tenantId, kindFor(), key, body.mimeType, bytes.byteLength, body.altText ?? null],
          );
          if (body.cover) await setCover({...body.cover,assetId:id});
        } catch (error) {
          await store.delete(tenantId, key).catch(() => {});
          throw error;
        }
      } else if (body.action === 'replace') {
        const bytes = decodeImage(body.mimeType, body.contentBase64);
        if (external) await lockExternalAsset(client, tenantId, body.assetId, hooks);
        const current = (await client.query('select storage_key, mime_type, bytes, updated_at::text as updated_at from public.media_assets where tenant_id = $1 and id = $2 for update', [tenantId, body.assetId])).rows[0];
        if (!current) throw new FlowError('NOT_AVAILABLE');
        const key = assetStorageKey(tenantId, body.assetId, extFor(body.mimeType));
        const previous = external ? await store.get(tenantId, current.storage_key) : undefined;
        await store.put(tenantId, key, bytes, {contentType: body.mimeType});
        if (external) {
          hooks.confirmCommit = async () => {
            const live = await liveAsset(client, tenantId, body.assetId);
            if (!live) return 'unknown';
            const matchesReplacement = live.storage_key === key && live.mime_type === body.mimeType && Number(live.bytes) === bytes.byteLength;
            const matchesPrevious = live.storage_key === current.storage_key && live.mime_type === current.mime_type && Number(live.bytes) === Number(current.bytes);
            const replacementDiffers = key !== current.storage_key || body.mimeType !== current.mime_type || bytes.byteLength !== Number(current.bytes);
            const stampChanged = mediaStamp(live.updated_at) !== mediaStamp(current.updated_at);
            // Same type and size leave the row looking unchanged unless updated_at moved.
            if (matchesReplacement && (replacementDiffers || stampChanged)) return 'committed';
            if (matchesPrevious && !stampChanged) return 'rolled_back';
            return 'unknown';
          };
          hooks.compensate = async () => {
            let live = current.storage_key;
            try {
              live = await liveStorageKey(client, tenantId, body.assetId) ?? current.storage_key;
            } catch {
              // Commit was not attempted, so a failed read cannot mean this replacement was committed.
              live = current.storage_key;
            }
            if (live !== current.storage_key) return;
            if (previous) await store.put(tenantId, current.storage_key, previous.body, {contentType: previous.contentType});
            if (current.storage_key !== key && live !== key) await store.delete(tenantId, key);
          };
          if (current.storage_key !== key) {
            hooks.afterCommit = async () => {
              const live = await liveStorageKey(client, tenantId, body.assetId);
              if (live !== current.storage_key) await store.delete(tenantId, current.storage_key);
            };
          }
        } else if (current.storage_key !== key) {
          await store.delete(tenantId, current.storage_key);
        }
        await client.query(
          `update public.media_assets set storage_key = $3, mime_type = $4, bytes = $5, updated_at = clock_timestamp()
            where tenant_id = $1 and id = $2`,
          [tenantId, body.assetId, key, body.mimeType, bytes.byteLength],
        );
      } else {
        if (external) await lockExternalAsset(client, tenantId, body.assetId, hooks);
        const current = (await client.query('select storage_key from public.media_assets where tenant_id = $1 and id = $2 for update', [tenantId, body.assetId])).rows[0];
        if (!current) throw new FlowError('NOT_AVAILABLE');
        const linked = await client.query('select 1 from public.media_service_covers where tenant_id=$1 and asset_id=$2 limit 1', [tenantId,body.assetId]);
        if (linked.rowCount) throw new FlowError('CONFLICT');
        if (external) {
          hooks.afterCommit = () => store.delete(tenantId, current.storage_key);
          hooks.confirmCommit = async () => (await liveAsset(client, tenantId, body.assetId)) ? 'rolled_back' : 'committed';
        } else await store.delete(tenantId, current.storage_key);
        await client.query('delete from public.media_assets where tenant_id = $1 and id = $2', [tenantId, body.assetId]);
      }
      return listAssets(client, tenantId);
    }),
  };
}

export function ownerMediaStorageFromEnv(env: Record<string, string | undefined>): MediaStorageProvider | undefined {
  const root = env.MEDIA_STORAGE_DIR;
  if (typeof root === 'string' && root.length > 0) return createPersistentMediaStorageProvider({root});
  return undefined;
}
