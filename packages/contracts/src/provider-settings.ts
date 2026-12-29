import {z} from 'zod';
import {TenantId} from './tenant';

export const ProviderKey=z.enum(['payment','calendar','email','sms']);
export type ProviderKey=z.infer<typeof ProviderKey>;
export const ProviderSettingsStatus=z.enum(['NOT_CONNECTED','CONNECTING','AUTHORIZING','VERIFYING',
  'CONNECTED','DEGRADED','ACTION_REQUIRED','EXPIRED','DISCONNECTED','UNKNOWN']);
export type ProviderSettingsStatus=z.infer<typeof ProviderSettingsStatus>;

export const providerTestCapabilities:Readonly<Record<ProviderKey,readonly string[]>>=Object.freeze({
  payment:Object.freeze(['Test charges','Test payouts']),
  calendar:Object.freeze(['Read events','Write events']),
  email:Object.freeze(['Test email delivery']),
  sms:Object.freeze(['Test SMS delivery']),
});

const stateCode=z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const revision=z.number().int().min(0).max(2147483646);
const base={provider:ProviderKey,revision};
export const ProviderSettingsRequest=z.discriminatedUnion('action',[
  z.object({...base,action:z.literal('begin'),challenge:stateCode}).strict(),
  z.object({...base,action:z.literal('callback'),state:stateCode,
    verifier:z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),decision:z.enum(['approve','deny','close'])}).strict(),
  z.object({...base,action:z.literal('refresh')}).strict(),
  z.object({...base,action:z.literal('disconnect')}).strict(),
]);
export type ProviderSettingsRequest=z.infer<typeof ProviderSettingsRequest>;

const time=z.string().datetime({offset:true});
export const ProviderSettingsItem=z.object({
  ...base,status:ProviderSettingsStatus,
  accountLabel:z.string().regex(/^Test account · [a-f0-9]{6}$/).nullable(),
  checkedAt:time.nullable(),expiresAt:time.nullable(),capabilities:z.array(z.string()).max(2),
}).strict().superRefine((item,ctx)=>{
  const {status,accountLabel,checkedAt,expiresAt,capabilities,provider}=item;
  const expected=providerTestCapabilities[provider];
  const active=status==='CONNECTED'||status==='DEGRADED';
  const pending=status==='AUTHORIZING'||status==='EXPIRED';
  if(status==='CONNECTING'||status==='VERIFYING'||pending!==!!expiresAt
    ||(active&&(!accountLabel||!checkedAt))||(status==='CONNECTED'&&capabilities.length!==expected.length)
    ||(!active&&capabilities.length!==0)||capabilities.some((v,i)=>expected[i]!==v)
    ||(status==='DEGRADED'&&capabilities.length>=expected.length)
    ||((status==='DISCONNECTED'||status==='NOT_CONNECTED')&&accountLabel!==null)
    ||(item.revision===0&&(status!=='NOT_CONNECTED'||checkedAt!==null))){
    ctx.addIssue({code:'custom',message:'Invalid provider verification receipt.'});
  }
});
export type ProviderSettingsItem=z.infer<typeof ProviderSettingsItem>;

export const ProviderSettingsState=z.object({
  tenantId:TenantId,mode:z.literal('TEST'),connections:z.array(ProviderSettingsItem).length(4),
  // Only the begin response contains an opaque single-use nonce. No verifier,
  // account ID, provider credential, or redirect URL crosses this boundary.
  intent:z.object({provider:ProviderKey,state:stateCode,expiresAt:time}).strict().nullable(),
}).strict().refine(s=>ProviderKey.options.every(key=>s.connections.some(c=>c.provider===key))
  &&(!s.intent||s.connections.some(c=>c.provider===s.intent!.provider&&c.status==='AUTHORIZING'
    &&c.expiresAt===s.intent!.expiresAt)));
export type ProviderSettingsState=z.infer<typeof ProviderSettingsState>;
