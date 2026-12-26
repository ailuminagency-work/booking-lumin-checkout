import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {seedCatalog} from './wave4-fixtures.mts';

// Wave 1 membership and Wave 2 locations come from the authenticated setup
// writers. Wave 3 and 4 then supply the same authoritative inputs as the Portal.
export async function seedJourneys(pool,inventory,calendar,{auto,rental,tour}){
  const existing=await seedCatalog(pool,inventory,auto);
  const configure=async(identity)=>{
    const {tenant,actor,locationId}=identity;
    let current=await inventory.read(actor,tenant);
    const save=async(action,data)=>{
      current=await inventory.write(actor,tenant,{revision:current.revision,action,idempotencyKey:randomUUID(),
        [action]:{active:true,id:null,...data}});
      const collection=action==='resource'?'resources':action==='service'?'services':'categories';
      const item=current[collection].find(v=>v.id===current.lastObjectId);
      assert.ok(item?.active&&item.name===data.name);
      return item;
    };
    const resource=(name,mode,fields)=>save('resource',{name,locationId,categoryId:null,mode,capacity:1,
      kind:'vessel',turnaroundMinutes:0,vehicle:null,maintenance:false,...fields});
    const offer=(name,mode,fields)=>save('service',{name,description:'Synthetic service',mode,locationId,
      resourceId:null,categoryId:null,capacity:1,durationMinutes:120,turnaroundMinutes:0,price:10000,taxRateBp:0,
      questions:[],addons:[],detailing:null,rental:null,...fields});
    const hours=async services=>{
      let state=await calendar.read(actor,tenant,null,1);
      const schedule=async(scope,targetId,windows,policy)=>{
        state=await calendar.write(actor,tenant,{revision:state.revision,inventoryRevision:current.revision,
          timezone:'America/Aruba',idempotencyKey:randomUUID(),action:'schedule',schedule:{scope,targetId,windows,special:[],policy}},null,1);
      };
      await schedule('business',null,Array.from({length:7},(_,weekday)=>({weekday,startMinute:0,endMinute:1440})),null);
      for(const service of services)await schedule('service',service.id,[],{...state.defaults,
        capacity:service.mode==='SCHEDULED_CAPACITY'?service.capacity:1,prepMinutes:0,cleanupMinutes:0,travelMinutes:0});
      assert.equal(state.schedules.length,1+services.length);
    };
    return {save,resource,offer,hours};
  };
  const detailSetup=await configure(auto);
  const detail=await detailSetup.save('service',{...existing.detailing,
    detailing:{...existing.detailing.detailing,vehicles:[...existing.detailing.detailing.vehicles,{id:'suv',label:'SUV',multiplierBp:12500}]},
    addons:[{id:'paint',name:'Paint Protection',price:4000}]});
  // Deliberately leave Consultation unconfigured. It cannot pass readiness.
  await detailSetup.hours([detail]);

  const rentalSetup=await configure(rental);
  const category=await rentalSetup.save('category',{name:'Luxury SUV',description:'Synthetic fleet'});
  const car=await rentalSetup.resource('Island SUV','exclusive',{kind:'vehicle',categoryId:category.id,turnaroundMinutes:90,
    vehicle:{make:'Synthetic',model:'SUV',year:2025,plate:'TEST1',odometer:100,maintenanceNote:''}});
  const vehicle=await rentalSetup.offer('Island rental','DATE_RANGE_RESOURCE',{categoryId:category.id,durationMinutes:1440,
    rental:{periodMinutes:1440,minPeriods:1,maxPeriods:10,depositAmount:0},addons:[{id:'seat',name:'Child seat',price:1000}]});
  await rentalSetup.hours([vehicle]);

  const tourSetup=await configure(tour);
  const vessel=await tourSetup.resource('Sunset cruiser','pooled',{capacity:20});
  const catamaran=await tourSetup.resource('Sea Glass','exclusive',{turnaroundMinutes:30});
  const shared=await tourSetup.offer('Shared Sunset Tour','SCHEDULED_CAPACITY',{resourceId:vessel.id,capacity:20,
    price:8000,addons:[{id:'snorkel',name:'Snorkeling',price:2500}]});
  const charter=await tourSetup.offer('Private Catamaran','EXCLUSIVE_RESOURCE_SLOT',{resourceId:catamaran.id,capacity:42,
    price:84000,addons:[{id:'lunch',name:'Private lunch',price:12000}]});
  await tourSetup.hours([shared,charter]);
  return {detail,incomplete:existing.consult,category,car,vehicle,shared,charter};
}
