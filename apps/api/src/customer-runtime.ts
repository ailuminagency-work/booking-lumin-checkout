import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import type {Pool,PoolClient} from 'pg';
import {OwnerCalendar,rentalAgePolicy,toInventoryService,type Selection,type PriceBreakdown} from '@lumin/contracts';
import {createPricingEngine} from '@lumin/core';
import {BookingRequest,BookingState,JourneyDocument,WebsiteSession,WebsiteOrigin,
  type BookingCommand} from '@lumin/workflow';
import {assertLiveCalendarHold,type CalendarHold} from './calendar-allocation';
import {publishedIssues} from './owner-journey';
import {readInventoryState} from './owner-inventory';
import {calendarServicePolicy} from './owner-calendar';
import {FlowError} from './repository';
import {configure,dateValue,RuntimeProblem,validateCustomer} from './runtime-configuration';
import {commitRuntime,expireRuntime,holdRuntime} from './runtime-lifecycle';
import {saveInquiry} from './create-lead';

type Attempt='SUCCEEDED'|'PROCESSING'|'UNKNOWN'|'FAILED'|'ACTION_REQUIRED';
export type RuntimeOptions={siteIds:readonly string[];simulate?:(quoteId:string)=>Attempt};
type Stored=BookingState&{allocation?:CalendarHold;pricing?:PriceBreakdown;selection?:Selection};
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const conflict=():never=>{throw new RuntimeProblem('BOOKING_CONFLICT');};
const pending=(s:Stored)=>['UNKNOWN','PROCESSING','ACTION_REQUIRED'].includes(s.phase);
const digest=(command:BookingCommand)=>hash(JSON.stringify(command,(_k,v)=>
  v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v));
function output({allocation,pricing,selection,...state}:Stored){return BookingState.parse(state);}

export async function runtimeTransaction<T>(pool:Pool,fn:(client:PoolClient)=>Promise<T>){
  const client=await pool.connect();
  let discard=false;
  try{
    await client.query("begin;set local role service_role;set local statement_timeout='8s';set local lock_timeout='5s'");
    const result=await fn(client);
    await client.query('commit');
    return result;
  }catch(e){
    try{await client.query('rollback');}catch{discard=true;}
    if(e instanceof FlowError&&['NOT_AVAILABLE','CONFLICT'].includes(e.code))throw new RuntimeProblem('NOT_AVAILABLE');
    if((e as {code?:string}).code==='42501')throw new FlowError('FORBIDDEN');
    throw e;
  }finally{client.release(discard);}
}

