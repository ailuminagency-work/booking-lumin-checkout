import {z} from 'zod';
import {
  OwnerServiceSlotReschedule, OwnerServiceSlotRescheduleReceipt,
  OwnerServiceSlotRescheduleDiscoveryQuery, OwnerServiceSlotRescheduleDiscoveryReceipt,
  ownerServiceRescheduleReadMatches, ownerServiceRescheduleMoveMatches,
} from '@lumin/contracts';

const statuses = {
  INVALID_REQUEST: 400, UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_AVAILABLE: 404,
  CONFLICT: 409, UNSUPPORTED_CONFIG: 422, RATE_LIMITED: 429,
} as const;
type Code = keyof typeof statuses | 'UNVERIFIED';
const rejected = z.object({ok: z.literal(false), code: z.enum(statusesKeys())}).strict();
function statusesKeys(): [keyof typeof statuses, ...(keyof typeof statuses)[]] {
  return Object.keys(statuses) as [keyof typeof statuses, ...(keyof typeof statuses)[]];
}
const uuid = OwnerServiceSlotReschedule.shape.bookingId;

export class OwnerServiceSlotRescheduleError extends Error {
  constructor(readonly code: Code, readonly delivery: 'not_sent' | 'rejected' | 'unverified' = 'not_sent') {
    super(code === 'CONFLICT' ? 'The schedule or availability changed. Check the current booking.'
      : code === 'UNVERIFIED' ? 'The schedule result could not be verified. Check the current booking.'
        : 'The booking schedule could not be checked.');
  }
}

type Request = {tenantId: string; signal?: AbortSignal} & (
  | {query: OwnerServiceSlotRescheduleDiscoveryQuery; body?: never}
  | {body: OwnerServiceSlotReschedule; query?: never}
);
type Response = {status: number; value: unknown};
type Send = (request: Request) => Promise<Response>;

function input<T>(schema: z.ZodType<T>, value: unknown) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new OwnerServiceSlotRescheduleError('INVALID_REQUEST');
  return parsed.data;
}

function response<T>(schema: z.ZodType<T>, raw: Response, expected: (payload: T) => boolean, write: boolean) {
  const failure = rejected.safeParse(raw.value);
  if (failure.success && statuses[failure.data.code] === raw.status) {
    throw new OwnerServiceSlotRescheduleError(failure.data.code, 'rejected');
  }
  const parsed = z.object({ok: z.literal(true), data: schema}).strict().safeParse(raw.value);
  if (raw.status !== 200 || !parsed.success || !expected(parsed.data.data)) {
    throw new OwnerServiceSlotRescheduleError('UNVERIFIED', write ? 'unverified' : 'not_sent');
  }
  return parsed.data.data;
}

export function createOwnerServiceRescheduleOperations(send: Send) {
  return {
    async readOwnerServiceReschedule(tenantId: string, value: OwnerServiceSlotRescheduleDiscoveryQuery, signal?: AbortSignal) {
      const tenant = input(uuid, tenantId);
      const query = input(OwnerServiceSlotRescheduleDiscoveryQuery, value);
      const result = await send({tenantId: tenant, query, signal});
      return response(OwnerServiceSlotRescheduleDiscoveryReceipt, result, receipt =>
        ownerServiceRescheduleReadMatches(receipt, tenant, query), false);
    },
    async rescheduleOwnerServiceSlot(tenantId: string, value: OwnerServiceSlotReschedule, signal?: AbortSignal) {
      const tenant = input(uuid, tenantId);
      const body = input(OwnerServiceSlotReschedule, value);
      const result = await send({tenantId: tenant, body, signal});
      return response(OwnerServiceSlotRescheduleReceipt, result, receipt =>
        ownerServiceRescheduleMoveMatches(receipt, tenant, body), true);
    },
  };
}
