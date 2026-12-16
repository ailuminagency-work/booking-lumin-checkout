import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import type {OwnerSetupDocument, SaveOperatingSettings} from '@lumin/contracts';
import {createOwnerSetupApi} from './owner-setup';
import {createOperatingSettingsApi} from './operating-settings';

export async function testOperatingSettings(pool:Pool){
  assert.ok(['127.0.0.1','localhost'].includes(pool.options.host??process.env.PGHOST??''));
  const db=(await pool.query('select current_database() as name')).rows[0];
  assert.match(db.name,/^lumin_phase_a_(business|wave1)_/);
  const a=randomUUID(),b=randomUUID(),staff=randomUUID(),other=randomUUID(),otherLocation=randomUUID();
  await pool.query("insert into auth.users(id,email) select id,id::text||'@example.test' from unnest($1::uuid[]) t(id)",[[a,b,staff]]);
  const setup=createOwnerSetupApi(pool),api=createOperatingSettingsApi(pool);
  const document:OwnerSetupDocument={
    step:'review',source:'website',websiteUrl:'https://first.example.test/',businessType:'HOUSEKEEPING',
    name:'First',slug:'business-'+a,timezone:'UTC',currency:'USD',facts:[],
    answers:{durationMinutes:'60',serviceArea:'Downtown',crewCapacity:'2'},
  };
  await setup.write(a,{document,revision:0,action:'save'});
  const receipt=await setup.write(a,{document,revision:1,action:'create'});
  const tenant=receipt.profile!.tenantId;
  await pool.query("insert into public.tenants(id,name,slug,timezone,currency) values($1,'Other',$2,'UTC','USD')",[other,'other-'+b]);
  await pool.query("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_STAFF'),($3,$4,'BUSINESS_OWNER')",[tenant,staff,other,b]);
  await pool.query("insert into public.locations(id,tenant_id,name) values($1,$2,'Foreign')",[otherLocation,other]);
  await pool.query("insert into public.tenant_settings(tenant_id,settings) values($1,'{\"preserve\":true}')",[tenant]);
  const read=()=>api.read(a,tenant);
  const save=(input:SaveOperatingSettings)=>api.write(a,tenant,input);
  const identity:SaveOperatingSettings={
    revision:0,idempotencyKey:randomUUID(),action:'identity',name:'Îles and Co',email:'contact@example.test',
    phone:'+1 (202) 555-0101',websiteUrl:'https://second.example.test',locale:'en-us',timezone:'America/Aruba',acknowledgeTimezone:true,
  };
  const initial=await read();
  assert.equal(initial.revision,0);
  assert.equal(initial.setupSource,'website');
  assert.equal(initial.setupWebsiteUrl,document.websiteUrl);
  assert.equal(initial.timezoneLocked,false);
  assert.equal(initial.businessType,document.businessType);
  for(const role of ['anon','authenticated','service_role']){
    const access=(await pool.query("select has_table_privilege($1,'public.operating_settings_mutations','SELECT, INSERT, UPDATE, DELETE') as direct,has_function_privilege($1,'public.operating_settings(uuid,uuid,jsonb)','EXECUTE') as rpc,has_table_privilege($1,'public.tenant_settings','INSERT,UPDATE,DELETE') as settings,has_table_privilege($1,'public.locations','INSERT,UPDATE,DELETE') as locations",[role])).rows[0];
    assert.equal(access.direct,false);
    assert.equal(access.rpc,role==='service_role');
    if(role!=='service_role')assert.equal(access.settings||access.locations,false);
  }
  for(const actor of [staff,b]){
    await assert.rejects(api.read(actor,tenant),{code:'FORBIDDEN'});
    await assert.rejects(api.write(actor,tenant,identity),{code:'FORBIDDEN'});
  }
  await assert.rejects(save({...identity,acknowledgeTimezone:false}),{code:'INVALID_REQUEST'});
  await assert.rejects(save({...identity,currency:'EUR'} as SaveOperatingSettings),{code:'INVALID_REQUEST'});
  assert.deepEqual(await read(),initial);
  const [updated,replay]=await Promise.all([save(identity),save(identity)]);
  assert.deepEqual(updated,replay);
  assert.deepEqual(await read(),updated);
  assert.equal(updated.name,identity.name);
  assert.equal(updated.timezone,identity.timezone);
  assert.equal(updated.locale,'en-US');
  assert.equal(updated.phone,'+12025550101');
  assert.equal(updated.websiteUrl,identity.websiteUrl+'/');
  assert.equal(updated.setupWebsiteUrl,document.websiteUrl);
  assert.deepEqual(await setup.read(a),receipt);
  assert.deepEqual(await setup.write(a,{document,revision:1,action:'create'}),receipt);
  await assert.rejects(save({...identity,name:'Reused key'}),{code:'CONFLICT'});
  await assert.rejects(save({...identity,idempotencyKey:randomUUID()}),{code:'CONFLICT'});
  const add:SaveOperatingSettings={revision:1,idempotencyKey:randomUUID(),action:'location',
    location:{id:null,type:'shop',name:'North',address:'North Street 12',active:true}};
  await assert.rejects(save({...add,location:{...add.location,id:otherLocation}}),{code:'NOT_AVAILABLE'});
  const [created,again]=await Promise.all([save(add),save(add)]);
  assert.deepEqual(created,again);
  assert.ok(created.lastLocationId);
  assert.deepEqual(created.locations,[{...add.location,id:created.lastLocationId}]);
  const edit:SaveOperatingSettings={...add,revision:2,idempotencyKey:randomUUID(),
    location:{...created.locations[0]!,name:'North office',type:'office',active:false}};
  const after=await save(edit);
  assert.deepEqual(after.locations,[edit.location]);
  await assert.rejects(save({...edit,revision:3}),{code:'CONFLICT'});
  const reopened=await save({...edit,revision:3,idempotencyKey:randomUUID(),location:{...edit.location,active:true}});
  assert.equal(reopened.locations.length,1);
  assert.equal(reopened.locations[0]!.id,created.lastLocationId);
  assert.equal(reopened.locations[0]!.active,true);
  const defaults:SaveOperatingSettings={revision:4,idempotencyKey:randomUUID(),action:'defaults',
    defaults:{leadTimeMinutes:120,horizonDays:20,slotIntervalMinutes:30}};
  const races=await Promise.allSettled([save(defaults),save({...defaults,idempotencyKey:randomUUID()})]);
  assert.equal(races.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(races.filter(r=>r.status==='rejected'&&r.reason.code==='CONFLICT').length,1);
  assert.deepEqual((await read()).defaults,defaults.defaults);
  assert.equal((await save({...defaults,defaults:null,revision:5,idempotencyKey:randomUUID()})).defaults,null);
  await pool.query("insert into public.services(tenant_id,archetype,name,currency) values($1,'simple','Test','USD')",[tenant]);
  assert.equal((await read()).timezoneLocked,true);
  await assert.rejects(save({...identity,revision:6,idempotencyKey:randomUUID(),timezone:'UTC'}),{code:'CONFLICT'});
  assert.equal((await read()).revision,6);
  const usage=await pool.query('select settings from public.tenant_settings where tenant_id=$1',[tenant]);
  assert.equal(usage.rows[0].settings.preserve,true);
  assert.equal(usage.rows[0].settings.operating.revision,6);
  const audit=await pool.query("select data from public.audit_events where tenant_id=$1 and name='tenant.settings_updated'",[tenant]);
  assert.equal(audit.rowCount,6);
  for(const event of audit.rows)assert.deepEqual(Object.keys(event.data).sort(),['actorId','revision','section']);
  for(const table of ['availability_rules','scheduling_policies','bookings','payments']){
    assert.equal((await pool.query('select 1 from public.'+table+' where tenant_id=$1',[tenant])).rowCount,0);
  }
  assert.equal((await api.read(b,other)).locations[0]!.name,'Foreign');
  await pool.query("update public.tenants set status='suspended' where id=$1",[tenant]);
  await assert.rejects(read(),{code:'FORBIDDEN'});
  await assert.rejects(save(identity),{code:'FORBIDDEN'});
  console.log('PASS Wave 2 owner settings: normalized identity, creation receipt, actor isolation, defaults, locations, replay, timezone lock and redacted audit');
}