type ScopedCommand=Pick<BookingRequest,'siteId'|'command'>;
async function scope(client:PoolClient,checkout:string,origin:string,request:ScopedCommand,key:string){
  const {siteId,command}=request;
  await client.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['website:'+key]);
  const session=(await client.query('select *,expires_at<=clock_timestamp() as expired from public.website_booking_sessions '+
    'where session_hash=$1 and site_id=$2 for update',[key,siteId])).rows[0];
  const previous:Stored|undefined=session?.record;
  const answers=previous?.quote?previous.answers:'answers' in command?command.answers:{};
  const raw=(await client.query('select public.website_booking_scope($1,$2,$3,$4,$5) as data',
    [siteId,origin,checkout,dateValue(answers.date),null])).rows[0].data;
  if(!raw||session&&session.tenant_id!==raw.tenantId)throw new FlowError('FORBIDDEN');
  if(session?.expired)throw new RuntimeProblem('SESSION_EXPIRED');
  const now=new Date(raw.now).toISOString();
  // Reading a committed receipt is separate from opening a new checkout.
  // A later publication cannot change the version on the customer's receipt.
  if((previous?.phase==='CONFIRMED'||previous?.inquiryReceipt)&&raw.receiptAllowed&&
     session.version_id===previous.website.versionId&&previous.website.contract.serviceId===raw.serviceId&&
     previous.website.contract.tenantId===raw.tenantId&&previous.website.profile.origin===origin&&
     previous.website.siteId===siteId){
    if(previous.inquiryReceipt&&command.action!=='status'&&command.action!=='inquire')
      throw new RuntimeProblem('CAPABILITY_UNSUPPORTED');
    const state={...previous,now};
    output(state);
    return {initial:state,state,calendar:null,contract:previous.website.contract};
  }
  if(previous?.inquiryReceipt)throw new FlowError('FORBIDDEN');
  if(!raw.active||!raw.bound||!raw.document||session&&session.version_id!==raw.website.versionId){
    if(previous&&pending(previous))throw new RuntimeProblem('PAYMENT_UNKNOWN');
    // A price edit invalidates the publication binding as well. Distinguish
    // an obsolete quote from a general website update without selling it.
    if(raw.receiptAllowed&&previous?.selection&&previous.pricing&&!raw.bound){
      const inventory=readInventoryState(raw.calendar.inventory,raw.tenantId);
      const current=inventory.services.find(s=>s.id===raw.serviceId);
      const service=current?.active&&toInventoryService(current,raw.tenantId,inventory.currency);
      if(service){
        let price:PriceBreakdown;
        const promotion=previous.website.contract.promotion;
        try{price=createPricingEngine().price(service,previous.selection,promotion?
          {promotion,departureDate:dateValue(previous.answers.date)??''}:undefined);}
        catch{throw new RuntimeProblem('JOURNEY_UPDATED');}
        if(!equal(price,previous.pricing))throw new RuntimeProblem('PRICE_CHANGED');
      }
    }
    throw new RuntimeProblem('JOURNEY_UPDATED');
  }
  const website=WebsiteSession.parse(raw.website),contract=website.contract;
  if(contract.inquiryOnly?command.action!=='inquire'&&command.action!=='status':command.action==='inquire')
    throw new RuntimeProblem('CAPABILITY_UNSUPPORTED');
  if(!contract.inquiryOnly&&!raw.providerEnabled&&command.action!=='restart'&&
    (command.action!=='status'||previous&&pending(previous)))
    throw new RuntimeProblem(previous&&pending(previous)?'PAYMENT_UNKNOWN':'INTEGRATION_UNAVAILABLE');
  if(website.profile.origin!==origin||website.siteId!==siteId||contract.tenantId!==raw.tenantId||
    contract.serviceId!==raw.serviceId)throw new FlowError('FORBIDDEN');
  const inventory=readInventoryState(raw.calendar.inventory,raw.tenantId);
  const calendar=OwnerCalendar.parse({...raw.calendar,inventory});
  if(publishedIssues(calendar,JourneyDocument.parse(raw.document),contract).length)
    throw new RuntimeProblem('JOURNEY_UPDATED');
  // publishedIssues already verifies the saved contract against this tenant's
  // current inventory. Only the two non-driver profiles omit eligibility.
  const minimumAge=!contract.inquiryOnly&&contract.periodMinutes?rentalAgePolicy(inventory.businessType,raw.setup):null;
  if(minimumAge==='unsupported'||!contract.inquiryOnly&&raw.setup?.paymentPolicy!=='Full payment'&&
      (contract.periodMinutes&&inventory.businessType==='TOURS_EXPERIENCES'||
       ['SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT'].includes(contract.mode)))
    throw new RuntimeProblem('CAPABILITY_UNSUPPORTED');
  const initial:Stored={website,phase:'CONFIGURE',answers:{},options:[],customer:{},quote:null,hold:null,
    minimumAge,paymentId:null,reference:null,now};
  const state=previous?{...previous,website,now}:initial;
  output(state);
  return {initial,state,calendar,contract};
}

async function write(client:PoolClient,key:string,state:Stored){
  output(state);
  const {website}=state;
  const result=await client.query(
    'insert into public.website_booking_sessions as s(session_hash,tenant_id,site_id,version_id,quote_id,booking_id,record) '+
    'values ($1,$2,$3,$4,$5,$6,$7) on conflict(session_hash) do update set record=excluded.record,'+
    'quote_id=excluded.quote_id,booking_id=excluded.booking_id where s.tenant_id=$2 and s.site_id=$3 and s.version_id=$4 '+
    'and s.expires_at>clock_timestamp() returning record',
    [key,website.contract.tenantId,website.siteId,website.versionId,state.quote?.id??null,state.allocation?.bookingId??null,state]);
  if(!result.rows[0]||!equal(result.rows[0].record,JSON.parse(JSON.stringify(state))))conflict();
  return output(result.rows[0].record);
}

