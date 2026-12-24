import {ownerSetupQuestions,type BusinessType,type InventoryResource,type InventoryService,type OperationBooking} from '@lumin/contracts';
import {pickupOf,firstForm,FIRST_PROFILE,serviceIn} from '../areas/forms-core';
import {addDays,localDate,toInstant} from '../time';
import {PracticeBusiness} from './business';

/**
 * One believable business of every kind, with prices, hours, a published form
 * and a few bookings around today. For the demo, the sample data of the front
 * end and the evaluation of the assistant. All people are made up.
 */
const PEOPLE=[
  {name:'Maria Lopez',email:'maria@guest.example',phone:'+13055550111'},{name:'Tom Baker',email:'tom@guest.example',phone:'+13055550122'},
  {name:'Aisha Khan',email:'aisha@guest.example',phone:'+13055550133'},{name:'Jan de Vries',email:'jan@guest.example',phone:null},
  {name:'Lucy Chen',email:'lucy@guest.example',phone:'+13055550155'},
];
type Sample={
  name:string;fill(b:PracticeBusiness):string[];
  /** Service, days from today, local time, person, and what is special about it. */
  bookings:[service:number,day:number,time:string,person:number,over?:Partial<OperationBooking>][];
};
const crew=(b:PracticeBusiness,name:string,capacity:number,over:Partial<InventoryResource>={})=>b.addUnit({name,mode:'pooled',capacity,...over});
const car=(b:PracticeBusiness,name:string,plate:string,odometer:number,links:Partial<InventoryResource>)=>{
  const [make,model]=name.split(' ') as [string,string];
  return b.addUnit({name:name+' '+plate,kind:'vehicle',vehicle:{make,model,year:2024,plate,odometer,maintenanceNote:''},...links});
};
const rental=(over:Partial<InventoryService>,deposit:number):Partial<InventoryService>=>
  ({mode:'DATE_RANGE_RESOURCE',durationMinutes:1440,rental:{periodMinutes:1440,minPeriods:1,maxPeriods:30,depositAmount:deposit},...over});

