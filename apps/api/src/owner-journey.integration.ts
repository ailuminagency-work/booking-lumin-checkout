import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {defaultJourney,journeyWorkflow,type SaveJourney} from '@lumin/workflow';
import type {CalendarSchedule,OwnerSetupDocument} from '@lumin/contracts';
import {createOwnerCalendarApi} from './owner-calendar';
import {createOwnerInventoryApi} from './owner-inventory';
import {createOwnerSetupApi} from './owner-setup';
import {createOwnerJourneyApi} from './owner-journey';
import {createOperatingSettingsApi} from './operating-settings';

export async function testOwnerJourney(pool:Pool){
  assert.ok(['127.0.0.1','localhost'].includes(pool.options.host??process.env.PGHOST??''));
  assert.match((await pool.query('select current_database() db')).rows[0].db,/^lumin_phase_a_(business|wave1)_/);
  const origin='https://checkout.wave5.example.test',timezone='America/Aruba';
  const api=createOwnerJourneyApi(pool,origin),setup=createOwnerSetupApi(pool);
  const inventory=createOwnerInventoryApi(pool),calendar=createOwnerCalendarApi(pool);
  const owner=randomUUID(),staff=randomUUID(),foreign=randomUUID();
  await pool.query("insert into auth.users(id,email) select u,u::text||'@example.test' from unnest($1::uuid[]) t(u)",[[owner,staff,foreign]]);
  const document:OwnerSetupDocument={
    step:'review',source:'manual',websiteUrl:'',businessType:'TOURS_EXPERIENCES',timezone,
    name:'Tour booking',slug:'journey-'+owner,currency:'USD',facts:[],
    answers:{allocation:'Both',schedule:'Mixed',maxGuests:'8',paymentPolicy:'Full payment'},
  };
  await setup.write(owner,{revision:0,action:'save',document});
  const tenant=(await setup.write(owner,{revision:1,action:'create',document})).profile!.tenantId;
  await pool.query("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_STAFF')",[tenant,staff]);
  const vessel=(await inventory.write(owner,tenant,{action:'resource',revision:0,idempotencyKey:randomUUID(),
    resource:{id:null,name:'Private vessel',active:true,maintenance:false,kind:'vessel',mode:'pooled',
      capacity:8,vehicle:null,turnaroundMinutes:10,categoryId:null,locationId:null}})).resources[0]!;
  const service=(await inventory.write(owner,tenant,{action:'service',revision:1,idempotencyKey:randomUUID(),
    service:{id:null,name:'Sail',description:'Private metadata',mode:'SCHEDULED_CAPACITY',active:true,price:5500,taxRateBp:0,
      durationMinutes:60,capacity:8,turnaroundMinutes:0,resourceId:vessel.id,categoryId:null,locationId:null,
      questions:[],addons:[],detailing:null,rental:null}})).services[0]!;
  const serviceId=service.id,draft=defaultJourney(service);
  const read=()=>api.read(owner,tenant,serviceId);
  const write=(input:SaveJourney)=>api.write(owner,tenant,input);
  const base=(revision:number,calendarRevision=2)=>({serviceId,revision,inventoryRevision:2,calendarRevision,idempotencyKey:randomUUID()});
  const first:SaveJourney={action:'save',...base(0,0),document:draft};
  for(const actor of [staff,foreign]){
    await assert.rejects(api.read(actor,tenant,serviceId),{code:'FORBIDDEN'});
    await assert.rejects(api.write(actor,tenant,first),{code:'FORBIDDEN'});
    await assert.rejects(api.validate(actor,tenant,draft),{code:'FORBIDDEN'});
  }
  await assert.rejects(api.read(owner,tenant,randomUUID()),{code:'NOT_AVAILABLE'});
  const invalid={...draft,steps:draft.steps.filter(s=>s.kind!=='availability')};
  assert.equal((await api.validate(owner,tenant,invalid)).contract,null);
  await assert.rejects(write({...first,document:invalid}),{code:'INVALID_REQUEST'});
  assert.equal((await read()).revision,0);
  const [one,retry]=await Promise.all([write(first),write(first)]);
  assert.deepEqual(one,retry);
  assert.equal(one.revision,1);
  assert.ok(one.issues.length);
  assert.deepEqual(one.draft,draft);
  await assert.rejects(write({action:'publish',...base(1,0)}),{code:'CONFLICT'});
  const windows=Array.from({length:7},(_,weekday)=>({weekday,startMinute:540,endMinute:1080}));
  const policy={leadTimeMinutes:0,horizonDays:30,slotIntervalMinutes:30,capacity:8,prepMinutes:10,cleanupMinutes:15,travelMinutes:5};
  const business:CalendarSchedule={scope:'business',targetId:null,windows,special:[],policy:null};
  const hours:CalendarSchedule={scope:'service',targetId:serviceId,policy,windows:[],special:[]};
  const schedule=(revision:number,entry:CalendarSchedule)=>calendar.write(owner,tenant,{revision,
    inventoryRevision:2,timezone,idempotencyKey:randomUUID(),action:'schedule',schedule:entry},null,1);
  await schedule(0,business);
  await schedule(1,hours);
  await assert.rejects(write({action:'publish',...base(1,0)}),{code:'CONFLICT'});
  const review=await api.validate(owner,tenant,draft);
  assert.deepEqual(review.issues,[]);
  assert.ok(review.contract);
  const publish:SaveJourney={action:'publish',...base(1),reviewedTimezone:timezone};
  await assert.rejects(write({...publish,reviewedTimezone:'America/New_York'}),{code:'CONFLICT'});
  await assert.rejects(write({...publish,reviewedPickup:{id:randomUUID(),name:'Unrelated'}}),{code:'CONFLICT'});
  // Corrupt only the post-write response to exercise reconciliation. Real
  // inserts and pointer changes must roll back before the owner retries.
  const corrupted=createOwnerJourneyApi({connect:async()=>{
    const client=await pool.connect();
    return {release:(broken:boolean)=>client.release(broken),query:async(sql:string,args?:unknown[])=>{
      const result=await client.query(sql,args);
      if(sql.startsWith('select public.owner_journey(')&&args?.[4])result.rows[0].state.lastMutationId=randomUUID();
      return result;
    }};
  }} as unknown as Pool,origin);
  await assert.rejects(corrupted.write(owner,tenant,publish),{code:'INTERNAL_ERROR'});
  assert.equal((await read()).revision,1);
  assert.equal((await pool.query('select 1 from public.flow_installations where tenant_id=$1',[tenant])).rowCount,0);
  const [v1,repeat]=await Promise.all([write(publish),write(publish)]);
  assert.deepEqual(v1,repeat);
  assert.equal(v1.versions.length,1);
  assert.deepEqual(v1.versions[0]?.contract,review.contract);
  assert.equal(v1.activeVersionId,v1.versions[0]!.versionId);
  assert.deepEqual(await read(),v1);
  const install=v1.installationId!;
  const session=()=>api.session(origin,install,null);
  await assert.rejects(write({action:'publish',...base(2)}),{code:'CONFLICT'});
  const otherOrigin='https://other.example.test',other=createOwnerJourneyApi(pool,otherOrigin);
  await assert.rejects(other.read(owner,tenant,serviceId),{code:'CONFLICT'});
  await assert.rejects(other.session(otherOrigin,install,null),{code:'FORBIDDEN'});
  await assert.rejects(api.session(origin+'.invalid',install,null),{code:'FORBIDDEN'});
  await assert.rejects(api.session(origin,randomUUID(),null),{code:'FORBIDDEN'});
  const old=await session();
  assert.equal(old.versionId,v1.activeVersionId);
  assert.deepEqual(old.contract,review.contract);
  assert.doesNotMatch(JSON.stringify(old),/Private metadata|Private vessel|token_hash|:5500[,}]/);
  const digest=createHash('sha256').update(old.token).digest('hex');
  assert.equal((await pool.query('select version_id from public.owner_journey_sessions where token_hash=$1',[digest])).rows[0].version_id,v1.activeVersionId);
  await assert.rejects(api.session(origin,install,'0'.repeat(64)),{code:'FORBIDDEN'});
  await assert.rejects(api.session(origin,randomUUID(),old.token),{code:'FORBIDDEN'});
  const edited=structuredClone(draft);
  edited.steps.find(s=>s.kind==='name')!.label='Lead guest name';
  const edits:SaveJourney[]=[1,2].map(()=>({action:'save',...base(2),document:edited}));
  const race=await Promise.allSettled(edits.map(write));
  assert.equal(race.filter(v=>v.status==='fulfilled').length,1);
  assert.ok(race.some(v=>v.status==='rejected'&&v.reason.code==='CONFLICT'));
  const saved=await read();
  assert.deepEqual(saved.draft,edited);
  await assert.rejects(write({action:'save',...base(2),idempotencyKey:saved.lastMutationId!,document:draft}),{code:'CONFLICT'});
  assert.equal((await session()).versionId,old.versionId);
  const v2=await write({action:'publish',...base(3)});
  assert.notEqual(v2.activeVersionId,v1.activeVersionId);
  assert.equal(v2.installationId,install);
  assert.deepEqual(v2.versions[1],v1.versions[0]);
  const newer=await session();
  assert.equal(newer.versionId,v2.activeVersionId);
  assert.deepEqual(await api.session(origin,install,old.token),old);
  await assert.rejects(write({action:'rollback',...base(4),versionId:randomUUID()}),{code:'CONFLICT'});
  const rollback:SaveJourney={action:'rollback',...base(4),versionId:old.versionId};
  const reverted=await write(rollback);
  assert.deepEqual(await write(rollback),reverted);
  assert.deepEqual(reverted.versions,v2.versions);
  assert.deepEqual(reverted.draft,edited);
  assert.equal(reverted.activeVersionId,old.versionId);
  assert.equal((await session()).versionId,old.versionId);
  assert.deepEqual(await api.session(origin,install,newer.token),newer);
  await assert.rejects(write(publish),{code:'CONFLICT'});
  assert.deepEqual(await read(),reverted);
  const row=(await pool.query(
    'select j.flow_id,j.draft,d.config,d.revision::int rev,f.published_version_id,i.version_id,i.allowed_origins '+
    'from public.owner_journeys j join public.flows f on f.id=j.flow_id join public.flow_drafts d on d.flow_id=f.id '+
    'join public.flow_installations i on i.flow_id=f.id where j.tenant_id=$1 and j.service_id=$2',[tenant,serviceId])).rows[0];
  assert.deepEqual(row.draft,edited);
  assert.deepEqual(row.config,journeyWorkflow(edited));
  assert.equal(row.rev,5);
  assert.equal(row.version_id,old.versionId);
  assert.equal(row.published_version_id,old.versionId);
  assert.deepEqual(row.allowed_origins,[origin]);
  assert.equal((await pool.query("select count(*)::int n from public.audit_events where tenant_id=$1 and data->>'section'='journey'",[tenant])).rows[0].n,5);
  await assert.rejects(pool.query('update public.owner_journey_versions set document=$1 where version_id=$2',[edited,old.versionId]),{code:'55000'});
  await assert.rejects(pool.query("update public.flows set status='active' where id=$1",[row.flow_id]),{code:'40001'});
  await assert.rejects(pool.query('select public.issue_flow_session($1,$2,$3)',[install,'a'.repeat(64),origin]),{code:'P0002'});
  await assert.rejects(pool.query('select public.publish_flow_version($1,$2,$3,$4,$5,$6,$7)',
    [tenant,row.flow_id,5,randomUUID(),randomUUID(),row.config,JSON.stringify([origin])]),{code:'0A000'});
  assert.deepEqual((await pool.query('select public.flow_owner_list($1,$2) as data',[staff,tenant])).rows[0].data,{flows:[]});
  for(const role of ['anon','authenticated','service_role']){
    const row=(await pool.query("select has_table_privilege($1,'public.owner_journey_sessions','SELECT,INSERT,UPDATE,DELETE') direct,"+
      "has_function_privilege($1,'public.owner_journey(uuid,uuid,uuid,text,jsonb,jsonb)','EXECUTE') rpc,"+
      "has_function_privilege($1,'public.owner_journey_session(uuid,text,text,boolean)','EXECUTE') issue",[role])).rows[0];
    assert.deepEqual(row,{direct:false,rpc:role==='service_role',issue:role==='service_role'});
  }
  const conn=await pool.connect();
  try{
    await conn.query('begin');
    await conn.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:staff})]);
    await conn.query('set local role authenticated');
    for(const table of ['flows','flow_drafts','flow_versions','flow_installations']){
      assert.equal((await conn.query('select 1 from public.'+table+' where tenant_id=$1',[tenant])).rowCount,0);
    }
    await conn.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:owner})]);
    await assert.rejects(conn.query('select public.save_flow_draft($1,$2,$3,$4,$5)',
      [tenant,row.flow_id,'Legacy write',5,row.config]),{code:'0A000'});
  }finally{await conn.query('rollback');conn.release();}
  await schedule(2,{...hours,policy:{...policy,capacity:4}});
  assert.ok((await read()).publishedIssues.length);
  await assert.rejects(session(),{code:'CONFLICT'});
  await assert.rejects(write({action:'rollback',...base(5,3),versionId:newer.versionId}),{code:'CONFLICT'});
  assert.deepEqual(await api.session(origin,install,old.token),old);
  await pool.query('update public.owner_journey_sessions set expires_at=now() where token_hash=$1',[digest]);
  await assert.rejects(api.session(origin,install,old.token),{code:'FORBIDDEN'});
  await pool.query('update public.owner_journey_sessions set revoked=true where token_hash=$1',
    [createHash('sha256').update(newer.token).digest('hex')]);
  await assert.rejects(api.session(origin,install,newer.token),{code:'FORBIDDEN'});
  await inventory.write(owner,tenant,{revision:2,action:'service',service:{...service,active:false},idempotencyKey:randomUUID()});
  await assert.rejects(write({action:'publish',...base(5,3),inventoryRevision:3}),{code:'CONFLICT'});
  assert.equal((await read()).revision,5);
  // A second business owns an unrelated rental. W2 can rename the pickup
  // without changing W3 or W4 revisions, so approval must include its name.
  const rentalSetup:OwnerSetupDocument={...document,slug:'rental-'+foreign,businessType:'VEHICLE_RENTAL',
    answers:{pricingUnit:'Day',pickupLocation:'Pier',minimumMinutes:'1440',turnaroundMinutes:'60',ageRule:'No'}};
  await setup.write(foreign,{revision:0,action:'save',document:rentalSetup});
  const fleet=(await setup.write(foreign,{revision:1,action:'create',document:rentalSetup})).profile!.tenantId;
  const settings=createOperatingSettingsApi(pool);
  const move=(revision:number,id:string|null,name:string)=>settings.write(foreign,fleet,{
    action:'location',revision,idempotencyKey:randomUUID(),location:{id,name,type:'pickup',address:'1 Pier Road',active:true}});
  const locationId=(await move(0,null,'Pier')).lastLocationId!;
  const car=(await inventory.write(foreign,fleet,{action:'resource',revision:0,idempotencyKey:randomUUID(),
    resource:{id:null,name:'Car',active:true,maintenance:false,kind:'vehicle',mode:'exclusive',
      capacity:1,vehicle:{year:2025,plate:'SYN-1',make:'Rental',model:'One',odometer:1,maintenanceNote:''},
      turnaroundMinutes:60,categoryId:null,locationId}})).resources[0]!;
  const rental=(await inventory.write(foreign,fleet,{action:'service',revision:1,idempotencyKey:randomUUID(),
    service:{...service,id:null,name:'Daily',mode:'DATE_RANGE_RESOURCE',locationId,resourceId:car.id,
      capacity:1,durationMinutes:1440,rental:{periodMinutes:1440,minPeriods:1,maxPeriods:5,depositAmount:0}}})).services[0]!;
  await assert.rejects(api.read(owner,tenant,rental.id),{code:'NOT_AVAILABLE'});
  await assert.rejects(api.read(owner,fleet,rental.id),{code:'FORBIDDEN'});
  await calendar.write(foreign,fleet,{revision:0,inventoryRevision:2,timezone,idempotencyKey:randomUUID(),
    action:'schedule',schedule:business},null,1);
  await calendar.write(foreign,fleet,{revision:1,inventoryRevision:2,timezone,idempotencyKey:randomUUID(),
    action:'schedule',schedule:{...hours,targetId:rental.id,policy:{...policy,capacity:1}}},null,1);
  await api.write(foreign,fleet,{action:'save',...base(0),serviceId:rental.id,document:defaultJourney(rental)});
  const offer:SaveJourney={action:'publish',...base(1),serviceId:rental.id,reviewedTimezone:timezone};
  await assert.rejects(api.write(foreign,fleet,offer),{code:'CONFLICT'});
  await move(1,locationId,'Marina');
  const send=(name:string,id=locationId)=>api.write(foreign,fleet,{...offer,reviewedPickup:{id,name}});
  await assert.rejects(send('Pier'),{code:'CONFLICT'});
  await assert.rejects(send('Marina',randomUUID()),{code:'CONFLICT'});
  const live=await send('Marina');
  assert.equal(live.timezone,timezone);
  const rentalSession=await api.session(origin,live.installationId!,null);
  const pickup=rentalSession.contract.steps.find(s=>s.kind==='pickup_location');
  assert.deepEqual(pickup?.choices,[{id:locationId,label:'Marina'}]);
  await move(2,locationId,'Airport');
  assert.ok((await api.read(foreign,fleet,rental.id)).publishedIssues.length);
  await assert.rejects(api.session(origin,live.installationId!,null),{code:'CONFLICT'});
  assert.deepEqual(await api.session(origin,live.installationId!,rentalSession.token),rentalSession);
  await assert.rejects(api.session(origin,install,rentalSession.token),{code:'FORBIDDEN'});
  await move(3,locationId,'Marina');
  const revised=structuredClone(live.draft!);
  revised.steps.find(s=>s.kind==='name')!.label='Rental contact';
  await api.write(foreign,fleet,{...base(2),serviceId:rental.id,action:'save',document:revised});
  const editVersion=await api.write(foreign,fleet,{...offer,revision:3,idempotencyKey:randomUUID(),
    reviewedPickup:{id:locationId,name:'Marina'}});
  const check=()=>api.read(foreign,fleet,rental.id);
  const fresh=()=>api.session(origin,live.installationId!,null);
  const unrelated=await inventory.write(foreign,fleet,{action:'resource',revision:2,idempotencyKey:randomUUID(),
    resource:{...car,id:null,name:'Separate resource',vehicle:{...car.vehicle!,plate:'SYN-2'}}});
  assert.deepEqual((await check()).publishedIssues,[]);
  assert.equal((await fresh()).versionId,editVersion.activeVersionId);
  await calendar.write(foreign,fleet,{revision:2,inventoryRevision:3,timezone,idempotencyKey:randomUUID(),
    action:'schedule',schedule:{scope:'resource',targetId:unrelated.lastObjectId!,windows,special:[],policy:null}},null,1);
  const restore:SaveJourney={...base(4),serviceId:rental.id,action:'rollback',versionId:live.activeVersionId!};
  // Write CAS remains global, read compatibility is scoped to the offering.
  await assert.rejects(api.write(foreign,fleet,restore),{code:'CONFLICT'});
  assert.deepEqual((await check()).publishedIssues,[]);
  assert.equal((await fresh()).versionId,editVersion.activeVersionId);
  const original=await api.write(foreign,fleet,{...restore,inventoryRevision:3,calendarRevision:3});
  assert.deepEqual(original.publishedIssues,[]);
  assert.deepEqual((await fresh()).contract,rentalSession.contract);
  // Price does not appear in the public contract, but must invalidate the binding.
  await inventory.write(foreign,fleet,{action:'service',revision:3,idempotencyKey:randomUUID(),
    service:{...rental,price:rental.price+1}});
  assert.ok((await check()).publishedIssues.length);
  await assert.rejects(fresh(),{code:'CONFLICT'});
  await assert.rejects(api.write(foreign,fleet,{...restore,revision:5,inventoryRevision:4,calendarRevision:3,
    idempotencyKey:randomUUID(),versionId:editVersion.activeVersionId!}),{code:'CONFLICT'});
  assert.equal((await check()).revision,5);
  assert.deepEqual(await api.session(origin,live.installationId!,rentalSession.token),rentalSession);
  await pool.query("delete from public.tenant_members where user_id=$1 and tenant_id=$2",[owner,tenant]);
  await assert.rejects(api.read(owner,tenant,serviceId),{code:'FORBIDDEN'});
}