// The provider simulator owns a durable outcome independent of application
// commit. A status check can finish an interrupted payment, never start one.
async function reconcile(client:PoolClient,state:Stored,calendar:OwnerCalendar){
  const {quote,allocation,customer,website:{contract}}=state;
  if(!quote||!allocation)return conflict();
  const attempt=(await client.query('select * from public.website_test_attempts where tenant_id=$1 and booking_id=$2 '+
    'and quote_id=$3 for update',[calendar.tenantId,allocation.bookingId,quote.id])).rows[0];
  state.phase='UNKNOWN';
  if(!attempt||attempt.intent_id!=='staging_mock:'+allocation.bookingId||
    Number(attempt.amount)!==quote.due||attempt.currency!==quote.currency)return;
  if(attempt.state==='FAILED'){state.phase='FAILED';return;}
  if(Date.parse(state.now)>=Math.min(Date.parse(quote.expiresAt),Date.parse(allocation.expiresAt)))return;
  if(attempt.state!=='SUCCEEDED'){
    if(['PROCESSING','ACTION_REQUIRED'].includes(attempt.state))state.phase=attempt.state;
    return;
  }
  try{
    verify(state,calendar);
    validateCustomer(contract,state.answers,customer,state.minimumAge);
  }catch(e){if(e instanceof RuntimeProblem)return;throw e;}
  const {bookingId,reference,paymentId}=await commitRuntime(client,calendar.tenantId,allocation,{
    name:customer.name!,email:customer.email!,phone:customer.phone??null,
    address:typeof state.answers.mobile_address==='string'?state.answers.mobile_address:null,
  },{id:attempt.id,intentId:attempt.intent_id,amount:quote.due,currency:quote.currency});
  if(bookingId!==allocation.bookingId||paymentId!==attempt.id)return conflict();
  Object.assign(state,{reference,paymentId,phase:'CONFIRMED'});
}

function verify(state:Stored,calendar:OwnerCalendar){
  const {quote,allocation}=state;
  if(!quote)return conflict();
  const proof=configure({...calendar,events:calendar.events.filter(e=>!allocation||e.bookingId!==allocation.bookingId)},
    state.website.contract,state.answers);
  if(!equal(proof.pricing,state.pricing)||!equal(proof.selection,state.selection)||
    !equal({...quote,...proof.amounts},quote))throw new RuntimeProblem('PRICE_CHANGED');
  const {check,match}=proof.prove(quote.option);
  if(allocation&&(match.occupiedStart!==allocation.occupiedStart||match.occupiedEnd!==allocation.occupiedEnd||
    match.resourceId!==allocation.resourceId))throw new RuntimeProblem('RESOURCE_CHANGED');
  return {check,...proof};
}

// Read-only preflight for a server-owned test provider. This is a snapshot,
// never permission to settle. No provider call runs inside the transaction.
type ReviewedQuote={tenantId:string;bookingId:string;hold:NonNullable<BookingState['hold']>;quote:NonNullable<BookingState['quote']>};
export async function readReviewedJourneyQuote(pool:Pool,checkoutOrigin:string,options:Pick<RuntimeOptions,'siteIds'>,
  origin:string,session:Pick<BookingRequest,'siteId'|'sessionKey'>,tenantId:string,quoteId:string){
  return withReviewedJourneyQuote(pool,checkoutOrigin,options,origin,session,tenantId,quoteId,async (_db,row)=>row);
}

