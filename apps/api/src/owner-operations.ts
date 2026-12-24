import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {
  MovePreview,OwnerOperations,PreviewOwnerMove,SaveOwnerOperation,operationMatches,ownerCommandBytes,
  PriceBreakdown,type OperationAction,type OperationBooking,type OwnerCalendar,
} from '@lumin/contracts';
import {JourneyContract,WebsiteOrigin,type BookingState} from '@lumin/workflow';
import {readCalendarSnapshot} from './owner-calendar';
import {configure,RuntimeProblem} from './runtime-configuration';
import {FlowError} from './repository';

export type OwnerOperationsApi={
  read:(actor:string,tenant:string,receipt?:string)=>Promise<OwnerOperations>;
  preview:(actor:string,tenant:string,input:PreviewOwnerMove)=>Promise<MovePreview>;
  write:(actor:string,tenant:string,input:SaveOwnerOperation)=>Promise<OwnerOperations>;
};
const conflict=():never=>{throw new FlowError('CONFLICT');};
const invalid=():never=>{throw new FlowError('INVALID_REQUEST');};
const timestamp=(value:string)=>new Date(value).toISOString();
const time=(value:string|null)=>value?timestamp(value):null;
const isoDay=(date:string,timezone:string)=>new Intl.DateTimeFormat('sv-SE',{timeZone:timezone}).format(new Date(date));

// All reads go through the tenant and owner check, even duplicate requests.
// The advisory lock precedes the tenant row lock, as in website_booking_scope.
async function transaction<T>(pool:Pool,actor:string,tenant:string,booking:string|null,work:(client:PoolClient)=>Promise<T>){
  const client=await pool.connect();
  let broken=false;
  try{
    await client.query("begin;set local role service_role;set local statement_timeout='6s';set local lock_timeout='3s'");
    await client.query('select public.owner_operation_scope($1,$2,$3)',[actor,tenant,booking]);
    const value=await work(client);
    await client.query('commit');
    return value;
  }catch(error){
    try{await client.query('rollback');}catch{broken=true;}
    if(error instanceof FlowError)throw error;
    const code=(error as {code?:string}).code??'';
    throw new FlowError(code==='42501'?'FORBIDDEN':code==='P0002'?'NOT_AVAILABLE':
      ['22023','22003','22007','22008','23514','22P02','22P05'].includes(code)?'INVALID_REQUEST':
      ['23505','40001','23P01','40P01','55P03'].includes(code)?'CONFLICT':'INTERNAL_ERROR');
  }finally{client.release(broken);}
}

type Assignment={start:string;end:string;resourceId:string|null};
type RecordRow={
  id:string;reference:string;state:OperationBooking['state'];slot_start:string;slot_end:string;grouped:boolean;
  customer_id:string;service_id:string;resource_id:string|null;payment_id:string;payment_state:string;provider:string;
  currency:string;amount:number;version_id:string;quote_id:string;units:number;revision:number;phase:OperationBooking['phase'];
  customer_snapshot:BookingState['customer'];answers_snapshot:BookingState['answers'];contract:JourneyContract;
  pricing:PriceBreakdown;history:Array<{at:string;action:string;note:string|null;previous:Assignment|null;next:Assignment|null}>;
  pickup_at:string|null;return_at:string|null;
  start_odometer:number|null;end_odometer:number|null;maintenance_at:number|null;maintenance_due:boolean;turnaround_until:string|null;
};
function allowed(row:RecordRow,calendar:OwnerCalendar,periods:number){
  const actions:OperationAction[]=['note'];
  if(row.state!=='confirmed')return actions;
  const service=calendar.inventory.services.find(s=>s.id===row.service_id);
  const {phase,contract:{mode}}=row;
  const now=Date.parse(calendar.now);
  if(now<Date.parse(row.slot_start)){
    if(phase==='UPCOMING'&&!row.grouped){
      actions.push('cancel');
      if(service?.active&&service.mode===mode){
        actions.push('reschedule');
        if(service.rental&&periods<service.rental.maxPeriods)actions.push('extend');
      }
    }
  }else if(phase==='UPCOMING'){
    switch(mode){
      case 'TIME_SLOT_SERVICE':actions.push('dispatch','arrive');break;
      case 'CONFIGURABLE_PACKAGE':actions.push(row.answers_snapshot.location==='mobile'?'dispatch':'arrive');break;
      case 'EXCLUSIVE_RESOURCE_SLOT':case 'SCHEDULED_CAPACITY':actions.push('checkIn');break;
      case 'DATE_RANGE_RESOURCE':{
        const unit=calendar.inventory.resources.find(r=>r.id===row.resource_id);
        if(now<Date.parse(row.slot_end)&&unit?.active&&!unit.maintenance)actions.push(unit.vehicle?'pickup':'checkIn');
        break;
      }
    }
  }else if(phase==='IN_USE')actions.push('return');
  else if(phase==='ARRIVED')actions.push('start');
  else if(phase==='DISPATCHED')actions.push('arrive','start');
  else if(phase==='IN_SERVICE'||phase==='CHECKED_IN')actions.push('complete');
  return actions;
}

