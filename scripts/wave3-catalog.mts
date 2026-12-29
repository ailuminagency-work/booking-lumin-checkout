import assert from 'node:assert/strict';

export function catalog(actions){
  const {pool,tenant,owner,page,api,button,link,fill,field,card,select,inspect,text,keys,wizardStep,writes}=actions;
  const locationId=owner.locationId;
  const createName='Add service';
  let writesAtSetup=0;
  const sql=async(statement,...params)=>(await pool.query(statement,[tenant,...params])).rows;
  const byId=(table,id)=>sql('select * from public.'+table+' where tenant_id=$1 and id=$2',id);
  const one=(items,name)=>{
    const found=items.filter(item=>item.name===name);
    assert.equal(found.length,1,'Expected exactly one '+name);
    return found[0];
  };
  const read=async()=>{
    const data=await api();
    assert.equal(data.businessType,owner.businessType);
    assert.equal(data.currency,'USD');
    assert.ok(data.locations.some(l=>l.id===locationId&&l.active));
    return data;
  };
  const receipt=(data,item)=>{
    const body=writes.at(-1);
    assert.equal(data.lastMutationId,body.idempotencyKey);
    assert.equal(data.lastObjectId,item.id);
    assert.equal(data.revision,body.revision+1);
    assert.deepEqual(item,{...body[body.action],id:item.id});
  };
  const visit=async name=>{
    await link(name,page.getByRole('navigation',{name:'Catalog sections'})).click();
    const ready={Resources:'Add resource',Categories:'Add category',Offerings:createName};
    await button(ready[name]).waitFor();
  };
  const saved=()=>text('Saved and verified.');
  const resource=async({name,kind,capacity=1,categoryId=null,number=1,maintenance=false,turnaround=0,shot=''}:any)=>{
    await button('Add resource').click();
    await fill('Resource name',name);
    await select('Resource type',kind);
    await select('Location',locationId);
    if(categoryId)await select('Category',categoryId);
    const model=page.getByRole('combobox',{name:'Capacity model'});
    if(await model.isVisible()&&await model.isEnabled())await model.selectOption(capacity>1?'pooled':'exclusive');
    if(capacity>1)await fill('Capacity',capacity);
    if(turnaround)await fill('Turnaround (minutes)',turnaround);
    if(maintenance)await field('Under maintenance').check();
    const vehicle={make:'Island',model:'Explorer',year:2025,plate:'TEST-'+number,odometer:4100+number,
      maintenanceNote:maintenance?'Scheduled inspection':''};
    if(kind==='vehicle'){
      await fill('Make',vehicle.make);
      await fill('Model',vehicle.model);
      await fill('Year',vehicle.year);
      await fill('Fleet ID',vehicle.plate);
      await fill('Odometer (km)',vehicle.odometer);
      if(maintenance)await fill('Maintenance notes',vehicle.maintenanceNote);
    }
    if(shot)await inspect(shot);
    await button('Save resource').click();
    await saved();
    await card(name).waitFor();
    const state=await read();
    const item=one(state.resources,name);
    receipt(state,item);
    assert.equal(item.locationId,locationId);
    assert.equal(item.kind,kind);
    assert.equal(item.categoryId,categoryId);
    assert.equal(item.maintenance,maintenance);
    assert.equal(item.capacity,capacity);
    assert.equal(item.mode,capacity>1?'pooled':'exclusive');
    assert.equal(item.turnaroundMinutes,turnaround);
    if(kind==='vehicle')assert.deepEqual(item.vehicle,vehicle);
    const [stored]=await byId('resources',item.id);
    assert.equal(stored.name,name);
    assert.equal(stored.capacity,capacity);
    assert.equal(stored.active,!maintenance);
    assert.equal(stored.inventory.maintenance,maintenance);
    assert.equal(stored.inventory.locationId,locationId);
    if(kind==='vehicle')assert.deepEqual(stored.inventory.vehicle,vehicle);
    return item;
  };
  const press=async(name,keyboard=false)=>{if(keyboard)await keys(button(name));else await button(name).click();};
  const creating=()=>new URL(page.url()).pathname==='/services/new';
  // A new and a saved offering go through the same three steps. Only their titles differ.
  const start=async(action,title,keyboard)=>{
    writesAtSetup=writes.length;
    await press(action,keyboard);
    await wizardStep(title);
  };
  const edit=(keyboard=false)=>start('Edit','Setup',keyboard);
  const toDetails=async(keyboard=false)=>{
    await press('Continue to details',keyboard);
    await wizardStep('Fill in details');
  };
  const toReview=async(name,keyboard=false)=>{
    const title=creating()?'Review service':'Review',priced=await field('Price').count()>0;
    const typed=priced&&await field('Price').inputValue();
    await press(title,keyboard);
    await wizardStep(title);
    const summary=page.getByRole('region',{name:'Review details'});
    await summary.getByText(name,{exact:true}).waitFor();
    if(priced)assert.equal(await summary.getByText('$'+Number(typed).toFixed(2)+' USD',{exact:true}).count(),1,'Review must show the price that was typed');
    assert.equal(writes.length,writesAtSetup,'Setup, details and review must not save');
  };
  // What the owner sees in the open step, never the value of a hidden one.
  const shown=async name=>{
    await field(name).waitFor();
    return field(name).inputValue();
  };
  const begin=async({name,mode,price,duration,resourceId,categoryId,capacity=1,turnaround=0,keyboard=false}:any)=>{
    await start(createName,'Service setup',keyboard);
    assert.equal(new URL(page.url()).pathname,'/services/new');
    const modeField=page.getByRole('combobox',{name:'Booking mode'});
    if(await modeField.isVisible())await modeField.selectOption(mode);
    if(mode!=='RESERVATION_GROUP'){
      await select('Location',locationId);
      await select('Required resource',resourceId??categoryId);
    }
    if(mode==='CONFIGURABLE_PACKAGE'){
      await field('Add-ons').check();
      await field('Customer questions').check();
      await inspect('detail-setup');
    }
    await toDetails(keyboard);
    await fill('Name',name);
    await fill('Description',name+' for island guests');
    if(mode==='RESERVATION_GROUP')return;
    await fill('Price',price);
    if(mode==='DATE_RANGE_RESOURCE'){
      await select('Pricing period','1440');
      await fill('Minimum periods','2');
      await fill('Maximum periods','14');
      await fill('Deposit','75.50');
    }else await fill('Duration (minutes)',duration);
    if(turnaround)await fill('Turnaround (minutes)',turnaround);
    if(['SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT'].includes(mode))await fill('Guest limit',capacity);
  };
  const detail=async name=>{
    await page.getByRole('heading',{level:1,name,exact:true}).waitFor();
    await button('Edit').waitFor();
  };
  // The list has two ways to an offering, its button and its name.
  const open=async(name,byName=false)=>{
    const row=card(name);
    await row.waitFor();
    await (byName?link(name,row):button('Open details',row)).click();
    await detail(name);
  };
  const save=async({name,mode,price,duration,resourceId=null,categoryId=null,capacity=1,turnaround=0}:any,keyboard=false)=>{
    await toReview(name,keyboard);
    if(creating()&&mode==='CONFIGURABLE_PACKAGE')await inspect('detail-review');
    await press('Save service',keyboard);
    await detail(name);
    assert.equal(writes.length,writesAtSetup+1,'One save must send one change');
    const state=await read(),item=one(state.services,name);
    receipt(state,item);
    const group=mode==='RESERVATION_GROUP',rental=mode==='DATE_RANGE_RESOURCE';
    assert.ok(new URL(page.url()).pathname.endsWith('/services/'+item.id));
    assert.equal(item.mode,mode);
    assert.equal(item.active,!group);
    assert.equal(item.price,group?0:Math.round(Number(price)*100));
    assert.equal(item.durationMinutes,group?0:rental?1440:duration);
    assert.equal(item.capacity,capacity);
    assert.equal(item.turnaroundMinutes,turnaround);
    assert.equal(item.locationId,group?null:locationId);
    assert.equal(item.resourceId,resourceId);
    assert.equal(item.categoryId,categoryId);
    if(rental)assert.deepEqual(item.rental,{periodMinutes:1440,minPeriods:2,maxPeriods:14,depositAmount:7550});
    const [db]=await byId('services',item.id);
    assert.equal(db.name,name);
    assert.equal(db.active,false,'Catalog actions must not publish an offering');
    assert.equal(db.inventory.mode,mode);
    assert.equal(db.inventory.active,!group);
    assert.equal(db.inventory.categoryId,categoryId);
    if(!group){
      assert.equal(db.duration_minutes,item.durationMinutes);
      assert.equal(db.inventory.locationId,locationId);
      if(rental)assert.deepEqual(db.rental,{...item.rental,pricePerPeriod:item.price});
      if(mode==='EXCLUSIVE_RESOURCE_SLOT')assert.equal(Number(db.base_price),item.price);
      const bound=await sql('select resource_id from public.service_resources where tenant_id=$1 and service_id=$2',item.id);
      assert.deepEqual(bound,resourceId?[{resource_id:resourceId}]:[]);
    }
    const questions=await sql('select * from public.service_questions where tenant_id=$1 and service_id=$2 order by sort_order',item.id);
    if(mode==='SCHEDULED_CAPACITY'||mode==='EXCLUSIVE_RESOURCE_SLOT'){
      const guest=questions.find(q=>q.question_key==='guests');
      assert.ok(guest?.required&&guest.min_qty===1&&guest.max_qty===capacity);
      assert.equal(Number(guest.unit_price),mode==='SCHEDULED_CAPACITY'?item.price:0);
    }
    return {item,questions};
  };
  return {resource,createName,read,receipt,sql,one,visit,begin,edit,toDetails,toReview,shown,save,detail,open,saved};
}