// Hold the same session lock as pay/restart through the durable processor
// reservation. The callback must only do database work, never provider I/O.
export async function withReviewedJourneyQuote<T>(pool:Pool,checkoutOrigin:string,options:Pick<RuntimeOptions,'siteIds'>,
  origin:string,session:Pick<BookingRequest,'siteId'|'sessionKey'>,tenantId:string,quoteId:string,
  consume:(db:PoolClient,row:ReviewedQuote)=>Promise<T>){
  const parsed=BookingRequest.safeParse({...session,command:{action:'status'}});
  if(!parsed.success||!options.siteIds.includes(parsed.data.siteId)||!WebsiteOrigin.safeParse(origin).success)
    throw new FlowError('FORBIDDEN');
  const request=parsed.data;
  const key=hash(request.siteId+':'+request.sessionKey);
  return runtimeTransaction(pool,async client=>{
    const {state,calendar,contract}=await scope(client,checkoutOrigin,origin,request,key);
    const {quote,hold,allocation}=state;
    if(contract.tenantId!==tenantId)throw new FlowError('FORBIDDEN');
    if(!calendar||state.phase!=='REVIEW'||!allocation||!hold||!quote||quote.id!==quoteId||
       hold.id!==allocation.holdId||Date.parse(hold.expiresAt)!==Date.parse(allocation.expiresAt)||
       state.paymentId||state.reference)return conflict();
    validateCustomer(contract,state.answers,state.customer,state.minimumAge);
    await assertLiveCalendarHold(client,calendar,verify(state,calendar).check,allocation);
    const deadline=new Date(Math.min(Date.parse(quote.expiresAt),Date.parse(hold.expiresAt)));
    const verified=await client.query('select 1 from public.website_booking_sessions s where '+
      's.session_hash=$1 and s.tenant_id=$2 and s.booking_id=$3 and s.quote_id=$4 and s.site_id=$5 '+
      'and clock_timestamp()<least(s.expires_at,$6::timestamptz) and not exists ('+
      'select 1 from public.website_test_attempts a where a.tenant_id=s.tenant_id and a.booking_id=s.booking_id)',
      [key,tenantId,allocation.bookingId,quoteId,request.siteId,deadline]);
    if(verified.rowCount!==1)return conflict();
    return consume(client,{tenantId,bookingId:allocation.bookingId,hold,quote});
  });
}

