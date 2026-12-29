import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {defaultJourney,type SiteProfile,type ChangeWebsite,type OwnerJourney} from '@lumin/workflow';
import type {OwnerSetupDocument} from '@lumin/contracts';
import {createOwnerCalendarApi} from './owner-calendar';
import {createOwnerInventoryApi} from './owner-inventory';
import {createOwnerSetupApi} from './owner-setup';
import {createOwnerJourneyApi} from './owner-journey';
import {createWebsiteApi} from './website-adaptation';

export async function testWebsiteAdaptation(pool:Pool){
  assert.ok(['127.0.0.1','localhost'].includes(pool.options.host??process.env.PGHOST??''));
  assert.match((await pool.query('select current_database() db')).rows[0].db,/^lumin_phase_a_(business|wave1)_/);
  const checkout='https://checkout.wave6.example.test',timezone='America/Aruba';
  const origin='https://island.example.test',other='https://island-two.example.test';
  const journey=createOwnerJourneyApi(pool,checkout),setup=createOwnerSetupApi(pool);
  const inventory=createOwnerInventoryApi(pool),calendar=createOwnerCalendarApi(pool);
  const owner=randomUUID(),staff=randomUUID(),foreign=randomUUID();
  await pool.query("insert into auth.users(id,email) select u,u::text||'@example.test' from unnest($1::uuid[]) t(u)",[[owner,staff,foreign]]);
  const document:OwnerSetupDocument={
    step:'review',source:'manual',websiteUrl:'',businessType:'TOURS_EXPERIENCES',timezone,
    name:'Island test',slug:'island-'+owner,currency:'USD',facts:[],
    answers:{allocation:'Both',schedule:'Mixed',maxGuests:'8',paymentPolicy:'Full payment'},
  };
  await setup.write(owner,{revision:0,action:'save',document});
  const tenant=(await setup.write(owner,{revision:1,action:'create',document})).profile!.tenantId;
  await pool.query("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_STAFF')",[tenant,staff]);
  const vessel=(await inventory.write(owner,tenant,{action:'resource',revision:0,idempotencyKey:randomUUID(),
    resource:{id:null,name:'Internal vessel name',active:true,maintenance:false,kind:'vessel',mode:'pooled',
      capacity:8,vehicle:null,turnaroundMinutes:10,categoryId:null,locationId:null}})).resources[0]!;
  const service=(await inventory.write(owner,tenant,{action:'service',revision:1,idempotencyKey:randomUUID(),
    service:{id:null,name:'Sail',description:'Private metadata',mode:'SCHEDULED_CAPACITY',active:true,price:5500,taxRateBp:0,
      durationMinutes:60,capacity:8,turnaroundMinutes:0,resourceId:vessel.id,categoryId:null,locationId:null,
      questions:[],addons:[],detailing:null,rental:null}})).services[0]!;
  const serviceId=service.id;
  const key=()=>({idempotencyKey:randomUUID()});
  const windows=Array.from({length:7},(_,weekday)=>({weekday,startMinute:540,endMinute:1080}));
  const policy={leadTimeMinutes:0,horizonDays:30,slotIntervalMinutes:30,capacity:8,prepMinutes:10,cleanupMinutes:15,travelMinutes:5};
  await calendar.write(owner,tenant,{action:'schedule',revision:0,inventoryRevision:2,timezone,...key(),
    schedule:{scope:'business',targetId:null,windows,special:[],policy:null}},null,1);
  await calendar.write(owner,tenant,{action:'schedule',revision:1,inventoryRevision:2,timezone,...key(),
    schedule:{scope:'service',targetId:serviceId,windows:[],special:[],policy}},null,1);
  const publish=async(revision:number,label:string)=>{
    const fields={serviceId,inventoryRevision:2,calendarRevision:2};
    const draft=defaultJourney(service);
    draft.steps.find(step=>step.kind==='name')!.label=label;
    await journey.write(owner,tenant,{...fields,...key(),revision,action:'save',document:draft});
    return journey.write(owner,tenant,{...fields,...key(),revision:revision+1,action:'publish',reviewedTimezone:timezone});
  };
  const web=createWebsiteApi(pool,checkout);
  const read=()=>web.read(owner,tenant,serviceId);
  const write=(change:ChangeWebsite)=>web.write(owner,tenant,change);
  const profile:SiteProfile={origin,platform:'framer',headingFont:'Georgia',bodyFont:'Inter',
    primary:'#005847',secondary:'#ccff00',surface:'#ffffff',text:'#182332',radius:18,spacing:16,
    button:'solid',input:'outlined',card:'raised',motion:'subtle',mobile:390,tablet:768,desktop:1280,
    componentRefs:['Header','Cards/Tour']};
  const save=(revision:number,p:SiteProfile):ChangeWebsite=>({...key(),action:'save',revision,serviceId,profile:p});
  const install=(revision:number,current:OwnerJourney):ChangeWebsite=>({...key(),action:'install',revision,serviceId,
    installationId:current.installationId!,versionId:current.activeVersionId!});
  const first=save(0,profile);
  const state=await read();
  assert.equal(state.profile,null);
  assert.equal(state.installation,null);
  assert.equal(state.health,'UNKNOWN');
  for(const user of [staff,foreign]){
    await assert.rejects(web.read(user,tenant,serviceId),{code:'FORBIDDEN'});
    await assert.rejects(web.write(user,tenant,first),{code:'FORBIDDEN'});
  }
  await assert.rejects(web.read(owner,tenant,randomUUID()),{code:'NOT_AVAILABLE'});
  await assert.rejects(write({...first,price:0} as unknown as ChangeWebsite),{code:'INVALID_REQUEST'});
  const [saved,retry]=await Promise.all([write(first),write(first)]);
  assert.deepEqual(retry,saved);
  assert.deepEqual(saved.profile,profile);
  assert.equal(saved.revision,1);
  assert.deepEqual(await read(),saved);
  await assert.rejects(write({action:'install',revision:1,serviceId,...key(),installationId:randomUUID(),
    versionId:randomUUID()}),{code:'CONFLICT'});
  const v1=await publish(0,'Lead guest');
  const bind=install(1,v1);
  await assert.rejects(write({...bind,versionId:randomUUID()} as ChangeWebsite),{code:'CONFLICT'});
  const [bound,repeat]=await Promise.all([write(bind),write(bind)]);
  assert.deepEqual(bound,repeat);
  assert.equal(bound.health,'UNKNOWN');
  const site=bound.installation!.siteId;
  const authorized=createWebsiteApi(pool,checkout,{testBookingSiteIds:[site]});
  const unauthorized=createWebsiteApi(pool,checkout,{testBookingSiteIds:[randomUUID()]});
  const availability=async()=>({
    allowlisted:(await authorized.read(owner,tenant,serviceId)).testBookingAvailable,
    foreign:(await unauthorized.read(owner,tenant,serviceId)).testBookingAvailable,
    disabled:(await read()).testBookingAvailable,
  });
  assert.deepEqual(await availability(),{allowlisted:undefined,foreign:undefined,disabled:undefined});
  await assert.rejects(authorized.read(staff,tenant,serviceId),{code:'FORBIDDEN'});
  await assert.rejects(authorized.write(owner,tenant,{...save(2,profile),testBookingAvailable:true} as unknown as ChangeWebsite),{code:'INVALID_REQUEST'});
  assert.notEqual(site,v1.installationId);
  assert.equal(bound.lastMutationId,bind.idempotencyKey);
  await assert.rejects(write(install(2,v1)),{code:'CONFLICT'});
  await assert.rejects(web.session(other,site),{code:'FORBIDDEN'});
  await assert.rejects(web.session(origin,v1.installationId!),{code:'FORBIDDEN'});
  await assert.rejects(journey.session(checkout,site,null),{code:'FORBIDDEN'});
  const load=()=>web.session(origin,site);
  const page=await load();
  assert.deepEqual(page,{siteId:site,installationId:v1.installationId,versionId:v1.activeVersionId,
    profile,revision:2,contract:v1.versions[0]!.contract});
  assert.doesNotMatch(JSON.stringify(page),/Internal vessel|Private metadata|"token"|token_hash|:5500[,}]/);
  assert.equal((await read()).health,'HEALTHY');
  assert.deepEqual(await availability(),{allowlisted:true,foreign:undefined,disabled:undefined});
  assert.equal('testBookingAvailable' in page,false);
  const otherOwner=randomUUID();
  await pool.query('insert into auth.users(id,email) values($1,$2)',[otherOwner,otherOwner+'@example.test']);
  await pool.query("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_OWNER')",[tenant,otherOwner]);
  assert.deepEqual(await web.read(otherOwner,tenant,serviceId),{...await read(),lastMutationId:null});
  await assert.rejects(web.write(otherOwner,tenant,bind),{code:'CONFLICT'});
  const proof=(await pool.query('select profile_revision,publication_revision,last_loaded_at from public.website_installations where id=$1',[site])).rows[0];
  assert.equal(proof.profile_revision,1);
  assert.equal(proof.publication_revision,2);
  assert.ok(proof.last_loaded_at);
  assert.deepEqual((await pool.query('select revoked from public.owner_journey_sessions where tenant_id=$1',[tenant])).rows,[{revoked:true}]);
  await pool.query("update public.website_installations set last_loaded_at=now()-interval '16 minutes' where id=$1",[site]);
  assert.equal((await read()).health,'UNKNOWN');
  assert.deepEqual(await availability(),{allowlisted:undefined,foreign:undefined,disabled:undefined});
  await load();
  assert.equal((await availability()).allowlisted,true);
  const styles=[save(2,{...profile,radius:14}),save(2,{...profile,radius:20})];
  const edits=await Promise.allSettled(styles.map(write));
  assert.equal(edits.filter(r=>r.status==='fulfilled').length,1);
  assert.ok(edits.some(r=>r.status==='rejected'&&r.reason.code==='CONFLICT'));
  const restyled=await read();
  assert.equal(restyled.installation?.siteId,site);
  assert.equal(restyled.health,'UNKNOWN');
  await assert.rejects(write({...save(2,profile),idempotencyKey:restyled.lastMutationId!}),{code:'CONFLICT'});
  assert.deepEqual((await load()).profile,restyled.profile);
  assert.equal((await read()).health,'HEALTHY');
  // Race a profile edit against a fresh private preview proof. A stale response
  // may never certify that the latest profile was successfully loaded.
  let raced=false;
  const changed=createWebsiteApi({connect:async()=>{
    const client=await pool.connect();
    return {release:(broken:boolean)=>client.release(broken),query:async(sql:string,args?:unknown[])=>{
      if(!raced&&sql.startsWith('select public.owner_journey_session(')){
        raced=true;
        await write(save(3,{...profile,spacing:20}));
      }
      return client.query(sql,args);
    }};
  }} as unknown as Pool,checkout);
  await assert.rejects(changed.session(origin,site),{code:'CONFLICT'});
  assert.ok(raced);
  assert.equal((await pool.query('select 1 from public.owner_journey_sessions where tenant_id=$1 and not revoked',[tenant])).rowCount,0);
  assert.equal((await read()).health,'UNKNOWN');
  assert.equal((await load()).profile.spacing,20);
  const moved=await write(save(4,{...profile,origin:other}));
  assert.equal(moved.health,'UPDATE_REQUIRED');
  assert.equal((await availability()).allowlisted,undefined);
  assert.equal(moved.installation!.siteId,site);
  await assert.rejects(load(),{code:'CONFLICT'});
  await assert.rejects(web.session(other,site),{code:'FORBIDDEN'});
  const replacement=await write(install(5,v1));
  const second=replacement.installation!.siteId;
  assert.notEqual(second,site);
  await assert.rejects(load(),{code:'FORBIDDEN'});
  assert.equal((await web.session(other,second)).versionId,v1.activeVersionId);
  assert.equal((await read()).health,'HEALTHY');
  assert.equal((await availability()).allowlisted,undefined,'An old allowlisted site must not authorize its replacement');
  const v2=await publish(2,'New lead guest label');
  assert.equal((await read()).health,'UPDATE_REQUIRED');
  await assert.rejects(web.session(other,second),{code:'CONFLICT'});
  await assert.rejects(write(install(6,v1)),{code:'CONFLICT'});
  const latest=await write(install(6,v2));
  const third=latest.installation!.siteId;
  assert.notEqual(third,second);
  await assert.rejects(web.session(other,second),{code:'FORBIDDEN'});
  assert.deepEqual((await web.session(other,third)).contract,v2.versions[0]!.contract);
  const rows=await pool.query('select id from public.website_installations where tenant_id=$1 and active',[tenant]);
  assert.deepEqual(rows.rows,[{id:third}]);
  assert.equal((await pool.query('select 1 from public.website_adaptation_receipts where tenant_id=$1',[tenant])).rowCount,7);
  assert.equal((await pool.query("select 1 from public.audit_events where tenant_id=$1 and data->>'section'='website'",[tenant])).rowCount,7);
  await inventory.write(owner,tenant,{...key(),revision:2,action:'service',service:{...service,price:service.price+1}});
  assert.equal((await read()).health,'BROKEN');
  await assert.rejects(web.session(other,third),{code:'CONFLICT'});
  for(const table of ['bookings','payments','resource_reservations','capacity_holds']){
    assert.equal((await pool.query('select 1 from public.'+table+' where tenant_id=$1',[tenant])).rowCount,0);
  }
  for(const role of ['anon','authenticated','service_role']){
    const permissions=(await pool.query(
      "select has_table_privilege($1,'public.website_installations','SELECT,INSERT,UPDATE,DELETE') direct,"+
      "has_function_privilege($1,'public.owner_website(uuid,uuid,uuid,text,jsonb,jsonb)','EXECUTE') rpc,"+
      "has_function_privilege($1,'public.website_preview(uuid,text,text,jsonb)','EXECUTE') issue",[role])).rows[0];
    assert.deepEqual(permissions,{direct:false,rpc:role==='service_role',issue:role==='service_role'});
  }
  await pool.query("delete from public.tenant_members where user_id=$1 and tenant_id=$2",[owner,tenant]);
  await assert.rejects(read(),{code:'FORBIDDEN'});
}