function project(row:RecordRow,calendar:OwnerCalendar):OperationBooking{
  const contract=JourneyContract.parse(row.contract);
  const pricing=PriceBreakdown.parse(row.pricing);
  if(contract.tenantId!==calendar.tenantId||contract.serviceId!==row.service_id||row.currency!==pricing.total.currency||
    row.amount!==pricing.total.amount+pricing.deposit.amount)throw new FlowError('INTERNAL_ERROR');
  const {inventory}=calendar,service=inventory.services.find(s=>s.id===row.service_id);
  const unit=inventory.resources.find(r=>r.id===row.resource_id);
  const {name,email,phone,...extra}=row.customer_snapshot;
  if(!name||!email)throw new FlowError('INTERNAL_ERROR');
  const answers=Object.entries({...row.answers_snapshot,...extra}).flatMap(([key,answer])=>{
    if(['date','return_date','periods'].includes(key))return [];
    const step=contract.steps.find(s=>s.id===key);
    const value=(Array.isArray(answer)?answer:[answer]).map(id=>step?.choices.find(c=>c.id===id)?.label??String(id)).join(', ');
    return value?[{label:step?.label??key,value}]:[];
  });
  const start=timestamp(row.slot_start),end=timestamp(row.slot_end),periodMinutes=contract.periodMinutes;
  const periods=periodMinutes?(Date.parse(end)-Date.parse(start))/60000/periodMinutes:1;
  const address=row.answers_snapshot.mobile_address;
  const pickup=contract.steps.find(s=>s.kind==='pickup_location')?.choices.find(c=>c.id===row.answers_snapshot.pickup_location);
  const location=typeof address==='string'?address:inventory.locations.find(l=>l.id===row.answers_snapshot.pickup_location)?.name??pickup?.label??inventory.locations.find(l=>l.id===service?.locationId)?.name??'';
  const quantity=row.answers_snapshot.guests;
  const assignment=(value:Assignment)=>({start:timestamp(value.start),end:timestamp(value.end),
    resource:inventory.resources.find(r=>r.id===value.resourceId)?.name??null});
  return {
    id:row.id,reference:row.reference,revision:row.revision,state:row.state,phase:row.phase,
    actions:allowed(row,calendar,periods),customerId:row.customer_id,customer:{name,email,phone:phone??null},
    serviceId:contract.serviceId,serviceName:contract.serviceName,mode:contract.mode,start,end,location,
    resourceId:row.resource_id,resourceName:unit?.name??null,
    category:inventory.categories.find(c=>c.id===(unit?.categoryId??contract.categoryId))?.name??null,
    quantity:typeof quantity==='number'?quantity:row.units,answers,pricing,paymentState:row.payment_state,
    paymentId:row.payment_id,provider:row.provider,paid:row.amount,quoteId:row.quote_id,versionId:row.version_id,
    pickupAt:time(row.pickup_at),returnAt:time(row.return_at),startOdometer:row.start_odometer,
    endOdometer:row.end_odometer,odometer:unit?.vehicle?.odometer??null,maintenanceAt:row.maintenance_at,
    maintenanceDue:row.maintenance_due,turnaroundUntil:time(row.turnaround_until),
    periods,periodMinutes,maxPeriods:contract.maxPeriods??1,
    history:row.history.map(({at,action,note,previous,next})=>({at:timestamp(at),action,note,
      ...(previous&&next?{previous:assignment(previous),next:assignment(next)}:{})})),
  };
}
async function snapshot(c:PoolClient,actor:string,tenant:string,key?:string){
  const calendar=await readCalendarSnapshot(c,actor,tenant,null,1);
  const {bookings,websites,customers}= (await c.query('select public.owner_operations_snapshot($1,$2) as data',
    [actor,tenant])).rows[0].data as {bookings:RecordRow[];websites:Record<string,string>;customers:OwnerOperations['customers']};
  const leads=(await c.query(`select id,revision,name,email,phone,state,service_id "serviceId",
    requested_date::text "requestedDate",notes,created_at "createdAt",booking_id "bookingId",customer_id "customerId"
    from lumin.owner_leads where tenant_id=$1 order by created_at desc,id`,[tenant])).rows.map(l=>({...l,createdAt:timestamp(l.createdAt)}));
  const receipt=key?(await c.query(`select mutation_id "idempotencyKey",object_id "objectId",revision,action,request_digest digest
    from lumin.operation_receipts where tenant_id=$1 and actor_id=$2 and mutation_id=$3`,[tenant,actor,key])).rows[0]:null;
  const projected=bookings.map(row=>project(row,calendar));
  // An overdue unit can strand a later reservation even after its pickup
  // window begins. The owner can explicitly cancel the unstarted booking.
  for(const rental of projected.filter(b=>b.resourceId&&(b.phase==='IN_USE'||
    b.phase==='CHECKED_IN'&&b.mode==='DATE_RANGE_RESOURCE'))){
    const later=projected.filter(b=>b.resourceId===rental.resourceId&&b.state==='confirmed'&&
      b.phase==='UPCOMING'&&b.start>rental.start).sort((a,b)=>a.start.localeCompare(b.start));
    if(later[0])rental.nextReference=later[0].reference;
    for(const b of later){
      if(Date.parse(b.start)>Date.parse(calendar.now))continue;
      b.blockedBy=rental.reference;
      b.actions=bookings.find(row=>row.id===b.id)?.grouped?['note']:['note','cancel','reschedule'];
    }
  }
  const view=OwnerOperations.parse({
    tenantId:tenant,timezone:calendar.timezone,now:timestamp(calendar.now),leads,receipt:receipt??null,
    customers:customers.map(customer=>({...customer,earlier:customer.earlier?.map(b=>({
      ...b,start:timestamp(b.start),end:timestamp(b.end),
    }))})),
    bookings:projected,
    services:calendar.inventory.services.map(({id,name,active})=>({
      id,name,active,website:WebsiteOrigin.safeParse(websites[id]).data??null,
    })),
  });
  return {view,bookings};
}