const SAMPLES:Record<BusinessType,Sample>={
  HOUSEKEEPING:{name:'Sunny Side Cleaning',
    fill(b){
      const resourceId=crew(b,'Cleaning crews',2);
      return [b.addService({name:'Standard clean',description:'Kitchen, bathrooms, floors and dusting.',price:12000,durationMinutes:120,resourceId,addons:[{id:'oven',name:'Inside the oven',price:2500}]}),
        b.addService({name:'Deep clean',description:'Everything in a standard clean, plus inside cupboards and windows.',price:22000,durationMinutes:240,resourceId})];
    },bookings:[[0,1,'09:00',0],[0,1,'11:00',1],[1,1,'13:00',2],[0,2,'10:00',3],[0,-2,'09:00',4,{state:'completed',phase:'COMPLETED',actions:['note']}],[1,4,'09:00',0]]},
  JUNK_REMOVAL:{name:'Clear It Out',
    fill(b){
      const resourceId=crew(b,'Trucks with crew',1);
      return [b.addService({name:'Single item',price:9000,durationMinutes:60,resourceId}),b.addService({name:'Full truckload',price:45000,durationMinutes:180,resourceId})];
    },bookings:[[0,1,'09:00',1],[1,1,'12:00',4],[0,3,'10:00',2]]},
  AUTO_DETAILING:{name:'Mirror Finish',
    fill(b){
      const locationId=b.addLocation('Detailing shop','12 Garage Lane'),resourceId=crew(b,'Bays',2,{kind:'bay',locationId});
      return [b.addService({name:'Express wash',price:4500,durationMinutes:45,resourceId,locationId}),
        b.addService({name:'Full detail',mode:'CONFIGURABLE_PACKAGE',price:18000,durationMinutes:180,resourceId,locationId,addons:[{id:'ceramic',name:'Ceramic coating',price:30000}],
          detailing:{serviceMode:'Shop',serviceArea:'',mobileSurcharge:0,vehicles:[{id:'sedan',label:'Sedan',multiplierBp:10000},{id:'suv',label:'SUV',multiplierBp:12500}]}})];
    },bookings:[[0,1,'09:00',0],[1,1,'10:00',1],[1,2,'09:00',2]]},
  VEHICLE_RENTAL:{name:'Coral Car Rental',
    fill(b){
      const locationId=b.addLocation('Airport office','1 Airport Road'),categoryId=b.addCategory('Compact');
      for(const [name,plate,odometer] of [['Kia Picanto','A-1021',18250],['Kia Picanto','A-1022',20110],['Hyundai i10','A-1030',9400]] as const)
        car(b,name,plate,odometer,{locationId,categoryId});
      return [b.addService(rental({name:'Compact car',price:5500,locationId,categoryId,turnaroundMinutes:60},20000))];
    },bookings:[[0,-1,'10:00',0,{phase:'IN_USE',actions:['note','return'],periods:4}],[0,1,'09:00',1,{periods:3}],[0,6,'12:00',4,{periods:7}]]},
  TOURS_EXPERIENCES:{name:'Blue Bay Tours',
    fill(b){
      const locationId=b.addLocation('Harbour dock','Pier 3','departure');
      const boat=b.addUnit({name:'Catamaran Aurora',kind:'vessel',mode:'pooled',capacity:12,locationId}),fast=b.addUnit({name:'Speedboat Swift',kind:'vessel',locationId});
      return [b.addService({name:'Sunset tour',description:'Three hours along the coast with drinks.',mode:'SCHEDULED_CAPACITY',price:7500,durationMinutes:180,capacity:12,resourceId:boat,locationId}),
        b.addService({name:'Private charter',mode:'EXCLUSIVE_RESOURCE_SLOT',price:60000,durationMinutes:240,capacity:6,turnaroundMinutes:30,resourceId:fast,locationId})];
    },bookings:[[0,1,'16:00',0,{quantity:2}],[0,1,'16:00',1,{quantity:4}],[0,1,'16:00',2,{quantity:1}],[1,2,'09:00',4,{quantity:5}]]},
  EQUIPMENT_RENTAL:{name:'Dig & Lift Rentals',
    fill(b){
      const locationId=b.addLocation('Yard','44 Industry Street'),categoryId=b.addCategory('Mini excavators');
      for(const n of [1,2])b.addUnit({name:'Mini excavator '+n,kind:'equipment',locationId,categoryId});
      return [b.addService(rental({name:'Mini excavator',price:24000,locationId,categoryId},50000))];
    },bookings:[]},
  EVENT_RENTAL:{name:'Party Parts',
    fill(b){
      const locationId=b.addLocation('Warehouse','7 Festival Way'),categoryId=b.addCategory('Tents');
      for(const n of [1,2,3])b.addUnit({name:'Party tent '+n,kind:'equipment',locationId,categoryId});
      return [b.addService(rental({name:'Party tent 6 x 12 m',price:32000,locationId,categoryId},15000))];
    },bookings:[]},
};
export const BUSINESS_TYPES=Object.keys(SAMPLES) as BusinessType[];

/** What the sign-up asked, answered so that customers can book wherever that is possible at all. */
const ANSWERS:Record<string,string>={paymentPolicy:'Full payment',ageRule:'No',serviceMode:'Both',schedule:'Scheduled departures',allocation:'Both'};
/** The business as it is right after sign-up. */
export function newBusiness(type:BusinessType,now?:string):PracticeBusiness{
  const business=new PracticeBusiness(type,now,{name:SAMPLES[type].name});
  for(const {key,options} of ownerSetupQuestions(type,ANSWERS))if(options)business.answers[key]=options.includes(ANSWERS[key]??'')?ANSWERS[key]!:options[0]!;
  return business;
}

