import {createHash, randomUUID} from 'node:crypto';
import {createPricingEngine} from '@lumin/core';
import {Service} from '@lumin/contracts';

export const tenant = '71ab0100-0000-4000-8000-000000000001';
const inventory = [
  ['aruba','Aruba','Palm House',4,24000],
  ['curacao','Curaçao','Harbour Loft',2,18000],
  ['bonaire','Bonaire','Reef Cottage',4,19500]
];
export class StayError extends Error {
  constructor(message, status = 422) { super(message); this.status=status; }
}
export async function transaction(pool, work) {
  const c=await pool.connect();
  try { await c.query('begin'); await c.query("set local lock_timeout='5s'"); const result=await work(c); await c.query('commit'); return result; }
  catch(e){await c.query('rollback');throw e;}
  finally { c.release(); }
}
export async function seed(pool) {
  await transaction(pool, async c=>{
    await c.query("insert into public.tenants(id,name,slug,timezone,currency) values($1,'Island Stays','island-stays','America/Aruba','USD') on conflict(id) do nothing",[tenant]);
    await c.query(`create table if not exists island_preview.homes(slug text primary key,island text not null,guests integer not null,service uuid references public.services,resource uuid references public.resources);
      create table if not exists island_preview.trips(id uuid primary key, session_hash text not null, attempt uuid not null, fingerprint text not null, guests int not null, released boolean not null default false, created_at timestamptz not null default now(), unique(session_hash,attempt));
      create table if not exists island_preview.legs(trip uuid references island_preview.trips,ordinal int not null,home text references island_preview.homes,booking uuid unique references public.bookings,primary key(trip,ordinal));`);
    for(const [i,[slug,island,name,guests,rate]] of inventory.entries()){
      const service='71ab0100-0000-4000-8000-00000000001'+i, resource='71ab0100-0000-4000-8000-00000000002'+i;
      await c.query(`insert into public.services(id,tenant_id,name,archetype,currency,base_price,duration_minutes,tax_rate_bp,rental) values($1,$2,$3,'rental','USD',0,1440,0,$4) on conflict(id) do nothing`,[service,tenant,name,{periodMinutes:1440,pricePerPeriod:rate,minPeriods:1,maxPeriods:30,depositAmount:0}]);
      await c.query("insert into public.resources(id,tenant_id,name,kind,capacity) values($1,$2,$3,'room',1) on conflict(id) do nothing",[resource,tenant,name]);
      await c.query('insert into public.service_resources(tenant_id,service_id,resource_id,quantity_required) values($1,$2,$3,1) on conflict do nothing',[tenant,service,resource]);
      await c.query('insert into island_preview.homes values($1,$2,$3,$4,$5) on conflict do nothing',[slug,island,guests,service,resource]);
    }
  });
}
const engine=createPricingEngine();
const dateMs=value=>{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new StayError('Enter a valid arrival and departure date.');
  const ms=Date.parse(value+'T00:00:00Z');
  if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==value) throw new StayError('Enter a real calendar date.');
  return ms;
};
const timestamp=day=>day+'T12:00:00-04:00';
export async function catalog(c){
  const {rows}=await c.query(`select h.slug,h.island,h.guests,h.resource,s.id,s.name,s.description,s.currency,s.base_price,s.duration_minutes,s.tax_rate_bp,s.rental
  from island_preview.homes h join public.services s on h.service=s.id and s.tenant_id=$1
  join public.resources r on h.resource=r.id and r.tenant_id=s.tenant_id
  join public.tenants t on t.id=r.tenant_id where s.active and r.active and t.status='active' order by h.service`,[tenant]);return rows;
}
function validateShape(data,keys){
  if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).some(k=>!keys.includes(k))) throw new StayError('This selection contains unsupported information.');
}
export async function quote(c,input){
  validateShape(input,['guests','legs']);
  if(!Number.isInteger(input.guests)||input.guests<1||input.guests>4) throw new StayError('Choose between one and four guests.');
  if(!Array.isArray(input.legs)||input.legs.length<1||input.legs.length>3) throw new StayError('Choose one to three island stays.');
  const today=(await c.query("select to_char(now() at time zone 'America/Aruba','YYYY-MM-DD') as today")).rows[0].today;
  const homes=await catalog(c),legs=[],visited=new Set();
  for(const line of input.legs){
    validateShape(line,['home','arrival','departure']);
    const home=homes.find(h=>h.slug===line.home);
    if(!home||visited.has(home.slug)) throw new StayError('Choose a different island for each stay.');
    if(input.guests>home.guests) throw new StayError(home.name+' accommodates up to '+home.guests+' guests.');
    const start=dateMs(line.arrival),end=dateMs(line.departure),nights=(end-start)/86400000;
    if(line.arrival<today||start>dateMs(today)+730*86400000||nights<1||nights>30) throw new StayError('Choose a future stay of 1–30 nights within the next two years.');
    if(legs.length&&legs.at(-1).departure!==line.arrival) throw new StayError('The next island stay must start on the previous departure date.');
    visited.add(home.slug);
    const selection={serviceId:home.id,rentalPeriods:nights,itemQuantities:{},addonIds:[],answers:{}};
    const service=Service.parse({id:home.id,tenantId:tenant,name:home.name,description:home.description,archetype:'rental',currency:home.currency,basePrice:Number(home.base_price),durationMinutes:Number(home.duration_minutes),taxRateBp:Number(home.tax_rate_bp),rental:home.rental,active:true,items:[],addons:[],questions:[]});
    const pricing=engine.price(service,selection);
    const {rows:[row]}=await c.query(`select not exists(select 1 from public.resource_reservations where tenant_id=$1 and resource_id=$2 and slot_start<$4 and slot_end>$3 and (status='consumed' or (status='held' and expires_at>clock_timestamp()))) available`,[tenant,home.resource,timestamp(line.arrival),timestamp(line.departure)]);
    legs.push({...line,name:home.name,island:home.island,nights,amount:pricing.total.amount,resource:home.resource,pricing,selection,available:row.available});
  }
  return {legs,total:legs.reduce((s,l)=>s+l.amount,0),currency:'USD',guests:input.guests};
}
function fingerprint(q){return createHash('sha256').update(JSON.stringify([q.guests,q.legs.map(l=>[l.home,l.arrival,l.departure,l.pricing])])).digest('hex');}
export function publicQuote(q){return {...q,version:fingerprint(q),legs:q.legs.map(({resource,pricing,selection,...leg})=>leg)};}
const idCheck=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
export async function hold(c,session,data) {
  validateShape(data,['selection','version','attempt']);
  if(!idCheck(data.attempt)||typeof data.version!=='string') throw new StayError('Review the itinerary before holding it.');
  await c.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[session+data.attempt]);
  const q=await quote(c,data.selection), hash=fingerprint(q);
  if(hash!==data.version) throw new StayError('The quote changed. Review the current itinerary again.',409);
  const old=(await c.query('select id,fingerprint from island_preview.trips where session_hash=$1 and attempt=$2',[session,data.attempt])).rows[0];
  if(old){if(hash!==old.fingerprint) throw new StayError('This attempt belongs to a different itinerary.',409);return readTrip(c,session,old.id);}
  const id=randomUUID();
  await c.query('insert into island_preview.trips(id,session_hash,attempt,fingerprint,guests) values($1,$2,$3,$4,$5)',[id,session,data.attempt,hash,q.guests]);
  for(const leg of [...q.legs].sort((a,b)=>a.resource.localeCompare(b.resource))){
    const bid=randomUUID(),ref='LMN-'+bid.slice(0,8).toUpperCase();
    await c.query(`insert into public.bookings(id,tenant_id,reference,idempotency_key,selection,pricing,slot_start,slot_end) values($1,$2,$3,$4,$5,$6,$7,$8)`,[bid,tenant,ref,bid,leg.selection,leg.pricing,timestamp(leg.arrival),timestamp(leg.departure)]);
    const held=await c.query("select * from public.reserve_resource($1,$2,$3,$4,$5,interval '10 minutes')",[tenant,leg.resource,timestamp(leg.arrival),timestamp(leg.departure),bid]);
    if(held.rows[0]?.result!=='GRANTED') throw new StayError(leg.name+' is unavailable for those dates. Choose another date or island.',409);
    await c.query('insert into island_preview.legs values($1,$2,$3,$4)',[id,q.legs.indexOf(leg),leg.home,bid]);
  }
  return readTrip(c,session,id);
}
export async function readTrip(c,session,id){
  if(!idCheck(id))throw new StayError('Itinerary unavailable.',404);
  const trip=(await c.query('select id,guests,released from island_preview.trips where id=$1 and session_hash=$2',[id,session])).rows[0];
  if(!trip)throw new StayError('Itinerary unavailable.',404);
  const legs=(await c.query(`select h.slug home,h.island,s.name,b.reference,b.id booking,b.state,
    to_char(b.slot_start at time zone 'America/Aruba','YYYY-MM-DD') arrival,to_char(b.slot_end at time zone 'America/Aruba','YYYY-MM-DD') departure,
    (b.pricing#>>'{total,amount}')::int amount,rr.expires_at expires,rr.expires_at>clock_timestamp() active,rr.status allocation,p.state payment
    from island_preview.legs l join island_preview.homes h on h.slug=l.home join public.services s on s.id=h.service and s.tenant_id=$2
    join public.bookings b on b.id=l.booking and b.tenant_id=s.tenant_id join public.resource_reservations rr on rr.booking_id=b.id and rr.resource_id=h.resource
    left join public.payments p on p.id=b.payment_id and p.tenant_id=b.tenant_id
    where l.trip=$1 order by l.ordinal`,[id,tenant])).rows;
  if(!legs.length)throw Error('Itinerary has no stays');
  const state=legs.every(l=>l.state==='confirmed'&&l.payment==='succeeded'&&l.allocation==='consumed')?'confirmed':trip.released?'released':legs.every(l=>l.active&&l.allocation==='held')?'held':'expired';
  return {id,reference:'ISL-'+id.slice(0,8).toUpperCase(),state,guests:trip.guests,total:legs.reduce((sum,l)=>sum+l.amount,0),currency:'USD',expires:new Date(Math.min(...legs.map(l=>l.expires.getTime()))).toISOString(),legs};
}
export async function settle(c,session,id,action,body){
  if(!idCheck(id))throw new StayError('Itinerary unavailable.',404);
  await c.query('select id from island_preview.trips where id=$1 and session_hash=$2 for update',[id,session]);
  const trip=await readTrip(c,session,id);
  if(action==='release'){
    validateShape(body,[]);
    if(trip.state==='confirmed') throw new StayError('This itinerary is already confirmed.',409);
    for(const leg of trip.legs) await c.query('select public.release_resource_holds($1)',[leg.booking]);
    await c.query('update island_preview.trips set released=true where id=$1',[id]);return readTrip(c,session,id);
  }
  validateShape(body,['name','email']);
  const name=typeof body.name==='string'?body.name.trim():'',email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
  if(!name||name.length>100||email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email))throw new StayError('Enter a guest name and valid email.');
  if(trip.state==='confirmed'){
    const prior=(await c.query('select c.name,c.email from public.customers c join public.bookings b on b.customer_id=c.id where b.id=$1 and b.tenant_id=$2',[trip.legs[0].booking,tenant])).rows[0];
    if(prior?.name!==name||prior?.email!==email)throw new StayError('The itinerary was already confirmed with different guest details.',409);
    return trip;
  }
  if(trip.state!=='held') throw new StayError('Your hold has ended. Check availability again.',409);
  const customer=(await c.query(`insert into public.customers(tenant_id,name,email) values($1,$2,$3) on conflict(tenant_id,email) do nothing returning id`,[tenant,name,email])).rows[0] || (await c.query('select id,name from public.customers where tenant_id=$1 and email=$2',[tenant,email])).rows[0];
  if(customer.name&&customer.name!==name)throw new StayError('Use the same guest name for this sample email or choose another sample email.');
  for (const leg of trip.legs){
    await c.query('update public.bookings set customer_id=$1 where id=$2 and tenant_id=$3',[customer.id,leg.booking,tenant]);
    const payment=(await c.query(`insert into public.payments(tenant_id,booking_id,provider,provider_intent_id,state,amount,currency)
      values($1,$2,'staging_mock',$3,'succeeded',$4,'USD') returning id`,[tenant,leg.booking,'staging_mock:'+leg.booking,leg.amount])).rows[0];
    await c.query('select public.confirm_succeeded_payment($1)',[payment.id]);
  }
  return readTrip(c,session,id);
}
