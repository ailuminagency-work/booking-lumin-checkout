import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {createPricingEngine} from '@lumin/core';
import {
  Selection,toInventoryService,type InventoryResource,type InventoryService,
  type OwnerSetupDocument,type SaveOwnerInventory,
} from '@lumin/contracts';
import {createOwnerSetupApi} from './owner-setup';
import {createOperatingSettingsApi} from './operating-settings';
import {createOwnerInventoryApi} from './owner-inventory';

type NewService=Omit<InventoryService,'id'>&{id:null};
type NewResource=Omit<InventoryResource,'id'>&{id:null};
const service:NewService={
  id:null,name:'Test',description:'Synthetic service',active:true,mode:'TIME_SLOT_SERVICE',
  price:12000,durationMinutes:60,taxRateBp:0,locationId:null,resourceId:null,categoryId:null,
  capacity:1,turnaroundMinutes:0,addons:[],questions:[],detailing:null,rental:null,
};
const resource:NewResource={
  id:null,name:'Unit',kind:'equipment',mode:'exclusive',capacity:1,
  active:true,maintenance:false,locationId:null,categoryId:null,turnaroundMinutes:0,vehicle:null,
};

export async function testOwnerInventory(pool:Pool){
  assert.ok(['127.0.0.1','localhost'].includes(pool.options.host??process.env.PGHOST??''));
  assert.match((await pool.query('select current_database() db')).rows[0].db,/^lumin_phase_a_(business|wave1)_/);
  const api=createOwnerInventoryApi(pool),setup=createOwnerSetupApi(pool),settings=createOperatingSettingsApi(pool);
  const key=()=>({idempotencyKey:randomUUID()});
  async function actor(){
    const id=randomUUID();
    await pool.query("insert into auth.users(id,email) values($1,$2)",[id,id+'@example.test']);
    return id;
  }
  async function owner(businessType:OwnerSetupDocument['businessType'],answers:Record<string,string>){
    const user=await actor();
    const document:OwnerSetupDocument={
      step:'review',source:'manual',websiteUrl:'',businessType,name:'Synthetic',slug:'catalog-'+user,
      timezone:'UTC',currency:'USD',facts:[],answers,
    };
    await setup.write(user,{action:'save',revision:0,document});
    const tenant=(await setup.write(user,{action:'create',revision:1,document})).profile!.tenantId;
    const {lastLocationId}=await settings.write(user,tenant,{...key(),action:'location',revision:0,
      location:{id:null,name:'Main',type:'pickup',active:true,address:'Fixture Road 1'}});
    assert.ok(lastLocationId);
    const read=()=>api.read(user,tenant);
    assert.equal((await read()).revision,0);
    return {user,tenant,locationId:lastLocationId,read,save:(input:SaveOwnerInventory)=>api.write(user,tenant,input)};
  }
  const a=await owner('AUTO_DETAILING',{serviceMode:'Both',serviceArea:'Central',durationMinutes:'60',capacityModel:'Bays'});
  const b=await owner('VEHICLE_RENTAL',{pricingUnit:'Day',pickupLocation:'Airport',minimumMinutes:'1440',turnaroundMinutes:'60',ageRule:'No'});
  const c=await owner('TOURS_EXPERIENCES',{allocation:'Both',schedule:'Mixed',maxGuests:'42',paymentPolicy:'Full payment'});
  const staff=await actor();
  await pool.query("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_STAFF')",[a.tenant,staff]);
  const request:SaveOwnerInventory={...key(),action:'service',revision:0,service:{
    ...service,name:'Complete detail',mode:'CONFIGURABLE_PACKAGE',locationId:a.locationId,
    detailing:{serviceMode:'Both',serviceArea:'Central',mobileSurcharge:1000,vehicles:[{id:'sedan',label:'Sedan',multiplierBp:10000}]},
    addons:[{id:'wax',name:'Wax',price:500}],
    questions:[{id:'finish',prompt:'Finish',kind:'single_choice',required:true,choices:[{id:'gloss',label:'Gloss',priceDelta:200}],unitPrice:0,minQty:0,maxQty:1}],
  }};
  for(const user of [staff,b.user]){
    await assert.rejects(api.read(user,a.tenant),{code:'FORBIDDEN'});
    await assert.rejects(api.write(user,a.tenant,request),{code:'FORBIDDEN'});
  }
  for(const role of ['anon','authenticated','service_role']){
    const row=(await pool.query("select has_table_privilege($1,'public.inventory_receipts','SELECT,INSERT,UPDATE,DELETE') direct,has_function_privilege($1,'public.owner_inventory(uuid,uuid,jsonb,jsonb)','EXECUTE') rpc",[role])).rows[0];
    assert.deepEqual(row,{direct:false,rpc:role==='service_role'});
  }
  await assert.rejects(a.save({...request,service:{...request.service,locationId:b.locationId}}),{code:'INVALID_REQUEST'});
  await assert.rejects(b.save({...request,service:{...request.service,locationId:null}}),{code:'INVALID_REQUEST'});
  const [first,replay]=await Promise.all([a.save(request),a.save(request)]);
  assert.deepEqual(first,replay);
  assert.deepEqual(await a.read(),first);
  assert.equal(first.services.length,1);
  await assert.rejects(a.save({...request,service:{...request.service,price:1}}),{code:'CONFLICT'});
  await assert.rejects(a.save({...request,...key()}),{code:'CONFLICT'});
  const saved=first.services[0]!;
  assert.deepEqual(saved,{...request.service,id:first.lastObjectId});
  const sql=async(query:string)=>(await pool.query(query,[saved.id])).rows;
  assert.deepEqual(await sql('select active,base_price::integer,archetype from public.services where id=$1'),
    [{active:false,base_price:0,archetype:'configurable'}]);
  assert.deepEqual((await sql('select question_key from public.service_questions where service_id=$1 order by sort_order')).map(r=>r.question_key),
    ['package','vehicle','location','finish']);
  await assert.rejects(sql('update public.services set active=true where id=$1'),{code:'40001'});
  await assert.rejects(sql('update public.service_addons set price=0 where service_id=$1'),{code:'40001'});
  await assert.rejects(sql('delete from public.service_questions where service_id=$1'),{code:'40001'});
  await assert.rejects(settings.write(a.user,a.tenant,{...key(),action:'location',revision:1,
    location:{id:a.locationId,name:'Main',type:'pickup',active:false,address:'Fixture Road 1'}}),{code:'CONFLICT'});

  // Historical pricing belongs to the booking. Reprice the service through
  // the same editor, read through a fresh adapter, compare persisted facts.
  const selection=Selection.parse({serviceId:saved.id,addonIds:['wax'],answers:{
    package:{choiceIds:['package']},vehicle:{choiceIds:['sedan']},location:{choiceIds:['mobile']},finish:{choiceIds:['gloss']},
  }});
  const quote=(input:InventoryService)=>createPricingEngine().price(toInventoryService(input,a.tenant,'USD')!,selection);
  const pricing=quote(saved);
  assert.equal(pricing.total.amount,13700);
  const booking=randomUUID();
  await pool.query("insert into public.bookings(id,tenant_id,reference,state,selection,pricing,slot_start,slot_end,idempotency_key) values($1,$2,$3,'completed',$4,$5,now()-interval '2 days',now()-interval '47 hours',$3)",
    [booking,a.tenant,randomUUID(),selection,pricing]);
  const changed=await a.save({...key(),action:'service',revision:1,service:{...saved,price:14000}});
  assert.deepEqual(await createOwnerInventoryApi(pool).read(a.user,a.tenant),changed);
  assert.equal(quote(changed.services[0]!).total.amount,15700);
  assert.deepEqual((await pool.query('select selection,pricing,state from public.bookings where id=$1',[booking])).rows,
    [{selection,pricing,state:'completed'}]);
  assert.equal((await sql("select (choices->0->>'priceDelta')::integer price from public.service_questions where service_id=$1 and question_key='package'"))[0].price,14000);
  await assert.rejects(a.save(request),{code:'CONFLICT'});
  // Wave 2 policies and Wave 3 bindings use separate revisions but share the
  // same tenant lock. Disabled history may keep a retired location.
  assert.equal((await settings.read(a.user,a.tenant)).timezoneLocked,true);
  await assert.rejects(settings.write(a.user,a.tenant,{...key(),revision:1,action:'identity',name:'Synthetic',
    phone:'+12025550101',email:'',websiteUrl:'',locale:'en-US',timezone:'America/Aruba',acknowledgeTimezone:true}),{code:'CONFLICT'});
  const disabled={...changed.services[0]!,active:false};
  await a.save({...key(),action:'service',revision:2,service:disabled});
  await settings.write(a.user,a.tenant,{...key(),action:'location',revision:1,
    location:{id:a.locationId,name:'Main',type:'pickup',active:false,address:'Fixture Road 1'}});
  const retired=await a.read();
  assert.equal(retired.locations[0]?.active,false);
  assert.equal(retired.services[0]?.locationId,a.locationId);
  await assert.rejects(a.save({...key(),action:'service',revision:3,service:{...disabled,active:true}}),{code:'INVALID_REQUEST'});
  await assert.rejects(a.save({...key(),action:'service',revision:3,service:{...disabled,id:null}}),{code:'INVALID_REQUEST'});
  await a.save({...key(),action:'service',revision:3,service:{...disabled,name:'Archived service'}});
  await a.save({...key(),action:'service',revision:4,service:{...disabled,locationId:null}});
  const scoped=await pool.connect();
  try{
    for(const [user,count] of [[a.user,1],[b.user,0],[staff,0]] as const){
      await scoped.query('begin');
      await scoped.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:user,role:'authenticated'})]);
      await scoped.query('set local role authenticated');
      assert.equal((await scoped.query('select id from public.services where id=$1',[saved.id])).rowCount,count);
      assert.equal((await scoped.query('select id from public.service_addons where service_id=$1',[saved.id])).rowCount,count);
      await scoped.query('rollback');
    }
    await scoped.query('begin');
    await scoped.query('set local role anon');
    assert.equal((await scoped.query('select id from public.services where id=$1',[saved.id])).rowCount,0);
  }finally{
    await scoped.query('rollback');
    scoped.release();
  }

  const category=(await b.save({...key(),action:'category',revision:0,category:{id:null,name:'SUV',description:'Airport fleet',active:true}})).categories[0]!;
  const fleet:NewResource={...resource,kind:'vehicle',name:'Unit one',categoryId:category.id,locationId:b.locationId,
    vehicle:{make:'Example',model:'Synthetic',year:2025,plate:'EX-1',odometer:1000,maintenanceNote:''}};
  const vehicle=(await b.save({...key(),action:'resource',revision:1,resource:fleet})).resources[0]!;
  await assert.rejects(b.save({...key(),action:'resource',revision:2,resource:fleet}),{code:'INVALID_REQUEST'});
  const rental:NewService={...service,name:'Daily rate',mode:'DATE_RANGE_RESOURCE',durationMinutes:1440,
    rental:{periodMinutes:1440,minPeriods:1,maxPeriods:30,depositAmount:1000},locationId:b.locationId,categoryId:category.id,turnaroundMinutes:60};
  await assert.rejects(c.save({...key(),action:'service',revision:0,service:{...rental,locationId:c.locationId}}),{code:'INVALID_REQUEST'});
  const rate=(await b.save({...key(),action:'service',revision:2,service:rental})).services[0]!;
  assert.deepEqual((await pool.query('select * from public.service_resources where service_id=$1',[rate.id])).rows,[]);
  assert.equal((await pool.query("select rental->>'pricePerPeriod' price from public.services where id=$1",[rate.id])).rows[0].price,'12000');
  const paused=await b.save({...key(),action:'resource',revision:3,resource:{...vehicle,maintenance:true}});
  assert.deepEqual(await b.read(),paused);
  assert.equal((await pool.query('select active from public.resources where id=$1',[vehicle.id])).rows[0].active,false);
  await assert.rejects(b.save({...key(),action:'service',revision:4,service:rental}),{code:'INVALID_REQUEST'});
  const reserved=randomUUID();
  await pool.query("insert into public.bookings(id,tenant_id,reference,selection,slot_start,slot_end,idempotency_key) values($1,$2,$3,$4,now()+interval '1 day',now()+interval '2 days',$3)",
    [reserved,b.tenant,randomUUID(),{serviceId:rate.id}]);
  const reserve=async()=>(await pool.query("select result from lumin.reserve_resource($1,$2,now()+interval '1 day',now()+interval '2 days',$3,interval '10 minutes')",
    [b.tenant,vehicle.id,reserved])).rows[0].result;
  assert.equal(await reserve(),'NO_CAPACITY');
  await b.save({...key(),action:'resource',revision:4,resource:vehicle});
  assert.equal(await reserve(),'GRANTED');
  await assert.rejects(settings.write(b.user,b.tenant,{...key(),action:'location',revision:1,
    location:{id:b.locationId,name:'Main',type:'pickup',active:true,address:'Moved Road 2'}}),{code:'CONFLICT'});
  await assert.rejects(b.save({...key(),action:'resource',revision:5,resource:{...vehicle,maintenance:true}}),{code:'CONFLICT'});
  await assert.rejects(b.save({...key(),action:'service',revision:5,service:{...rate,price:18000}}),{code:'CONFLICT'});
  assert.equal((await b.read()).revision,5);

  const boat=(await c.save({...key(),action:'resource',revision:0,resource:{...resource,kind:'vessel',name:'Catamaran',locationId:c.locationId}})).resources[0]!;
  const shared=(await c.save({...key(),action:'resource',revision:1,resource:{...resource,kind:'vessel',name:'Shared tour',mode:'pooled',capacity:42}})).resources[1]!;
  const catamaran:NewService={...service,name:'Private sail',mode:'EXCLUSIVE_RESOURCE_SLOT',resourceId:boat.id,capacity:42};
  await c.save({...key(),action:'service',revision:2,service:catamaran});
  await assert.rejects(c.save({...key(),action:'service',revision:3,service:{...catamaran,resourceId:shared.id}}),{code:'INVALID_REQUEST'});
  const tour:NewService={...service,name:'Shared sail',mode:'SCHEDULED_CAPACITY',resourceId:shared.id,capacity:42,price:4000};
  await assert.rejects(c.save({...key(),action:'service',revision:3,service:{...tour,capacity:43}}),{code:'INVALID_REQUEST'});
  await c.save({...key(),action:'service',revision:3,service:tour});
  await c.save({...key(),action:'service',revision:4,service:{...rental,locationId:c.locationId,categoryId:null,resourceId:boat.id}});
  const all=await c.save({...key(),action:'service',revision:5,service:{...service,name:'Experience group',active:false,price:0,durationMinutes:0,mode:'RESERVATION_GROUP'}});
  assert.deepEqual(await c.read(),all);
  assert.equal(all.services.length,4);
  assert.equal((await pool.query('select count(*)::integer n from public.service_resources where tenant_id=$1',[c.tenant])).rows[0].n,3);
  assert.equal((await pool.query("select count(*)::integer n from public.audit_events where tenant_id=$1 and data->>'section'='inventory'",[c.tenant])).rows[0].n,6);
  // Switching a direct requirement removes the old link. Pause the unit,
  // deactivate its offer, explicitly unlink, then allow reassignment.
  const replacement=(await c.save({...key(),action:'resource',revision:6,resource:{...resource,kind:'vessel',name:'Standby'}})).resources[2]!;
  const linked={...all.services[0]!,resourceId:replacement.id};
  await c.save({...key(),action:'service',revision:7,service:linked});
  const bindings=async()=>(await pool.query('select resource_id from public.service_resources where service_id=$1',[linked.id])).rows;
  assert.deepEqual(await bindings(),[{resource_id:replacement.id}]);
  const pausedUnit={...replacement,maintenance:true};
  await c.save({...key(),action:'resource',revision:8,resource:pausedUnit});
  await assert.rejects(c.save({...key(),action:'service',revision:9,service:linked}),{code:'INVALID_REQUEST'});
  await c.save({...key(),action:'service',revision:9,service:{...linked,active:false}});
  await assert.rejects(c.save({...key(),action:'resource',revision:10,resource:{...pausedUnit,locationId:c.locationId}}),{code:'INVALID_REQUEST'});
  await c.save({...key(),action:'service',revision:10,service:{...linked,active:false,resourceId:null}});
  assert.deepEqual(await bindings(),[]);
  await c.save({...key(),action:'resource',revision:11,resource:{...pausedUnit,locationId:c.locationId}});
  await pool.query("update public.tenant_members set role='BUSINESS_STAFF' where tenant_id=$1 and user_id=$2",[c.tenant,c.user]);
  await assert.rejects(c.read(),{code:'FORBIDDEN'});
}
