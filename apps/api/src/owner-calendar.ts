import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {
  CalendarCheck,CalendarDate,OwnerCalendar,SaveOwnerCalendar,calendarMatches,
  isTourDateClosure,savedCalendarRevision,tourDateClosures,tourDateLimits,
  type CalendarProof,type CalendarSchedule,type InventoryService,
} from '@lumin/contracts';
import {checkCalendarAllocation} from './calendar-allocation';
import {readInventoryState} from './owner-inventory';
import {FlowError} from './repository';

export type OwnerCalendarApi={
  read:(actor:string,tenant:string,date:string|null,days:1|7)=>Promise<OwnerCalendar>;
  write:(actor:string,tenant:string,request:SaveOwnerCalendar,date:string|null,days:1|7)=>Promise<OwnerCalendar>;
  check:(actor:string,tenant:string,query:CalendarCheck)=>Promise<CalendarProof>;
};
const id=z.string().guid().transform(v=>v.toLowerCase());
const args=z.tuple([id,id,CalendarDate.nullable(),z.union([z.literal(1),z.literal(7)])]);

/** Wave 2 defaults prefill an editor only. Missing service policy never
 * becomes operational approval just because the tenant has preferences. */
export function calendarServicePolicy(calendar:OwnerCalendar,service:InventoryService):CalendarSchedule['policy']{
  return calendar.schedules.find(s=>s.scope==='service'&&s.targetId===service.id)?.policy??null;
}

async function snapshot(
  client:PoolClient,actor:string,tenant:string,date:string|null,days:1|7,
  write:SaveOwnerCalendar|null,proof:CalendarCheck|null,
):Promise<OwnerCalendar>{
  const input=args.safeParse([actor,tenant,date,days]);
  if(!input.success)throw new FlowError('INVALID_REQUEST');
  // The final schedule receipt binds the original key and the whole date
  // request. Intermediate closure receipts have already advanced the revision.
  const rpc=write?.action==='schedule'&&write.tourDates?{...write,revision:savedCalendarRevision(write)-1}:write;
  const result=await client.query(
    'select public.owner_calendar($1::uuid,$2::uuid,$3::date,$4::integer,$5::jsonb,$6::jsonb) as state',
    [...input.data,rpc?JSON.stringify(rpc):null,proof?JSON.stringify(proof):null]);
  const raw=result.rows[0]?.state;
  if(result.rows.length!==1||!raw)throw new FlowError('INTERNAL_ERROR');
  const tenantId=input.data[1];
  const inventory=readInventoryState(raw.inventory,tenantId);
  const state=OwnerCalendar.parse({...raw,inventory});
  if(state.tenantId!==tenantId||state.days!==days||(date!==null&&state.date!==date)||
     (write&&!calendarMatches(state,write)))throw new FlowError('INTERNAL_ERROR');
  return state;
}

/** Call after BEGIN as the server role, before allocating anything. SQL
 * verifies the caller and takes the same tenant lock as setup and inventory.
 * For a proof the returned events cover the FULL padded candidate interval,
 * including long rentals. This internal projection never leaves the server. */
export function readCalendarSnapshot(
  client:PoolClient,actor:string,tenant:string,date:string|null=null,days:1|7=7,proof?:CalendarCheck,
):Promise<OwnerCalendar>{
  const parsed=proof===undefined?null:CalendarCheck.safeParse(proof);
  if(parsed&&!parsed.success)throw new FlowError('INVALID_REQUEST');
  return snapshot(client,actor,tenant,date,days,null,parsed?.data??null);
}

export function createOwnerCalendarApi(pool:Pool):OwnerCalendarApi{
  async function transaction<T>(work:(client:PoolClient)=>Promise<T>,retry=true):Promise<T>{
    const client=await pool.connect();
    let broken=false;
    try{
      await client.query('begin isolation level read committed');
      await client.query("set local statement_timeout='5s'");
      await client.query("set local lock_timeout='3s'");
      await client.query('set local role service_role');
      const value=await work(client);
      await client.query('commit');
      return value;
    }catch(error){
      try{await client.query('rollback');}catch{broken=true;}
      if(error instanceof FlowError)throw error;
      const code=(error as {code?:string})?.code;
      if(!broken&&retry&&(code==='55P03'||code==='40P01'))return transaction(work,false);
      throw new FlowError(code==='42501'?'FORBIDDEN':code==='P0002'?'NOT_AVAILABLE':
        ['22023','22003','22007','22008','23514','22P02','22P05'].includes(code??'')?'INVALID_REQUEST':
        ['23505','40001','23P01'].includes(code??'')?'CONFLICT':'INTERNAL_ERROR');
    }finally{client.release(broken);}
  }
  return {
    read:(actor,tenant,date,days)=>transaction(c=>readCalendarSnapshot(c,actor,tenant,date,days)),
    write:async(actor,tenant,input,date,days)=>{
      const request=SaveOwnerCalendar.safeParse(input);
      if(!request.success)throw new FlowError('INVALID_REQUEST');
      return transaction(async c=>{
        const body=request.data;
        const apply=(change:SaveOwnerCalendar)=>snapshot(c,actor,tenant,date,days,change,null);
        if(body.action==='remove'){
          const current=await readCalendarSnapshot(c,actor,tenant,date,days);
          if(current.blocks.some(b=>b.id===body.blockId&&isTourDateClosure(b)))throw new FlowError('INVALID_REQUEST');
        }
        if(body.action!=='schedule'||!body.tourDates)return apply(body);
        const current=await readCalendarSnapshot(c,actor,tenant,date,days);
        // On retry, ask SQL to verify the actor and the original request hash.
        if(current.lastMutationId===body.idempotencyKey&&calendarMatches(current,body))return apply(body);
        if(current.revision!==body.revision||current.inventory.revision!==body.inventoryRevision||
           current.timezone!==body.timezone)throw new FlowError('CONFLICT');
        const target=body.schedule.targetId!,{previous,next}=body.tourDates;
        const service=current.inventory.services.find(s=>s.id===target);
        if(!service||next&&service.mode!=='SCHEDULED_CAPACITY'&&service.mode!=='EXCLUSIVE_RESOURCE_SLOT')
          throw new FlowError('INVALID_REQUEST');
        const prior=tourDateLimits(current.blocks,target);
        if(prior.length!==(previous?.length??0)||prior.some((b,i)=>b.id!==previous?.[i]))throw new FlowError('CONFLICT');
        if(next){
          const clock=new Intl.DateTimeFormat('en-GB',{timeZone:current.timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
          if([next.start,next.end].some(t=>clock.format(Date.parse(t))!=='00:00')||
            Date.parse(next.end)-Date.parse(next.start)<service.durationMinutes*60000)throw new FlowError('INVALID_REQUEST');
        }
        // Every change uses the existing membership, commitment, audit and
        // readback checks. A conflict on either side rolls back the full edit.
        let revision=body.revision;
        const step=()=>({revision:revision++,inventoryRevision:body.inventoryRevision,timezone:body.timezone,idempotencyKey:randomUUID()});
        for(const blockId of previous??[])await apply({...step(),action:'remove',blockId});
        if(next)for(const block of tourDateClosures(target,next))await apply({...step(),action:'block',block});
        return apply(body);
      });
    },
    check:async(actor,tenant,input)=>{
      const request=CalendarCheck.safeParse(input);
      if(!request.success)throw new FlowError('INVALID_REQUEST');
      return transaction(async c=>checkCalendarAllocation(
        await readCalendarSnapshot(c,actor,tenant,null,7,request.data),
        request.data,
      ));
    },
  };
}