type Snapshot=Awaited<ReturnType<typeof snapshot>>;
async function preview(c:PoolClient,actor:string,current:Snapshot,input:PreviewOwnerMove):Promise<MovePreview>{
  const {view}=current;
  const b=view.bookings.find(b=>b.id===input.bookingId)??conflict();
  if(b.revision!==input.revision||!b.actions.includes(input.action))return conflict();
  const row=current.bookings.find(row=>row.id===b.id)??conflict();
  const extending=input.action==='extend';
  const date=input.date??isoDay(b.start,view.timezone),periods=input.periods??b.periods;
  if(extending&&(periods<=b.periods||periods>b.maxPeriods))return invalid();
  const answers:BookingState['answers']={...row.answers_snapshot,date};
  if(b.periodMinutes){
    if(b.periodMinutes%1440)answers.periods=periods;
    else answers.return_date=new Date(Date.parse(date)+periods*b.periodMinutes*60000).toISOString().slice(0,10);
  }
  // Proof projection includes padded occupancy over the full proposed rental.
  // The old allocation remains locked and intact until the new one commits.
  const calendar=await readCalendarSnapshot(c,actor,view.tenantId,date,1,{
    serviceId:b.serviceId,resourceId:extending?b.resourceId:null,start:date+'T12:00:00.000Z',
    quantity:b.quantity,periods,
  });
  calendar.events=calendar.events.filter(e=>e.bookingId!==b.id);
  const base={tenantId:view.tenantId,bookingId:b.id,revision:b.revision,currency:b.pricing.total.currency,due:0,options:[]};
  const service=calendar.inventory.services.find(s=>s.id===b.serviceId);
  if(!service||service.mode!==b.mode||service.rental?.periodMinutes!==(b.periodMinutes??undefined)||
    calendar.timezone!==row.contract.timezone||b.paymentState!=='succeeded')return {...base,issue:'CONFLICT'};
  try{
    const config=configure(calendar,row.contract,answers),options:MovePreview['options']=[];
    for(const o of config.options()){
      if(extending?(o.start!==b.start||o.resourceId!==b.resourceId):
        (o.start===b.start&&o.resourceId===b.resourceId||Date.parse(o.end)-Date.parse(o.start)!==Date.parse(b.end)-Date.parse(b.start)))continue;
      const {match}=config.prove(o);
      options.push({start:o.start,end:o.end,resourceName:o.resourceName||null,resourceId:o.resourceId,
        occupiedStart:match.occupiedStart,occupiedEnd:match.occupiedEnd});
      // Every proof looks at the whole calendar. For a large fleet that is a second in all, in which customers would wait.
      if(options.length%50===0)await new Promise(resolve=>setImmediate(resolve));
    }
    if(!options.length)return {...base,issue:'CONFLICT'};
    if(config.amounts.currency!==base.currency)return {...base,issue:'PRICE_CHANGED'};
    if(extending&&config.amounts.due>b.paid)return {...base,issue:'PAYMENT_REQUIRED',due:config.amounts.due-b.paid};
    if(!equal(config.pricing,b.pricing))return {...base,issue:'PRICE_CHANGED'};
    return MovePreview.parse({...base,options,issue:null});
  }catch(error){
    if(error instanceof RuntimeProblem)return {...base,issue:'CONFLICT'};
    throw error;
  }
}

