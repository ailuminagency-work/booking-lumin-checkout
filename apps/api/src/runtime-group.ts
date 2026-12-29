import {createHash,randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {z} from 'zod';
import {BookingRequest,WebsiteOrigin,type BookingState,type BookingCommand} from '@lumin/workflow';
import {runtimeCommands,runtimeTransaction} from './customer-runtime';
import {RuntimeProblem} from './runtime-configuration';

// Internal only. Wave 3 group outlines are still unpublished. The future
// package definition must supply every required leg and the reviewed total.
// Only the synchronous, transactional simulator supports atomic settlement.
const id=z.uuid();
const plan=z.strictObject({
  id,tenantId:id,origin:WebsiteOrigin,currency:z.string().regex(/^[A-Z]{3}$/),
  due:z.number().int().positive().safe(),
  legs:z.array(z.strictObject({siteId:id,sessionKey:BookingRequest.shape.sessionKey,quoteId:id,
    customer:z.record(z.string(),z.string())})).min(2).max(12),
});
type Group=z.infer<typeof plan>;
const conflict=():never=>{throw new RuntimeProblem('BOOKING_CONFLICT');};

export async function reserveRuntimeGroup(pool:Pool,checkout:string,siteIds:readonly string[],input:Group){
  const group=plan.parse(input);
  const run=runtimeCommands(checkout,{siteIds});
  const {legs,tenantId,origin}=group;
  if(new Set(legs.map(l=>l.quoteId)).size!==legs.length)return conflict();
  const digest=createHash('sha256').update(JSON.stringify(group,(_k,v)=>
    v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)).digest('hex');
  return runtimeTransaction(pool,async client=>{
    await client.query("select pg_advisory_xact_lock(hashtextextended($1,0))",['group:'+group.id]);
    const receipt=(await client.query('select * from public.website_group_receipts where id=$1',[group.id])).rows[0];
    if(receipt&&(receipt.tenant_id!==tenantId||receipt.digest!==digest))return conflict();
    const refs=legs.map(({siteId,sessionKey,quoteId,customer})=>({
      quoteId,customer,send:(command:BookingCommand)=>run(client,origin,{siteId,sessionKey,command}),
    }));
    const states=async(phase:BookingState['phase'])=>{
      const result:BookingState[]=[];
      for(const {send,quoteId} of refs){
        const s=await send({action:'status'});
        if(s.website.contract.inquiryOnly||s.inquiryReceipt||s.website.contract.tenantId!==tenantId||
          s.quote?.id!==quoteId||s.quote.currency!==group.currency||
          (s.phase!==phase&&!(receipt&&phase==='CONFIRMED'&&s.phase==='COMPLETED')))return conflict();
        result.push(s);
      }
      const due=result.reduce((sum,s)=>sum+s.quote!.due,0);
      if(!Number.isSafeInteger(due)||due!==group.due)throw new RuntimeProblem('PRICE_CHANGED');
      return result;
    };
    if(!receipt){
      // Prove the whole set, then acquire each in the same transaction. Each
      // subsequent occupancy snapshot also sees claims from earlier legs.
      await states('QUOTED');
      for(const {send,quoteId} of refs){
        if((await send({action:'hold',quoteId,idempotencyKey:randomUUID()})).phase!=='HELD')return conflict();
      }
      for(const {send,quoteId,customer} of refs){
        if((await send({action:'customer',quoteId,idempotencyKey:randomUUID(),customer})).phase!=='REVIEW')return conflict();
      }
      const reviewed=await states('REVIEW');
      if(new Set(reviewed.map(({customer:c})=>JSON.stringify([c.name,c.email,c.phone]))).size!==1)return conflict();
      // A single database transaction, itemized payment allocations and one
      // aggregate receipt. No external calls or irreversible side effects.
      for(const {send,quoteId} of refs){
        if((await send({action:'pay',quoteId,idempotencyKey:randomUUID()})).phase!=='PROCESSING')return conflict();
      }
      const confirmed=await states('CONFIRMED');
      const result=await client.query(
        'insert into public.website_group_receipts(id,tenant_id,digest,amount,currency,booking_ids) '+
        'select $1,$2,$3,$4,$5,array_agg(id order by id) from public.bookings where tenant_id=$2 '+
        "and payment_id=any($6::uuid[]) and state='confirmed' having count(*)=$7 returning id",
        [group.id,tenantId,digest,group.due,group.currency,confirmed.map(s=>s.paymentId),legs.length]);
      if(result.rowCount!==1)return conflict();
    }
    const confirmed=await states('CONFIRMED');
    // Each status verifies its own payment. Also reconcile the stored aggregate
    // before acknowledging either a first settlement or an idempotent replay.
    const verified=await client.query(
      'select 1 from public.website_group_receipts r where r.id=$1 and r.tenant_id=$2 '+
      'and r.digest=$3 and r.amount=$4 and r.currency=$5 and r.booking_ids=('+
      'select array_agg(id order by id) from public.bookings where tenant_id=$2 '+
      "and payment_id=any($6::uuid[]) and state in ('confirmed','completed') having count(*)=$7)",
      [group.id,tenantId,digest,group.due,group.currency,confirmed.map(s=>s.paymentId),legs.length]);
    if(verified.rowCount!==1)return conflict();
    return {groupId:group.id,due:group.due,currency:group.currency,references:confirmed.map(s=>s.reference!)};
  });
}