function runtimeCore(checkoutOrigin:string,options:RuntimeOptions){
  const enabled=new Set(options.siteIds);
  async function step(client:PoolClient,origin:string,request:ScopedCommand,key:string){
    const {command}=request;
    if(command.action==='pay'&&command.testInstrument!==undefined&&command.testInstrument!=='declined_test_card')
      throw new RuntimeProblem('INTEGRATION_UNAVAILABLE');
    const {initial,state,calendar,contract}=await scope(client,checkoutOrigin,origin,request,key);
    const {quote,allocation,now}=state;
    const tenant=contract.tenantId;
    let acknowledged=false;
    if('idempotencyKey' in command){
      const receipt=(await client.query('select request_digest,quote_id from public.website_booking_receipts '+
        'where session_hash=$1 and mutation_id=$2',[key,command.idempotencyKey])).rows[0];
      if(receipt){
        if(receipt.request_digest!==digest(command)||receipt.quote_id!==(quote?.id??null))return conflict();
        if(state.phase!=='CONFIRMED')return output(state);
        acknowledged=true;
      }
    }
    // The matching inquire digest returned above. Any new mutation on this
    // terminal session must fail even if the published outcome has changed.
    if(state.inquiryReceipt)return command.action==='status'?output(state):conflict();
    if('quoteId' in command&&quote?.id!==command.quoteId)return conflict();
    if(state.phase==='CONFIRMED'){
      if(!acknowledged&&command.action!=='status'&&command.action!=='pay')return conflict();
      const receipt=await client.query('select b.reference,b.state,b.slot_start,b.slot_end,x.* from public.bookings b join public.payments p on '+
        'p.id=b.payment_id and p.tenant_id=b.tenant_id and p.booking_id=b.id '+
        'cross join lumin.website_current_assignment($2,$1,$3,$6,$7,$8) x where b.id=$1 and b.tenant_id=$2 '+
        "and b.state in ('confirmed','completed','cancelled') and p.state='succeeded' and p.id=$3 and p.amount=$4 and p.currency=$5",
        [allocation?.bookingId,tenant,state.paymentId,quote?.due,quote?.currency,state.website.siteId,state.website.versionId,quote?.id]);
      const booking=receipt.rows[0];
      if(!quote||booking?.reference!==state.reference)throw new RuntimeProblem('PAYMENT_UNKNOWN');
      const start=booking.slot_start.toISOString(),end=booking.slot_end.toISOString();
      // Keep the signed-off quote and its allocation immutable. A later move
      // or cancellation must also be visible after a duplicate pay request.
      const changed=start!==quote.option.start||end!==quote.option.end||booking.resource_id!==quote.option.resourceId;
      return output({...state,phase:booking.state.toUpperCase(),...(changed?{currentAssignment:{
        start,end,resourceId:booking.resource_id,resourceName:booking.resource_name,
      }}:{})});
    }
    if(!calendar)return conflict();
    if(pending(state)){
      if(command.action==='pay')return output(state);
      if(command.action!=='status')return conflict();
      await reconcile(client,state,calendar);
      return write(client,key,state);
    }
    // A submitted external attempt, even one with a lost create response,
    // owns this allocation. A second tab cannot pay through the simulator
    // or discard the session before the processor outcome is reconciled.
    if(allocation&&quote&&state.phase==='REVIEW'){
      // Before we have claimed a capture the Approve link cannot take
      // funds by itself. Retire it under the same lock used for capture.
      if(command.action==='restart'||Date.parse(now)>=Math.min(Date.parse(quote.expiresAt),Date.parse(allocation.expiresAt))){
        await client.query("update public.journey_paypal_attempts set state='failed',updated_at=clock_timestamp() "+
          "where tenant_id=$1 and booking_id=$2 and quote_id=$3 and state in ('created','approval')",
          [tenant,allocation.bookingId,quote.id]);
      }
      const bound=await client.query("select state='canceled' as declined from public.journey_stripe_attempts where tenant_id=$1 and booking_id=$2 "+
        "union all select state='failed' from public.journey_paypal_attempts where tenant_id=$1 and booking_id=$2",
        [tenant,allocation.bookingId]);
      if(bound.rowCount===1&&bound.rows[0].declined){
        if(command.action==='status')return output({...state,phase:'FAILED'});
        if(command.action!=='restart')return conflict();
      }else if(bound.rowCount){
        if(command.action==='status')return output({...state,phase:'UNKNOWN'});
        throw new RuntimeProblem('PAYMENT_UNKNOWN');
      }
    }
    if(quote&&state.phase!=='EXPIRED'&&Date.parse(now)>=Math.min(Date.parse(quote.expiresAt),
      allocation?Date.parse(allocation.expiresAt):Infinity)){
      if(allocation)await expireRuntime(client,tenant,allocation.bookingId,Date.parse(allocation.expiresAt)>Date.parse(now));
      state.phase='EXPIRED';
      return write(client,key,state);
    }
    switch(command.action){
      case 'status':return output(state);
      case 'inquire':
        // The site/version lock, lead and mutation receipt share one transaction.
        state.inquiryReceipt=await saveInquiry(client,state,command);
        break;
      case 'availability':case 'quote':{
        if(quote)return conflict();
        const build=configure(calendar,contract,command.answers);
        if(command.action==='availability')
          return output({...state,answers:command.answers,options:build.options()});
        const {match}=build.prove(command.option);
        const option={...command.option,remaining:match.remaining};
        const service=calendar.inventory.services.find(s=>s.id===contract.serviceId);
        const policy=service&&calendarServicePolicy(calendar,service);
        if(!policy)throw new RuntimeProblem('NOT_AVAILABLE');
        // Do not promise a quote beyond the earliest authoritative cutoff.
        const until=Math.min(Date.parse(now)+15*60000,Date.parse(match.occupiedStart),
          Date.parse(option.start)-policy.leadTimeMinutes*60000);
        if(until<=Date.parse(now))throw new RuntimeProblem('NOT_AVAILABLE');
        state.quote={id:randomUUID(),option,...build.amounts,expiresAt:new Date(until).toISOString()};
        state.answers=command.answers;
        state.selection=build.selection;
        state.pricing=build.pricing;
        state.phase='QUOTED';
        break;
      }
      case 'restart':
        if(allocation&&state.phase!=='EXPIRED')await expireRuntime(client,tenant,allocation.bookingId,true);
        break;
      case 'hold':{
        if(state.phase==='EXPIRED')throw new RuntimeProblem('HOLD_EXPIRED');
        if(!quote||state.phase!=='QUOTED')return conflict();
        const {check,selection,pricing}=verify(state,calendar);
        const hold=await holdRuntime(client,calendar,check,selection,pricing,quote.id,contract.promotion);
        state.allocation=hold;
        state.hold={id:hold.holdId,expiresAt:new Date(hold.expiresAt).toISOString()};
        state.phase='HELD';
        break;
      }
      case 'customer':
        if(state.phase!=='HELD')return conflict();
        state.customer=validateCustomer(contract,state.answers,command.customer,state.minimumAge);
        state.phase='REVIEW';
        break;
      case 'pay':
        if(state.phase!=='REVIEW'||!quote||!allocation)return conflict();
        await assertLiveCalendarHold(client,calendar,verify(state,calendar).check,allocation);
        validateCustomer(contract,state.answers,state.customer,state.minimumAge);
        // The calendar snapshot can predate lock waits. Recheck both at
        // insertion and after the write, while the simulator can roll back.
        const deadline=new Date(Math.min(Date.parse(quote.expiresAt),Date.parse(allocation.expiresAt)));
        const attempt=await client.query('insert into public.website_test_attempts(id,tenant_id,booking_id,quote_id,amount,currency,'+
          'intent_id,state) select $1,$2,$3,$4,$5,$6,$7,$8 where clock_timestamp()<$9::timestamptz',
          [randomUUID(),tenant,allocation.bookingId,quote.id,quote.due,quote.currency,
            'staging_mock:'+allocation.bookingId,
            command.testInstrument==='declined_test_card'?'FAILED':(options.simulate?.(quote.id)??'SUCCEEDED'),deadline]);
        if(attempt.rowCount!==1||!(await client.query('select clock_timestamp()<$1::timestamptz as timely',[deadline])).rows[0].timely)
          throw new RuntimeProblem('HOLD_EXPIRED');
        state.phase='PROCESSING';
        break;
    }
    const result=await write(client,key,command.action==='restart'?initial:state);
    await client.query('insert into public.website_booking_receipts(session_hash,mutation_id,request_digest,quote_id) '+
      'values($1,$2,$3,$4)',[key,command.idempotencyKey,digest(command),result.quote?.id??null]);
    return result;
  }
  const run=async (client:PoolClient,origin:string,input:unknown)=>{
    const data=BookingRequest.safeParse(input);
    if(!data.success||!enabled.has(data.data.siteId)||!WebsiteOrigin.safeParse(origin).success)
      throw new FlowError('FORBIDDEN');
    const request=data.data,key=hash(request.siteId+':'+request.sessionKey);
    return step(client,origin,request,key);
  };
  // Internal status recovery after a provider observation. Use only the
  // original transaction binding. Never take a session identity from an event.
  const recover=async (client:PoolClient,attemptId:string)=>{
    const result=await client.query(
      "select s.session_hash,s.site_id,s.quote_id,s.record#>>'{website,profile,origin}' as origin "+
      "from public.website_booking_sessions s join public.website_test_attempts a "+
      "using(tenant_id,booking_id,quote_id) where a.id=$1",[attemptId]);
    const row=result.rows[0];
    if(!row||!enabled.has(row.site_id)||!WebsiteOrigin.safeParse(row.origin).success)return conflict();
    const status=await step(client,row.origin,{siteId:row.site_id,command:{action:'status'}},row.session_hash);
    if(status.quote?.id!==row.quote_id)return conflict();
    return status.phase;
  };
  return {run,recover};
}

export function runtimeCommands(checkoutOrigin:string,options:RuntimeOptions){
  return runtimeCore(checkoutOrigin,options).run;
}

export function recoverTestAttempt(pool:Pool,checkoutOrigin:string,siteIds:readonly string[],attemptId:string){
  const {recover}=runtimeCore(checkoutOrigin,{siteIds});
  return runtimeTransaction(pool,c=>recover(c,attemptId));
}

export function createRuntimeApi(pool:Pool,checkoutOrigin:string,options:RuntimeOptions){
  const run=runtimeCommands(checkoutOrigin,options);
  return {async execute(origin:string,input:unknown){
    const result=await runtimeTransaction(pool,c=>run(c,origin,input));
    const request=BookingRequest.parse(input);
    if(!('idempotencyKey' in request.command))return result;
    const fresh=await runtimeTransaction(pool,c=>run(c,origin,{...request,command:{action:'status'}}))
      .catch(error=>{
        if(request.command.action==='pay')throw new RuntimeProblem('PAYMENT_UNKNOWN');
        throw error;
      });
    if(fresh.quote?.id!==result.quote?.id||fresh.inquiryReceipt!==result.inquiryReceipt)return conflict();
    return fresh;
  }};
}