type LeadInput=Extract<SaveOwnerOperation,{leadId:string}|{action:'createLead'}>;
async function mutateLead(c:PoolClient,view:OwnerOperations,input:LeadInput):Promise<string>{
  if(input.action==='createLead'){
    if(!view.services.some(s=>s.id===input.serviceId&&s.active))return invalid();
    const created=await c.query(`insert into lumin.owner_leads(tenant_id,name,email,phone,service_id,requested_date,notes)
      values($1,$2,lower($3),$4,$5,$6,$7) returning id`,[view.tenantId,input.name,input.email,input.phone,
      input.serviceId,input.requestedDate,input.notes]);
    return created.rows[0].id;
  }
  const lead=view.leads.find(l=>l.id===input.leadId&&l.revision===input.revision)??conflict();
  if(!['NEW','CONTACTED'].includes(lead.state)||input.action==='contactLead'&&lead.state!=='NEW')return conflict();
  const booking=input.action==='convertLead'?view.bookings.find(b=>b.id===input.bookingId&&
    ['confirmed','completed'].includes(b.state)&&b.serviceId===lead.serviceId&&b.customer.email.toLowerCase()===lead.email):null;
  if(input.action==='convertLead'&&!booking)return conflict();
  const updated=await c.query(`update lumin.owner_leads set revision=revision+1,state=$4,booking_id=$5,customer_id=$6
    where tenant_id=$1 and id=$2 and revision=$3`,[view.tenantId,lead.id,lead.revision,
    booking?'CONVERTED':input.action==='contactLead'?'CONTACTED':'CLOSED',booking?.id,booking?.customerId]);
  if(updated.rowCount!==1)return conflict();
  return lead.id;
}

export function createOwnerOperationsApi(pool:Pool):OwnerOperationsApi{
  return {
    read:(actor,tenant,key)=>transaction(pool,actor,tenant,null,async c=>(await snapshot(c,actor,tenant,key)).view),
    preview:(actor,tenant,request)=>{
      const parsed=PreviewOwnerMove.safeParse(request);
      if(!parsed.success)return invalid();
      return transaction(pool,actor,tenant,request.bookingId,async c=>preview(c,actor,await snapshot(c,actor,tenant),parsed.data));
    },
    write:async(actor,tenant,request)=>{
      const parsed=SaveOwnerOperation.safeParse(request);
      if(!parsed.success)return invalid();
      const input=parsed.data,key=input.idempotencyKey;
      const digest=createHash('sha256').update(ownerCommandBytes(input)).digest('hex');
      return transaction(pool,actor,tenant,'bookingId' in input?input.bookingId:null,async c=>{
        const current=await snapshot(c,actor,tenant,key);
        const {view}=current;
        if(view.receipt){
          if(view.receipt.digest!==digest)return conflict();
          return view;
        }
        let objectId:string;
        if(input.action==='createLead'||'leadId' in input)objectId=await mutateLead(c,view,input);
        else{
          const b=view.bookings.find(b=>b.id===input.bookingId)??conflict();
          if(b.revision!==input.revision||!b.actions.includes(input.action))return conflict();
          objectId=b.id;
          let command:unknown=input;
          if('option' in input){
            const result=await preview(c,actor,current,input);
            const selected=result.options.find(o=>equal(o,input.option));
            if(result.issue||!selected)return conflict();
            command={action:input.action,...selected};
          }
          await c.query('select public.apply_owner_fulfillment($1,$2,$3,$4,$5)',[actor,tenant,b.id,b.revision,command]);
        }
        await c.query(`insert into lumin.operation_receipts(tenant_id,actor_id,mutation_id,request_digest,action,object_id,revision)
          values($1,$2,$3,$4,$5,$6,$7)`,[tenant,actor,key,digest,input.action,objectId,'revision' in input?input.revision+1:0]);
        const fresh=(await snapshot(c,actor,tenant,key)).view;
        if(!operationMatches(fresh,input,digest))throw new FlowError('INTERNAL_ERROR');
        return fresh;
      });
    },
  };
}
