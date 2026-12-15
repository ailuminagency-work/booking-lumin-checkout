import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import type {CalendarSchedule,OwnerSetupDocument,SaveOwnerCalendar} from '@lumin/contracts';
import {createOwnerCalendarApi} from './owner-calendar';
import {createOwnerInventoryApi} from './owner-inventory';
import {createOwnerSetupApi} from './owner-setup';
import {createOperatingSettingsApi} from './operating-settings';

export async function testOwnerCalendar(pool:Pool){
  assert.ok(['127.0.0.1','localhost'].includes(pool.options.host??process.env.PGHOST??''));
  assert.match((await pool.query('select current_database() db')).rows[0].db,/^lumin_phase_a_(business|wave1)_/);
  const calendar=createOwnerCalendarApi(pool),inventory=createOwnerInventoryApi(pool);
  const setup=createOwnerSetupApi(pool),settings=createOperatingSettingsApi(pool);
  const owner=randomUUID(),staff=randomUUID(),foreign=randomUUID(),timezone='America/New_York';
  await pool.query("insert into auth.users(id,email) select u,u::text||'@example.test' from unnest($1::uuid[]) t(u)",[[owner,staff,foreign]]);
  const document:OwnerSetupDocument={
    step:'review',source:'manual',websiteUrl:'',businessType:'TOURS_EXPERIENCES',timezone,
    name:'Island schedules',slug:'schedules-'+owner,currency:'USD',facts:[],
    answers:{allocation:'Both',schedule:'Mixed',maxGuests:'8',paymentPolicy:'Full payment'},
  };
  await setup.write(owner,{revision:0,action:'save',document});
  const tenant=(await setup.write(owner,{revision:1,action:'create',document})).profile!.tenantId;
  await pool.query("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_STAFF')",[tenant,staff]);
  const future=(await pool.query("select ((now() at time zone 'America/New_York')::date+9)::text as date")).rows[0].date as string;
  const queryDate=(v:string)=>new Date(v+'Z').toISOString();
  const slot=queryDate(future+'T16:00:00');
  const end=queryDate(future+'T17:00:00');
  const read=()=>calendar.read(owner,tenant,future,1);
  const save=(input:SaveOwnerCalendar)=>calendar.write(owner,tenant,input,future,1);
  let currentInventory=2;
  const base=(revision:number,inventoryRevision=currentInventory)=>({revision,inventoryRevision,timezone,idempotencyKey:randomUUID()});
  const business:CalendarSchedule={scope:'business',targetId:null,windows:[],special:[],policy:null};
  const initial:SaveOwnerCalendar={...base(0,0),action:'schedule',schedule:business};
  for(const actor of [staff,foreign]){
    await assert.rejects(calendar.read(actor,tenant,null,7),{code:'FORBIDDEN'});
    await assert.rejects(calendar.write(actor,tenant,initial,null,7),{code:'FORBIDDEN'});
  }
  for(const role of ['anon','authenticated','service_role']){
    const row=(await pool.query("select has_table_privilege($1,'public.owner_calendar_scopes','SELECT,UPDATE,INSERT,DELETE') direct,has_function_privilege($1,'public.owner_calendar(uuid,uuid,date,integer,jsonb,jsonb)','EXECUTE') rpc",[role])).rows[0];
    assert.deepEqual(row,{direct:false,rpc:role==='service_role'});
  }
  assert.equal((await read()).revision,0);
  const [first,repeat]=await Promise.all([save(initial),save(initial)]);
  assert.equal(first.revision,1);
  assert.equal(repeat.revision,1);
  assert.deepEqual(first.schedules,[business]);
  assert.deepEqual((await read()).schedules,first.schedules);
  await assert.rejects(save({...initial,idempotencyKey:randomUUID()}),{code:'CONFLICT'});
  await assert.rejects(save({...initial,schedule:{...business,windows:[{weekday:3,startMinute:1,endMinute:10}]}}),{code:'CONFLICT'});
  assert.equal((await settings.read(owner,tenant)).timezoneLocked,true);
  await assert.rejects(settings.write(owner,tenant,{revision:0,idempotencyKey:randomUUID(),action:'identity',name:'Test',
    email:'',phone:'+12025550101',websiteUrl:'',locale:'en-US',timezone:'Europe/Berlin',acknowledgeTimezone:true}),{code:'CONFLICT'});
  const defaults={leadTimeMinutes:0,horizonDays:30,slotIntervalMinutes:30 as const};
  await settings.write(owner,tenant,{revision:0,idempotencyKey:randomUUID(),action:'defaults',defaults});
  const windows=Array.from({length:7},(_,weekday)=>({weekday,startMinute:480,endMinute:1080}));
  const vessel=(await inventory.write(owner,tenant,{action:'resource',revision:0,idempotencyKey:randomUUID(),
    resource:{id:null,name:'Boat',active:true,maintenance:false,kind:'vessel',mode:'pooled',
      capacity:8,vehicle:null,turnaroundMinutes:10,categoryId:null,locationId:null}})).resources[0]!;
  const offering=(await inventory.write(owner,tenant,{action:'service',revision:1,idempotencyKey:randomUUID(),
    service:{id:null,name:'Sail',description:'',mode:'SCHEDULED_CAPACITY',active:true,price:5500,taxRateBp:0,
      durationMinutes:60,capacity:8,turnaroundMinutes:0,resourceId:vessel.id,categoryId:null,locationId:null,
      questions:[],addons:[],detailing:null,rental:null}})).services[0]!;
  const policy={...defaults,capacity:8,prepMinutes:10,cleanupMinutes:15,travelMinutes:5};
  const service:CalendarSchedule={scope:'service',targetId:offering.id,policy,windows,special:[{date:future,startMinute:540,endMinute:960}]};
  const unit:CalendarSchedule={...business,scope:'resource',targetId:vessel.id};
  const query={serviceId:offering.id,resourceId:vessel.id,quantity:1,periods:1,start:slot};
  assert.deepEqual((await read()).defaults,defaults);
  await assert.rejects(save({...base(1,1),action:'schedule',schedule:service}),{code:'CONFLICT'});
  await assert.rejects(save({...base(1),timezone:'UTC',action:'schedule',schedule:service}),{code:'CONFLICT'});
  await assert.rejects(save({...base(1),action:'schedule',schedule:{...unit,targetId:randomUUID()}}),{code:'NOT_AVAILABLE'});
  await save({...base(1),action:'schedule',schedule:{...business,windows}});
  assert.deepEqual((await calendar.check(owner,tenant,query)).options,[]);
  const committed=await save({...base(2),action:'schedule',schedule:service});
  assert.deepEqual(committed.schedules.find(s=>s.scope==='service'),service);
  await save({...base(3),action:'schedule',schedule:unit});
  assert.deepEqual((await calendar.check(owner,tenant,query)).options,[{resourceId:vessel.id,remaining:8,
    occupiedStart:queryDate(future+'T15:45:00'),occupiedEnd:queryDate(future+'T17:30:00')}]);
  const serviceSql=(sql:string)=>pool.query(sql,[offering.id]);
  assert.equal((await serviceSql("select * from public.availability_rules where service_id=$1")).rowCount,7);
  assert.equal((await serviceSql("select * from public.availability_overrides where service_id=$1")).rowCount,1);
  assert.equal((await serviceSql("select * from public.scheduling_policies where service_id=$1")).rowCount,1);
  assert.equal((await pool.query("select * from public.availability_rules where tenant_id=$1 and service_id is null",[tenant])).rowCount,0);
  await assert.rejects(serviceSql("update public.availability_rules set capacity=100 where service_id=$1"),{code:'40001'});
  await assert.rejects(serviceSql("delete from public.scheduling_policies where service_id=$1"),{code:'40001'});
  await assert.rejects(inventory.write(owner,tenant,{revision:2,idempotencyKey:randomUUID(),action:'service',service:{
    ...offering,mode:'RESERVATION_GROUP',active:false,price:0,resourceId:null,durationMinutes:0,capacity:1,
  }}),{code:'CONFLICT'});

  const block={scope:'resource' as const,targetId:vessel.id,kind:'maintenance' as const,
    start:queryDate(future+'T17:15:00'),end:queryDate(future+'T17:30:00'),label:'Inspection'};
  const add:SaveOwnerCalendar={...base(4),action:'block',block};
  const blocked=await save(add);
  const blockId=blocked.blocks[0]!.id;
  assert.deepEqual((await save(add)).blocks,blocked.blocks);
  assert.ok(blocked.events.some(e=>e.kind==='maintenance'&&e.resourceId===vessel.id));
  assert.deepEqual((await calendar.check(owner,tenant,query)).options,[]);
  const remove:SaveOwnerCalendar={...base(5),action:'remove',blockId};
  await assert.rejects(save({...remove,blockId:randomUUID()}),{code:'NOT_AVAILABLE'});
  assert.deepEqual((await save(remove)).blocks,[]);
  assert.deepEqual((await save(remove)).blocks,[]);
  assert.equal((await calendar.check(owner,tenant,query)).options.length,1);

  const book=async(state:string,quantity:number,start=slot,finish=end)=>{
    const id=randomUUID();
    await pool.query("insert into public.bookings(id,tenant_id,reference,selection,slot_start,slot_end,idempotency_key,notes,state) values($1,$2,$3,$4,$5,$6,$3,'NONPUBLIC-TEST-NOTE',$7)",
      [id,tenant,randomUUID(),{serviceId:offering.id,answers:{guests:{quantity}}},start,finish,state]);
    return id;
  };
  const hold=async(id:string,status:string,ttl:number)=>{
    await pool.query("insert into public.capacity_holds(booking_id,tenant_id,service_id,slot_start,slot_end,hold_key,status,expires_at) values($1,$2,$3,$4,$5,'NONPUBLIC-TEST-HOLD',$6,now()+make_interval(mins=>$7))",
      [id,tenant,offering.id,slot,end,status,ttl]);
  };
  const pending=await book('pending_payment',2);
  await hold(pending,'active',60);
  // No assigned resource yet. A service-level obligation must protect its
  // matching vessel and its turnaround even if a prior unit claim expired.
  const second=await inventory.write(owner,tenant,{action:'resource',revision:2,idempotencyKey:randomUUID(),
    resource:{...vessel,id:null,name:'Spare',turnaroundMinutes:120,maintenance:true}});
  currentInventory=second.revision;
  const spare=second.lastObjectId!;
  for(const day of ['2023-01-01','2035-01-01']){
    const calendarDay=await calendar.read(owner,tenant,day,1);
    assert.equal(calendarDay.inventory.resources.find(r=>r.id===spare)?.maintenance,true);
    assert.equal(calendarDay.events.some(e=>e.resourceId===spare),false);
  }
  await pool.query("insert into public.resource_reservations(tenant_id,resource_id,booking_id,slot_start,slot_end,hold_key,status,expires_at,quantity) values($1,$2,$3,$4,$5,'EXPIRED-TEST-UNIT','held',now()-interval '10 minutes',2)",
    [tenant,spare,pending,slot,end]);
  await assert.rejects(save({...base(6),action:'block',block:{...block,start:slot,end}}),{code:'CONFLICT'});
  await assert.rejects(save({...base(6),action:'block',block:{...block,start:queryDate(future+'T17:25:00')}}),{code:'CONFLICT'});
  await assert.rejects(save({...base(6),action:'schedule',schedule:{...unit,windows:windows.map(w=>({...w,endMinute:550}))}}),{code:'CONFLICT'});
  await assert.rejects(inventory.write(owner,tenant,{action:'resource',revision:currentInventory,idempotencyKey:randomUUID(),
    resource:{...vessel,maintenance:true}}),{code:'CONFLICT'});
  assert.equal((await calendar.check(owner,tenant,query)).options[0]?.remaining,6);
  const confirmed=await book('pending_payment',2);
  await hold(confirmed,'consumed',60);
  await pool.query("update public.bookings set state='confirmed' where id=$1",[confirmed]);
  const cancelled=await book('cancelled',8);
  const expired=await book('draft',8);
  await hold(expired,'active',-10);
  await pool.query("insert into public.resource_reservations(tenant_id,resource_id,booking_id,slot_start,slot_end,hold_key,status,expires_at,quantity) values($1,$2,$3,$4,$5,'NONPUBLIC-TEST-UNIT','consumed',now()+interval '60 minutes',2)",
    [tenant,vessel.id,confirmed,queryDate(future+'T15:45:00'),queryDate(future+'T17:30:00')]);
  const fresh=await createOwnerCalendarApi(pool).read(owner,tenant,future,7);
  assert.equal(fresh.events.filter(e=>e.bookingId===pending).length,1);
  assert.ok(fresh.events.some(e=>e.bookingId===confirmed&&e.kind==='confirmed'&&e.quantity===2));
  assert.ok(fresh.events.some(e=>e.bookingId===confirmed&&e.kind==='assignment'&&e.resourceId===vessel.id));
  assert.ok(fresh.events.some(e=>e.bookingId===cancelled&&e.kind==='cancelled'));
  assert.ok(fresh.events.some(e=>e.bookingId===pending&&e.kind==='held'));
  assert.equal(fresh.events.some(e=>e.bookingId===expired),false);
  assert.doesNotMatch(JSON.stringify(fresh.events),/NONPUBLIC/);
  assert.equal((await calendar.check(owner,tenant,query)).options[0]?.remaining,4);
  await assert.rejects(save({...base(6),action:'block',block}),{code:'CONFLICT'});
  await assert.rejects(save({...base(6),action:'schedule',schedule:business}),{code:'CONFLICT'});
  await assert.rejects(save({...base(6),action:'schedule',schedule:{...service,policy:{...policy,capacity:2}}}),{code:'CONFLICT'});
  await assert.rejects(save({...base(6),action:'schedule',schedule:{...unit,windows:windows.map(w=>({...w,endMinute:550}))}}),{code:'CONFLICT'});
  const adjacent=await save({...base(6),action:'block',block:{...block,start:block.end,end:queryDate(future+'T18:00:00')}});
  assert.equal(adjacent.revision,7);
  assert.equal((await calendar.check(owner,tenant,query)).options[0]?.remaining,4);
  const audit=(await pool.query("select data from public.audit_events where tenant_id=$1 and data->>'section'='calendar'",[tenant])).rows;
  assert.equal(audit.length,7);
  assert.doesNotMatch(JSON.stringify(audit),/Inspection|NONPUBLIC/);

  const inherited=await inventory.write(owner,tenant,{action:'service',revision:currentInventory,idempotencyKey:randomUUID(),
    service:{...offering,id:null,name:'Inherit business hours'}});
  currentInventory=inherited.revision;
  const inheritedService=inherited.lastObjectId!;
  await save({...base(7),action:'schedule',schedule:{...service,targetId:inheritedService,windows:[],special:[]}});
  assert.equal((await pool.query('select * from public.availability_rules where service_id=$1',[inheritedService])).rowCount,0);
  const withoutHold=randomUUID();
  await pool.query("insert into public.bookings(id,tenant_id,reference,selection,slot_start,slot_end,idempotency_key,state) values($1,$2,$3,$4,$5,$6,$3,'pending_payment')",
    [withoutHold,tenant,randomUUID(),{serviceId:inheritedService,answers:{guests:{quantity:1}}},slot,end]);
  await assert.rejects(pool.query("update public.bookings set state='confirmed' where id=$1",[withoutHold]),{code:'40001'});
  assert.equal((await pool.query('select state from public.bookings where id=$1',[withoutHold])).rows[0].state,'pending_payment');

  // America/New_York spring-forward day has 23 elapsed hours.
  const within=await book('cancelled',1,'2030-03-11T03:30:00Z','2030-03-11T04:00:00Z');
  const after=await book('cancelled',1,'2030-03-11T04:00:00Z','2030-03-11T04:30:00Z');
  const spring=await calendar.read(owner,tenant,'2030-03-10',1);
  assert.ok(spring.events.some(e=>e.bookingId===within));
  assert.equal(spring.events.some(e=>e.bookingId===after),false);
  await pool.query("update public.tenant_members set role='BUSINESS_STAFF' where tenant_id=$1 and user_id=$2",[tenant,owner]);
  await assert.rejects(read(),{code:'FORBIDDEN'});
}
