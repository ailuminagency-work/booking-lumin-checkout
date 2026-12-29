// Scoped to the existing local Wave 1 harness. Never contact a payment provider.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {prepareRuntimeFixtures} from './wave7-fixtures.mts';
import {createOwnerJourneyApi} from '../apps/api/src/owner-journey';
import {createWebsiteApi} from '../apps/api/src/website-adaptation';
import {createRuntimeApi,readReviewedJourneyQuote} from '../apps/api/src/customer-runtime';

assert.ok(process.execArgv.some((arg,i,args)=>args[i-1]==='--import'&&
  resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Network guard required');
const checkout='https://checkout.wave7.example.test';
await withWaveOneDatabase(async pool=>{
  const {shared,island,detail}=await prepareRuntimeFixtures(pool,checkout);
  const journey=createOwnerJourneyApi(pool,checkout);
  const website=createWebsiteApi(pool,checkout);
  const {rows:[{date,before,after}]}=await pool.query(
    "select (day+5)::text as date,(day+4)::text as before,(day+6)::text as after from (select (now() at time zone 'America/Aruba')::date as day) dates");
  const rule={serviceId:shared.service.id,currency:'USD',enabled:true,kind:'percentage',value:1250,startsOn:date,endsOn:date};
  const change=(workspace)=>({serviceId:workspace.serviceId,inventoryRevision:workspace.inventoryRevision,
    calendarRevision:workspace.calendarRevision,revision:workspace.revision,idempotencyKey:randomUUID()});
  async function draft(site,promotion,actor=site.owner.actor){
    const current=await site.read();
    return journey.write(actor,site.owner.tenant,{...change(current),action:'save',document:{...current.draft,promotion}});
  }
  async function install(site,saved,afterPublish=async()=>{}){
    const {actor,tenant}=site.owner,serviceId=site.service.id;
    const published=await journey.write(actor,tenant,{...change(saved),action:'publish',reviewedTimezone:'America/Aruba'});
    assert.deepEqual(await site.read(),published);
    assert.deepEqual(published.versions[0].contract.promotion,saved.draft.promotion);
    await afterPublish();
    const settings=await website.read(actor,tenant,serviceId);
    const current=await website.write(actor,tenant,{action:'install',serviceId,revision:settings.revision,
      versionId:published.activeVersionId,installationId:published.installationId,idempotencyKey:randomUUID()});
    const loaded=await website.session(site.origin,current.installation.siteId);
    assert.equal(loaded.versionId,published.activeVersionId);
    assert.equal((await website.read(actor,tenant,serviceId)).health,'HEALTHY');
    assert.equal(current.installation.versionId,published.activeVersionId);
    return {...site,siteId:current.installation.siteId};
  }
  async function quote(site,day=date){
    const {origin,siteId,service}=site;
    const api=createRuntimeApi(pool,checkout,{siteIds:[siteId]});
    const sessionKey=randomUUID();
    const send=command=>api.execute(origin,{siteId,sessionKey,command});
    const answers={date:day,guests:2,addons:[service.addons[0].id]};
    const available=await send({action:'availability',answers});
    // The local 20:00 departure falls on the next UTC day in Aruba.
    const option=available.options.find(o=>o.start.slice(0,10)!==day)??available.options[0];
    assert.ok(option);
    const command={action:'quote',idempotencyKey:randomUUID(),answers,option};
    await assert.rejects(send({...command,promotion:rule}));
    await assert.rejects(send({...command,answers:{...answers,discount:5000}}));
    const quoted=await send(command);
    assert.deepEqual((await send(command)).quote,quoted.quote);
    assert.equal(quoted.quote.due,quoted.quote.lines.reduce((n,line)=>n+line.amount,0)+quoted.quote.tax);
    return {send,sessionKey,quote:quoted.quote};
  }

  await assert.rejects(draft(shared,rule,detail.owner.actor));
  await assert.rejects(draft(island,rule));
  await assert.rejects(draft(detail,{...rule,serviceId:detail.service.id}));
  for(const patch of [{value:10000},{currency:'EUR'},{kind:'fixed',value:8000},{startsOn:after},{stack:[rule]}])
    await assert.rejects(draft(shared,{...rule,...patch}));
  assert.deepEqual(await shared.read(),shared.initial);
  const saved=await draft(shared,rule);
  assert.equal((await quote(shared)).quote.due,18500);
  const active=await install(shared,saved);
  for(const day of [before,after])assert.equal((await quote(active,day)).quote.due,18500);
  const {send,sessionKey,quote:q}=await quote(active);
  assert.notEqual(q.option.start.slice(0,10),date);
  assert.deepEqual(q.lines.map(line=>line.amount),[2500,16000,-2000]);
  assert.equal(q.due,16500);
  assert.equal((await send({action:'hold',quoteId:q.id,idempotencyKey:randomUUID()})).phase,'HELD');
  const customer={name:'Synthetic Guest',email:randomUUID()+'@example.test'};
  assert.equal((await send({action:'customer',quoteId:q.id,idempotencyKey:randomUUID(),customer})).phase,'REVIEW');
  const {siteId,origin,owner:{tenant}}=active;
  const reviewed=await readReviewedJourneyQuote(pool,checkout,{siteIds:[siteId]},origin,{siteId,sessionKey},tenant,q.id);
  assert.equal(reviewed.quote.due,16500);
  const pay={action:'pay',quoteId:q.id,idempotencyKey:randomUUID()};
  const confirmed=await send(pay);
  assert.equal(confirmed.phase,'CONFIRMED');
  assert.equal((await send(pay)).paymentId,confirmed.paymentId);
  const readBooking=async()=> (await pool.query(
    "select b.pricing,p.amount,p.provider,r.quantity,r.status from public.bookings b "+
    "join public.payments p on p.tenant_id=b.tenant_id and p.booking_id=b.id "+
    "join public.resource_reservations r on r.tenant_id=b.tenant_id and r.booking_id=b.id "+
    "where b.tenant_id=$1 and b.id=$2 and b.state='confirmed' and p.state='succeeded'",[tenant,reviewed.bookingId])).rows;
  const rows=await readBooking();
  assert.equal(rows.length,1);
  assert.equal(rows[0].pricing.total.amount,16500);
  assert.equal(Number(rows[0].amount),16500);
  assert.equal(rows[0].provider,'staging_mock');
  assert.equal(rows[0].quantity,2);
  assert.equal(rows[0].status,'consumed');
  console.log('PASS published guest fare, local day, customer input rejection, add-on exclusion, hold, processor preflight, one simulated payment and consumption');
  const disabled=await install(shared,await draft(shared,{...rule,enabled:false}),async()=>{
    // Publication alone preserves access to the previously confirmed receipt.
    assert.equal((await send({action:'status'})).quote.due,16500);
  });
  assert.equal((await quote(disabled)).quote.due,18500);
  assert.deepEqual(await readBooking(),rows);
  // Reinstallation retires the old site. Its original token no longer has
  // permission to read the receipt, even though the booking is unchanged.
  assert.notEqual(disabled.siteId,siteId);
  await assert.rejects(send({action:'status'}),{code:'JOURNEY_UPDATED'});
  const fixed=await install(island,await draft(island,{...rule,serviceId:island.service.id,kind:'fixed',value:5000}));
  assert.equal((await quote(fixed)).quote.due,91000);
  console.log('PASS fixed private fare, dates outside window, disabled version and unchanged prior receipt');
});
