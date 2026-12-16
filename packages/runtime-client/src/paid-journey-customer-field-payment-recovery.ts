import {
  PaidJourneyCustomerFieldPaymentRecoveryReceipt,
  PaidJourneyCustomerFieldPaymentStatus,
  PaidJourneyCustomerFieldRecoveryToken,
  PreparePaidJourneyCustomerFieldPaymentRecovery,
} from '@lumin/workflow';

type RecoveryScope = Readonly<{installationId: string; origin: string; signal?: AbortSignal}>;
export type PaidJourneyCustomerFieldPaymentRecoveryPrepare = RecoveryScope & Readonly<{
  sessionToken: string;
  sessionExpiresAt: string;
  recoveryDigest: string;
}>;
export type PaidJourneyCustomerFieldPaymentRecoveryRead = RecoveryScope & Readonly<{
  recoveryToken: string;
  expiresAt: string;
}>;
export type PaidJourneyCustomerFieldPaymentRecoveryCredential = Readonly<{
  recoveryToken: string;
  recoveryDigest: string;
}>;

const sessionToken = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const sessionExpiry = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(?:Z|[+-]\d{2}:\d{2})$/;
const {expiresAt: CanonicalExpiry, installationId: Installation} = PaidJourneyCustomerFieldPaymentRecoveryReceipt.shape;

function unverified() {
  return new Error('Test payment recovery could not be verified.');
}

function requireHttpsOrigin(origin: string) {
  try {
    const url = new URL(origin);
    if (url.protocol === 'https:' && url.origin === origin && origin.length <= 2048 && !origin.includes('*')) return;
  } catch {
    // Reject non-origins without exposing the supplied configuration.
  }
  throw unverified();
}

function requireLive(deadline: number, signal?: AbortSignal) {
  const now = Date.now();
  if ((signal !== undefined && !(signal instanceof AbortSignal)) || signal?.aborted ||
      !Number.isFinite(deadline) || deadline <= now || deadline > now + 901_000) {
    throw unverified();
  }
}

function originalSessionDeadline(value: string) {
  if (typeof value !== 'string') throw unverified();
  const parts = sessionExpiry.exec(value);
  if (!parts) throw unverified();
  // Validate the original calendar components even when the canonical session
  // arrived with a numeric offset or sub-millisecond PostgreSQL precision.
  const wallTime = parts[1] + '.' + (parts[2] ?? '').padEnd(3, '0').slice(0, 3) + 'Z';
  if (!CanonicalExpiry.safeParse(wallTime).success) throw unverified();
  return Date.parse(value);
}

function responseData(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Reflect.ownKeys(value).length !== 2 || !Object.hasOwn(value, 'ok') || !Object.hasOwn(value, 'data')) throw unverified();
  const envelope = value as {ok: unknown; data: unknown};
  if (envelope.ok !== true) throw unverified();
  return envelope.data;
}

/** Mint once for a retained attempt; preparation retries must reuse its digest. */
export async function createPaidJourneyCustomerFieldPaymentRecoveryCredential(
  signal?: AbortSignal,
): Promise<PaidJourneyCustomerFieldPaymentRecoveryCredential> {
  if ((signal !== undefined && !(signal instanceof AbortSignal)) || signal?.aborted) throw unverified();
  try {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
    const recoveryToken = 'v9r_' + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(recoveryToken));
    if (signal?.aborted || !PaidJourneyCustomerFieldRecoveryToken.safeParse(recoveryToken).success) throw unverified();
    return Object.freeze({
      recoveryToken,
      recoveryDigest: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join(''),
    });
  } catch {
    throw unverified();
  }
}

/** Scoped transport only; the runtime entry point owns session and attempt lifecycles. */
export function createPaidJourneyCustomerFieldPaymentRecoveryTransport(apiOrigin: string, transport: typeof fetch) {
  requireHttpsOrigin(apiOrigin);

  async function request(
    {installationId, origin, signal}: RecoveryScope,
    credential: string,
    deadline: number,
    body?: {recoveryDigest: string},
  ): Promise<unknown> {
    requireHttpsOrigin(origin);
    if (!Installation.safeParse(installationId).success) throw unverified();
    requireLive(deadline, signal);
    try {
      const path = '/api/public/paid-journey-customer-field-installations/' + installationId + '/payment-recovery';
      const response = await transport(apiOrigin + path, {
        method: body ? 'POST' : 'GET',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        headers: {
          Origin: origin,
          Authorization: `Bearer ${credential}`,
          ...(body ? {'Content-Type': 'application/json'} : {}),
        },
        ...(body ? {body: JSON.stringify(body)} : {}),
        ...(signal ? {signal} : {}),
      });
      requireLive(deadline, signal);
      if (response.status !== 200 || response.redirected) throw unverified();
      const payload: unknown = await response.json();
      requireLive(deadline, signal);
      return responseData(payload);
    } catch {
      throw unverified();
    }
  }

  return Object.freeze({
    async prepare({
      installationId, origin, signal, sessionToken: issuedToken, sessionExpiresAt, recoveryDigest,
    }: PaidJourneyCustomerFieldPaymentRecoveryPrepare): Promise<PaidJourneyCustomerFieldPaymentRecoveryReceipt> {
      const body = PreparePaidJourneyCustomerFieldPaymentRecovery.safeParse({recoveryDigest});
      if (!body.success || typeof issuedToken !== 'string' || !sessionToken.test(issuedToken)) throw unverified();
      const deadline = originalSessionDeadline(sessionExpiresAt);
      const data = PaidJourneyCustomerFieldPaymentRecoveryReceipt.safeParse(
        await request({installationId, origin, signal}, issuedToken, deadline, body.data),
      );
      requireLive(deadline, signal);
      if (!data.success || data.data.installationId !== installationId || Date.parse(data.data.expiresAt) !== deadline) throw unverified();
      return Object.freeze(data.data);
    },
    async read({
      installationId, origin, signal, recoveryToken, expiresAt,
    }: PaidJourneyCustomerFieldPaymentRecoveryRead): Promise<PaidJourneyCustomerFieldPaymentStatus> {
      if (!PaidJourneyCustomerFieldRecoveryToken.safeParse(recoveryToken).success || !CanonicalExpiry.safeParse(expiresAt).success) throw unverified();
      const deadline = Date.parse(expiresAt);
      const data = PaidJourneyCustomerFieldPaymentStatus.safeParse(await request({installationId, origin, signal}, recoveryToken, deadline));
      requireLive(deadline, signal);
      if (!data.success || (data.data.status === 'confirmed' && data.data.installationId !== installationId)) throw unverified();
      return Object.freeze(data.data);
    },
  });
}
