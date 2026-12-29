// REL-03. Exercise only the current compatible readers, with existing writers
// on disposable synthetic state. No down migration or deployment is performed.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {tourDateLimits} from '@lumin/contracts';
import {checkOwnerSchema,productionOwner} from '../apps/api/src/production-owner';
import {composeAssistant} from '../apps/api/src/assistant-composition';
import {createMigrationAttestationReader,MIGRATION_ATTESTATION_HEAD} from '../apps/api/src/migration-attestation';
import {createOwnerInventoryApi} from '../apps/api/src/owner-inventory';
import {createOwnerCalendarApi} from '../apps/api/src/owner-calendar';
import {createOwnerMediaApi} from '../apps/api/src/owner-media';
import {createOwnerJourneyApi} from '../apps/api/src/owner-journey';
import {createWebsiteApi} from '../apps/api/src/website-adaptation';
import {createRuntimeApi} from '../apps/api/src/customer-runtime';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {prepareRuntimeFixtures} from './wave7-fixtures.mts';

assert.ok(process.execArgv.some((arg,i,args)=>args[i-1]==='--import'&&
  resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')));
const checkout='https://checkout.wave7.example.test';
await withWaveOneDatabase(async(pool,postgres)=>{
  assert.equal(postgres.head,'0185_service_child_tenant_integrity.sql');
  const attest=createMigrationAttestationReader(pool);
  assert.equal((await attest()).migrationHead,MIGRATION_ATTESTATION_HEAD);
  await checkOwnerSchema(pool,attest);
  await checkOwnerSchema(pool,attest,true);
  // A single exposed column in a restored assistant table must stop this profile.
  const tx=await pool.connect();
  try{
    await tx.query('begin');
    await tx.query('grant select(title) on lumin.assistant_notes to authenticated');
    await assert.rejects(checkOwnerSchema(tx,attest,true),/Production owner schema not verified/);
  }finally{await tx.query('rollback');tx.release();}
  await checkOwnerSchema(pool,attest,true);
  console.log('PASS local assistant role and private table checks. A column grant blocks startup until rolled back');
  console.log('PASS local owner startup schema and Media permissions. Core attestation',MIGRATION_ATTESTATION_HEAD,
    'is distinct from ordered migration replay through',postgres.head);

  const {shared,detail,fleet,island}=await prepareRuntimeFixtures(pool,checkout);
  const {owner:{actor,tenant},origin,service:{id:serviceId}}=shared;
  // Validate a synthetic profile, then exercise its exact capabilities against
  // the disposable loopback pool only. No model, key or outbound delivery.
  const ref='p'.repeat(20),ownerOrigins=['https://owner.example.com'],customerOrigins=[checkout];
  const env={
    BOOKING_LUMIN_ENV:'production',BOOKING_LUMIN_PRODUCTION_OWNER:'1',BOOKING_LUMIN_OWNER_ORIGIN:ownerOrigins[0],
    BOOKING_LUMIN_PRODUCTION_PROJECT_REF:ref,SUPABASE_URL:'https://'+ref+'.supabase.co',
    SUPABASE_ANON_KEY:'sb_publishable_example_public_fixture',
    DATABASE_URL:'postgresql://postgres:fixture@db.'+ref+'.supabase.co/postgres?sslmode=verify-full',
    BOOKING_LUMIN_OWNER_BOOKING_OPS:'1',BOOKING_LUMIN_OPERATING_SETTINGS:'1',BOOKING_LUMIN_OWNER_INVENTORY:'1',
    BOOKING_LUMIN_OWNER_CALENDAR:'1',BOOKING_LUMIN_OWNER_MEDIA:'1',BOOKING_LUMIN_OWNER_OPERATIONS:'1',
    BOOKING_LUMIN_ASSISTANT:'1',BOOKING_LUMIN_PRODUCTION_ASSISTANT:'1',
  };
  const production=productionOwner(env,ownerOrigins,customerOrigins);
  assert.equal(production?.assistant,true);
  const {user,password,host,port,database}=pool.options;
  assert.equal(host,'127.0.0.1');
  const assistantRuntime=composeAssistant(env,{production,ownerOrigins,customerOrigins,testBookingSiteIds:[],
    serving:()=>true,log:()=>{},connectionString:`postgres://${user}:${password}@127.0.0.1:${port}/${database}`});
  try{
    const assistant=assistantRuntime.service,info=await assistant.overview(actor,tenant);
    assert.equal(info.status,'not_connected');
    assert.deepEqual(info.connections,{model:'not_connected',email:'not_connected',sms:'not_connected'});
    const changes=info.capabilities.filter(c=>c.change).map(c=>c.area);
    for(const key of ['business','catalog','schedule','bookings'])assert.ok(changes.includes(key),key);
    for(const key of ['booking_form','website','messages','payments'])assert.ok(!changes.includes(key),key);
    await assert.rejects(assistant.start(actor,tenant,{}),{reason:'NOT_CONNECTED'});
    const note={action:'save',noteId:randomUUID(),revision:0,title:'Turnaround',body:'Synthetic test'};
    await assert.rejects(assistant.changeNote(detail.owner.actor,tenant,note),{code:'FORBIDDEN'});
    await assistant.changeNote(actor,tenant,note);
    const saved=await assistant.changeNote(actor,tenant,note);
    assert.deepEqual((await assistant.notes(actor,tenant)).notes,saved.notes);
    assert.equal(saved.notes.length,1);
    assert.equal(saved.notes[0].id,note.noteId);
    assert.equal((await assistant.notes(detail.owner.actor,detail.owner.tenant)).notes.length,0);
    await assert.rejects(assistant.notes(detail.owner.actor,tenant),{code:'FORBIDDEN'});
    console.log('PASS production-profile composition on loopback only. Owner areas, idempotent notes, cross-business denials, no model or messages');
  }finally{await assistantRuntime.stop();}
  const inventory=createOwnerInventoryApi(pool),calendar=createOwnerCalendarApi(pool);
  const media=createOwnerMediaApi(pool),journey=createOwnerJourneyApi(pool,checkout);
  const website=createWebsiteApi(pool,checkout);
  const initial=await inventory.read(actor,tenant);
  const updated=await inventory.write(actor,tenant,{action:'service',revision:initial.revision,
    idempotencyKey:randomUUID(),service:{...shared.service,durationMinutes:2880,price:12000}});
  const before=await calendar.read(actor,tenant,null,7);
  const schedule=before.schedules.find(s=>s.targetId===serviceId);
  const {rows:[{date}]}=await pool.query("select ((now() at time zone 'America/Aruba')::date+4)::text as date");
  const midnight=offset=>new Date(Date.parse(date+'T04:00:00Z')+offset*86400000).toISOString();
  const range={start:midnight(0),end:midnight(3)};
  const saved=await calendar.write(actor,tenant,{action:'schedule',revision:before.revision,
    inventoryRevision:updated.revision,timezone:before.timezone,idempotencyKey:randomUUID(),schedule,
    tourDates:{previous:null,next:range}},null,7);
  const limits=tourDateLimits(saved.blocks,serviceId);
  assert.equal(limits.length,2);
  assert.deepEqual([limits[0].end,limits[1].start],[range.start,range.end]);
  const upload={action:'upload',mimeType:'image/png',cover:{serviceId,expectedAssetId:null},
    contentBase64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='};
  const library=await media.write(actor,tenant,upload),assetId=library.assets[0].id;
  assert.deepEqual(library.covers,[{serviceId,assetId}]);
  const bytes=async()=>(await pool.query('select count(*)::int as n from public.media_object_bytes where tenant_id=$1',
    [tenant])).rows[0].n;
  assert.equal(await bytes(),1);

  // Keep a compatible, immutable journey version as the recovery target.
  const approved=await shared.publish('Two-day tour');
  const setup=await website.read(actor,tenant,serviceId);
  const installed=await website.write(actor,tenant,{action:'install',serviceId,revision:setup.revision,
    versionId:approved.activeVersionId,installationId:approved.installationId,idempotencyKey:randomUUID()});
  const {siteId}=installed.installation,sessionKey=randomUUID();
  const runtime=createRuntimeApi(pool,checkout,{siteIds:[siteId]});
  const send=(command,key=sessionKey)=>runtime.execute(origin,{siteId,sessionKey:key,command});
  const answers={date,guests:2};
  const [option]=(await send({action:'availability',answers})).options;
  assert.ok(option);
  assert.equal(Date.parse(option.end)-Date.parse(option.start),48*3600000);
  assert.equal(option.remaining,20);
  const {quote}=await send({action:'quote',answers,option,idempotencyKey:randomUUID()});
  assert.equal(quote.due,24000);
  const advance=(action,fields={})=>send({action,quoteId:quote.id,idempotencyKey:randomUUID(),...fields});
  assert.equal((await advance('hold')).phase,'HELD');
  assert.equal((await advance('customer',{customer:{name:'Synthetic Guest',email:'guest@example.test'}})).phase,'REVIEW');
  const paid=await advance('pay');
  assert.equal(paid.phase,'CONFIRMED');
  const records=async()=>(await pool.query(`select b.id,b.reference,b.customer_id,b.payment_id,b.slot_start,b.slot_end,
    b.state,p.amount::int,p.currency,p.state as payment,r.id as reservation,r.quantity,r.status as resource,
    h.id as hold,h.status as capacity,(select count(*)::int from public.durable_outbox where booking_id=b.id) as events
    from public.bookings b join public.payments p on p.id=b.payment_id and p.booking_id=b.id
    join public.resource_reservations r on r.booking_id=b.id join public.capacity_holds h on h.booking_id=b.id
    where b.tenant_id=$1 and p.tenant_id=$1 and b.payment_id=$2`,[tenant,paid.paymentId])).rows;
  const booked=await records();
  assert.equal(booked.length,1);
  const [row]=booked;
  assert.ok(row.customer_id);
  assert.deepEqual([row.reference,row.state,row.amount,row.currency,row.payment,row.quantity,row.resource,row.capacity,row.events],
    [paid.reference,'confirmed',24000,'USD','succeeded',2,'consumed','consumed',1]);
  assert.equal(+row.slot_end- +row.slot_start,48*3600000);
  console.log('PASS synthetic 48-hour booking, two passengers, USD 240 simulated payment, consumed reservation and one outbox event');

  // Failed Media writes must roll back both metadata and transactional bytes.
  await assert.rejects(media.write(actor,tenant,upload),{code:'CONFLICT'});
  const next=await shared.publish('Two-day tour revision');
  const revert=versionId=>journey.write(actor,tenant,{serviceId,action:'rollback',versionId,
    inventoryRevision:next.inventoryRevision,calendarRevision:next.calendarRevision,
    revision:next.revision,idempotencyKey:randomUUID()});
  // A different duration invalidates the original short-tour binding.
  await assert.rejects(revert(shared.initial.activeVersionId),{code:'CONFLICT'});
  assert.deepEqual(await shared.read(),next);
  assert.equal((await send({action:'status'})).reference,paid.reference);
  const restored=await revert(approved.activeVersionId);
  assert.equal(restored.activeVersionId,approved.activeVersionId);
  assert.deepEqual(restored.versions,next.versions);
  assert.deepEqual(restored.draft,next.draft);
  assert.deepEqual(await createOwnerJourneyApi(pool,checkout).read(actor,tenant,serviceId),restored);
  assert.deepEqual(await records(),booked);
  console.log('PASS incompatible version rejected. Compatible journey rollback preserves draft, immutable versions, booking, payment and reservation identities');

  // Recreate the readers after the operation, without relying on client state.
  await createMigrationAttestationReader(pool)();
  await assert.rejects(checkOwnerSchema(pool,createMigrationAttestationReader(pool)),/Production owner schema not verified/);
  console.log('PASS production startup refuses synthetic checkout data on an otherwise compatible schema');
  const reader=createOwnerInventoryApi(pool);
  assert.deepEqual(await reader.read(actor,tenant),updated);
  for(const site of [island,detail,fleet]){
    const inventory=await reader.read(site.owner.actor,site.owner.tenant);
    assert.deepEqual(inventory.services.find(s=>s.id===site.service.id),site.service);
  }
  const current=await createOwnerCalendarApi(pool).read(actor,tenant,null,7);
  assert.deepEqual(tourDateLimits(current.blocks,serviceId),limits);
  const images=createOwnerMediaApi(pool);
  assert.deepEqual(await images.read(actor,tenant),library);
  assert.equal((await images.content(actor,tenant,assetId)).contentBase64,upload.contentBase64);
  assert.equal(await bytes(),1);
  await assert.rejects(images.content(detail.owner.actor,tenant,assetId),{code:'FORBIDDEN'});
  const session=await createWebsiteApi(pool,checkout).session(origin,siteId);
  assert.equal(session.versionId,approved.activeVersionId);
  assert.equal(session.contract.durationMinutes,2880);
  const fresh=createRuntimeApi(pool,checkout,{siteIds:[siteId]});
  const receipt=await fresh.execute(origin,{siteId,sessionKey,command:{action:'status'}});
  assert.deepEqual([receipt.phase,receipt.reference,receipt.paymentId,receipt.quote],
    ['CONFIRMED',paid.reference,paid.paymentId,quote]);
  const available=async day=>(await fresh.execute(origin,{siteId,sessionKey:randomUUID(),
    command:{action:'availability',answers:{...answers,date:midnight(day).slice(0,10)}}})).options;
  assert.equal((await available(0)).find(o=>o.start===option.start)?.remaining,18);
  assert.equal((await available(-1)).length,0);
  assert.equal((await available(2)).length,0);
  assert.deepEqual(await records(),booked);
  console.log('PASS current readers preserve inventory modes, Media cover and private bytes, tenant checks, customer receipt, package window and remaining capacity 18 of 20');
  console.log('NOT TESTED historical binaries, infrastructure rollback, down migrations, hosted recovery, external storage or real payments');
});
