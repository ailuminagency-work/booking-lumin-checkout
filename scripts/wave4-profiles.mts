import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {holdCalendarAllocation} from '../apps/api/src/calendar-allocation';

// Additional browser profiles share the same owner Portal, authority and
// inventory writers as the detailing case. Dates are local to Aruba.
export async function profileCalendar({page,owner,catalog,tenant,pool,api,field,button,select,fill,text,inspect,
  check,proofs,keys,trace,errors},inventory,profile){
  const rental=profile==='VEHICLE_RENTAL';
  const {actor,locationId}=owner;
  const {rows:[scope]}=await pool.query('select current_database() as db,host(inet_server_addr()) as host');
  assert.match(scope.db,/^lumin_phase_a_wave1_/);
  assert.equal(scope.host,'127.0.0.1');
  const local=(offset,hour='10:00')=>{
    const d=new Date(catalog.monday+'T00:00:00Z');
    d.setUTCDate(d.getUTCDate()+offset);
    return d.toISOString().slice(0,10)+'T'+hour;
  };
  const utc=(offset,hour='10:00')=>new Date(local(offset,hour)+':00-04:00').toISOString();
  let state=await inventory.read(actor,tenant);
  assert.equal(state.businessType,profile);
  const add=async(action,fields)=>{
    state=await inventory.write(actor,tenant,{action,revision:state.revision,idempotencyKey:randomUUID(),
      [action]:{id:null,active:true,...fields}});
    assert.ok(state.lastObjectId);
    return state.lastObjectId;
  };
  const categoryId=rental?await add('category',{name:'Island fleet',description:''}):null;
  const unit=name=>add('resource',{name,locationId,categoryId,maintenance:false,mode:rental?'exclusive':'pooled',
    capacity:rental?1:20,kind:rental?'vehicle':'vessel',turnaroundMinutes:rental?90:0,
    vehicle:rental?{make:'Synthetic',model:'SUV',year:2025,plate:name,odometer:100,maintenanceNote:''}:null});
  const a=await unit(rental?'A1':'Cruiser');
  const b=rental?await unit('B2'):null,c=rental?await unit('C3'):null;
  const serviceId=await add('service',{name:rental?'Island rental':'Shared departure',description:'',locationId,
    mode:rental?'DATE_RANGE_RESOURCE':'SCHEDULED_CAPACITY',resourceId:rental?null:a,categoryId,capacity:rental?1:20,
    durationMinutes:rental?1440:120,turnaroundMinutes:0,price:10000,taxRateBp:0,addons:[],questions:[],detailing:null,
    rental:rental?{periodMinutes:1440,minPeriods:1,maxPeriods:10,depositAmount:0}:null});
  await page.setViewportSize({width:rental?390:768,height:920});
  await page.goto(owner.ownerOrigin+'/settings/availability');
  await field('Schedule for').waitFor();
  const save=async(name='Save schedule')=>{
    const before=await api();
    await button(name).click();
    await text('Saved and verified.');
    const after=await api();
    assert.equal(after.revision,before.revision+1);
    return after;
  };
  for(const day of ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday']){
    await field(day).check();await field(day+' full day').check();
  }
  assert.equal((await save()).schedules[0].windows.length,7);
  await select('Schedule for',serviceId);
  if(rental){
    assert.equal(await field('Capacity').count(),0);
    assert.equal(await field('Travel (minutes)').count(),0);
  }else assert.equal(await field('Capacity').inputValue(),'20');
  await fill('Slot interval (minutes)','30');
  await save();
  if(rental){
    await select('Block for',b);
    await select('Block type','maintenance');
    await fill('Starts',local(2));await fill('Ends',local(4));await fill('Reason','Dock workshop');
    const recorded=await save('Add block');
    assert.equal(recorded.blocks[0].targetId,b);
    assert.equal(recorded.blocks[0].start,utc(2));
    assert.equal(recorded.blocks[0].end,utc(4));
  }
  const q={serviceId,start:utc(rental?1:0),resourceId:a,periods:rental?2:1,quantity:rental?1:19};
  const booking=randomUUID();
  await pool.query('insert into public.bookings(id,tenant_id,reference,selection,slot_start,slot_end,idempotency_key) '+
    'values ($1,$2,$3,$4,$5,$6,$3)',[booking,tenant,randomUUID(),
    {serviceId,rentalPeriods:q.periods,answers:{guests:{quantity:q.quantity}}},q.start,rental?utc(3):utc(0,'12:00')]);
  const held=await holdCalendarAllocation(pool,actor,tenant,booking,q);
  assert.equal(held.resourceId,a);
  await page.reload();
  await select('Schedule for',serviceId);
  assert.equal(await field('Slot interval (minutes)').inputValue(),'30');
  await select('Check offering',serviceId);
  async function probe(when,n,available){
    await fill('Start time',when);
    await fill(rental?'Rental periods':'Quantity',n);
    const before=proofs.length;
    await button('Check availability').click();
    await page.getByRole('heading',{name:available?'Available':'Not available',exact:true}).waitFor();
    assert.equal(proofs.length,before+1);
    const {input,result}=proofs.at(-1);
    assert.equal(result.tenantId,tenant);
    assert.equal(input.serviceId,serviceId);
    assert.equal(rental?input.periods:input.quantity,n);
    return result.options;
  }
  if(rental){
    assert.deepEqual((await probe(local(0),6,true)).map(o=>o.resourceId),[c]);
    await inspect('rental-range');
    assert.ok(!(await probe(local(3,'10:30'),1,true)).some(o=>o.resourceId===a));
    assert.ok((await probe(local(3,'11:30'),1,true)).some(o=>o.resourceId===a));
    await page.goto(owner.ownerOrigin+'/calendar?view=week&date='+catalog.monday);
    await select('Resource filter',b);
    await page.reload();
    const maintenance=page.locator('button[data-calendar-event-id]').filter({hasText:'Dock workshop'});
    await maintenance.first().waitFor();
    assert.equal(await maintenance.count(),3);
    await keys(maintenance.first());
    await page.getByRole('complementary',{name:'Selected reservation'}).waitFor();
    assert.match(await page.getByRole('complementary',{name:'Selected reservation'}).innerText(),/B2/);
    await page.keyboard.press('Escape');
    check('Rental browser returns only C for six days spanning A held and B maintenance. At 10:30 A is blocked, at 11:30 it returns. Maintenance reload and keyboard detail verified.');
  }else{
    assert.equal((await probe(local(0),2,false)).length,0);
    assert.equal((await probe(local(0),1,true))[0].remaining,1);
    await inspect('tour-capacity');
    await page.goto(owner.ownerOrigin+'/calendar?date='+catalog.monday);
    await page.locator('button[data-calendar-event-id]').filter({hasText:'Cruiser'}).click();
    await page.getByRole('complementary',{name:'Selected reservation'}).getByText('19',{exact:true}).waitFor();
    check('Tour browser shows 19 of 20 held on the vessel. Two more guests rejected and one seat proved, with fresh calendar quantity.');
  }
  assert.equal((await pool.query('select count(*)::int n from public.resource_reservations where tenant_id=$1',[tenant])).rows[0].n,1);
  assert.equal(trace.filter(event=>event[2]===429).length,0);
  assert.deepEqual(errors,[]);
}