export async function sampleBusiness(type:BusinessType,now?:string):Promise<PracticeBusiness>{
  const sample=SAMPLES[type],business=newBusiness(type,now),zone=business.state.settings.timezone,services=sample.fill(business);
  Object.assign(business.state.settings,{websiteUrl:'https://www.sample-business.example'});
  business.openWeekdays(...services);
  const [hours]=business.state.calendar.schedules;
  // Open on Saturdays as well, so that there is always something to see tomorrow except on Sundays.
  hours!.windows=[1,2,3,4,5,6].map(weekday=>({weekday,startMinute:480,endMinute:type==='TOURS_EXPERIENCES'?1200:1080}));
  // A shared tour leaves once a day, with as many seats as its boat has.
  for(const item of business.state.calendar.schedules){
    const service=business.state.inventory.services.find(({id,mode})=>id===item.targetId&&mode==='SCHEDULED_CAPACITY');
    if(service)Object.assign(item,{windows:hours!.windows.map(({weekday})=>({weekday,startMinute:960,endMinute:960+service.durationMinutes})),policy:{...item.policy!,capacity:service.capacity}});
  }
  const today=localDate(business.now,zone);
  for(const [index,days,time,person,over={}] of sample.bookings){
    // Nothing takes place on a Sunday.
    const day=days+(new Date(addDays(today,days)+'T00:00:00Z').getUTCDay()?0:days<0?-1:1);
    const start=toInstant(addDays(today,day)+'T'+time,zone)!,service=serviceIn(business.state.inventory,services[index]!),periods=over.periods??1,quantity=over.quantity??1;
    const total={amount:service.price*(service.rental?periods:service.mode==='SCHEDULED_CAPACITY'?quantity:1),currency:business.state.settings.currency};
    const unit=business.state.inventory.resources.find(item=>item.id===service.resourceId||service.categoryId!==null&&item.categoryId===service.categoryId&&
      !business.state.bookings.some(b=>b.resourceId===item.id));
    business.addBooking(service.id,start,{customer:PEOPLE[person]!,resourceId:unit?.id??null,resourceName:unit?.name??null,location:business.state.settings.locations[0]?.name??'18 Palm Avenue',
      end:new Date(Date.parse(start)+(service.rental?service.rental.periodMinutes*periods:service.durationMinutes)*60000).toISOString(),
      // Booked and paid five days before, or yesterday when it is further away.
      history:[{at:new Date(Math.min(Date.parse(start)-5*86400000,Date.parse(business.now)-86400000)).toISOString(),action:'confirmed',note:null}],
      ...(over.phase==='IN_USE'?{pickupAt:start,startOdometer:unit!.vehicle!.odometer}:{}),
      paid:total.amount+(service.rental?.depositAmount??0),periodMinutes:service.rental?.periodMinutes??null,maxPeriods:service.rental?.maxPeriods??1,
      pricing:{lines:[{code:'base',label:service.name,amount:total,quantity:1}],subtotal:total,tax:{...total,amount:0},deposit:{...total,amount:service.rental?.depositAmount??0},total},...over});
  }
  const port=business.port(),first=services[0]!,service=serviceIn(business.state.inventory,first);
  const base=async()=>{const {revision,inventoryRevision,calendarRevision}=await port.journey!.read(first);return {serviceId:first,revision,inventoryRevision,calendarRevision};};
  await port.journey!.write({...await base(),action:'save',idempotencyKey:'sample-form-saved',document:firstForm(service,type)});
  const pickup=pickupOf(business.state.inventory,service),live=await port.journey!.write({...await base(),action:'publish',idempotencyKey:'sample-form-published',reviewedTimezone:zone,...(pickup?{reviewedPickup:pickup}:{})});
  await port.website!.write({action:'save',serviceId:first,revision:0,idempotencyKey:'c0000000-0000-4000-8000-0000000000a1',profile:{...FIRST_PROFILE,origin:'https://www.sample-business.example'}});
  await port.website!.write({action:'install',serviceId:first,revision:1,idempotencyKey:'c0000000-0000-4000-8000-0000000000a2',installationId:live.installationId!,versionId:live.activeVersionId!});
  return business;
}
