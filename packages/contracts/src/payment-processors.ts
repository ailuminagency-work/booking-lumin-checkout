import {z} from 'zod';
import {TenantId} from './tenant';
import {ProviderSettingsStatus} from './provider-settings';

export const ProcessorId=z.enum(['stripe','paypal','airwallex','mercado_pago','mollie']);
export type ProcessorId=z.infer<typeof ProcessorId>;
const revision=z.number().int().nonnegative().safe();
const action=z.enum(['begin','refresh']);
export const ChangeProcessor=z.object({
  id:ProcessorId,revision,action,shareSetup:z.literal(true).optional(),
}).strict().refine(c=>(c.action==='begin'&&c.id==='paypal')===(c.shareSetup===true));
export type ChangeProcessor=z.infer<typeof ChangeProcessor>;

// No provider URL comes from a query string, callback or editable settings field.
export function isProcessorHandoff(id:ProcessorId,raw:string):boolean{
  try{
    const url=new URL(raw);
    if(url.protocol!=='https:'||url.username||url.password||url.hash||url.href!==raw)return false;
    if(id==='stripe')return url.origin==='https://connect.stripe.com'&&/^\/(setup|d|express)\/.+/.test(url.pathname);
    return id==='paypal'&&['https://www.sandbox.paypal.com','https://api-m.sandbox.paypal.com'].includes(url.origin)&&
      url.pathname==='/bizsignup/partner/entry'&&url.searchParams.size===1&&!!url.searchParams.get('referralToken');
  }catch{return false;}
}

const processor=z.object({
  id:ProcessorId,revision,status:ProviderSettingsStatus,actions:z.array(action).max(2),
  checkedAt:z.string().datetime().nullable(),
}).strict().refine(p=>new Set(p.actions).size===p.actions.length&&
  !['CONNECTING','VERIFYING'].includes(p.status)&&
  (['stripe','paypal'].includes(p.id)||(p.status==='NOT_CONNECTED'&&!p.actions.length&&p.revision===0&&p.checkedAt===null))&&
  (p.status!=='CONNECTED'||(p.checkedAt!==null&&Date.parse(p.checkedAt)===p.revision&&p.revision>0&&
    p.actions.includes('refresh')&&!p.actions.includes('begin'))));
export const PaymentProcessors=z.object({
  tenantId:TenantId, mode:z.literal('SANDBOX'),processors:z.array(processor).length(ProcessorId.options.length),
  authorizationUrl:z.string().max(4096).optional(),
}).strict().refine(s=>ProcessorId.options.every(id=>s.processors.some(p=>p.id===id))&&
  (!s.authorizationUrl||s.processors.some(p=>p.status==='AUTHORIZING'&&isProcessorHandoff(p.id,s.authorizationUrl!))));
export type PaymentProcessors=z.infer<typeof PaymentProcessors>;
