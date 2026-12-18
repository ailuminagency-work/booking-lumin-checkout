import {PaidJourneyCustomerFieldRecoveryToken} from '@lumin/workflow';

type RecoveryCredential = Readonly<{token: string; expiresAt: string}>;
type StoredRecovery =
  | {state: 'ready'; credential: RecoveryCredential}
  | {state: 'terminal'}
  | {state: 'unavailable'}
  | {state: 'empty'};

const terminalMarker = JSON.stringify({schemaVersion: 1, status: 'unverified'});

export function paymentRecoveryKey(api: string, origin: string, installationId: string) {
  return 'lumin:v9:payment-recovery:' + JSON.stringify([api, origin, installationId]);
}

function validCredential(value: unknown): value is RecoveryCredential & {schemaVersion: 1} {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 3 ||
      !('schemaVersion' in value) || value.schemaVersion !== 1 || !('token' in value) ||
      !('expiresAt' in value) || typeof value.expiresAt !== 'string' || value.expiresAt.length !== 24 ||
      !PaidJourneyCustomerFieldRecoveryToken.safeParse(value.token).success) return false;
  const expiry = Date.parse(value.expiresAt);
  return Number.isFinite(expiry) && new Date(expiry).toISOString() === value.expiresAt && expiry <= Date.now() + 901000;
}

/** Discard expired credentials while retaining a no-repeat marker for this tab. */
export function readStoredPaymentRecovery(key: string): StoredRecovery {
  let raw;
  try {
    raw = sessionStorage.getItem(key);
  } catch {
    return {state: 'unavailable'};
  }
  if (raw === null) return {state: 'empty'};
  if (raw === terminalMarker) return {state: 'terminal'};
  let value: unknown;
  try {
    if (raw.length <= 160) value = JSON.parse(raw);
  } catch { /* An unreadable existing marker is still a fence. */ }
  if (validCredential(value) && Date.parse(value.expiresAt) > Date.now()) {
    return {state: 'ready', credential: {token: value.token, expiresAt: value.expiresAt}};
  }
  try {
    sessionStorage.setItem(key, terminalMarker);
  } catch { /* The original marker still fences a later reload. */ }
  return {state: 'terminal'};
}

/** The writer may proceed only after this exact read-only credential survives a write-read check. */
export function retainPaymentRecovery(key: string, {token, expiresAt}: RecoveryCredential) {
  const record = {schemaVersion: 1 as const, token, expiresAt};
  if (!validCredential(record) || Date.parse(expiresAt) <= Date.now()) return false;
  const serialized = JSON.stringify(record);
  try {
    const existing = sessionStorage.getItem(key);
    if (existing !== null && existing !== serialized) return false;
    sessionStorage.setItem(key, serialized);
    return sessionStorage.getItem(key) === serialized;
  } catch {
    return false;
  }
}