import {
  PaymentConnectionHealth,PaymentConnectionReason,PaymentConnectionStatus,ProviderAccountId,
  derivePaymentConnectionHealth,
} from '@lumin/contracts';
import {z} from 'zod';

const Connection = z.strictObject({
  provider:z.string().min(1).max(60),
  status:PaymentConnectionStatus,
  health:PaymentConnectionHealth,
  accountId:ProviderAccountId.nullable(),
  chargesEnabled:z.boolean(),
  payoutsEnabled:z.boolean(),
  onboardingComplete:z.boolean(),
  blockedReason:PaymentConnectionReason.nullable(),
  lastObservedAt:z.iso.datetime({offset:true}).nullable(),
});
const Row = Connection.omit({accountId:true});
export const PaymentConnectionEvidence = z.strictObject({
  schemaVersion:z.literal(1),tenantId:z.string().guid(),connections:z.array(Row).max(50),
});
export type PaymentConnectionEvidence = z.infer<typeof PaymentConnectionEvidence>;

const Reply = z.strictObject({
  ok:z.literal(true),
  data:z.strictObject({
    schemaVersion:z.literal(1),tenantId:z.string().guid(),connections:z.array(Connection).max(50),
  }),
});

export class PaymentConnectionEvidenceError extends Error {
  constructor(readonly code:'AUTH_REQUIRED'|'UNSUPPORTED_CONFIG'|'TIMEOUT'|'NOT_AVAILABLE'|'UNVERIFIED') {
    super('The saved payment connection could not be checked.');
  }
}

export function parsePaymentConnectionEvidence(value:unknown,tenantId:string):PaymentConnectionEvidence {
  const parsed=Reply.safeParse(value);
  if(!parsed.success||parsed.data.data.tenantId!==tenantId)throw new PaymentConnectionEvidenceError('UNVERIFIED');
  const {connections}=parsed.data.data;
  const seen=new Set<string>();
  const visible=[];
  for(const item of connections){
    const {accountId:_,...facts}=item;
    if(seen.has(facts.provider)||derivePaymentConnectionHealth(facts)!==facts.health)throw new PaymentConnectionEvidenceError('UNVERIFIED');
    seen.add(facts.provider);
    visible.push(facts);
  }
  return {schemaVersion:1,tenantId,connections:visible};
}
