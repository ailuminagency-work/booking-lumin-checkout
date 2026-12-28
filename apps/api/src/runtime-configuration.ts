import {z} from 'zod';
import {Selection,toInventoryService,type OwnerCalendar,type CalendarCheck} from '@lumin/contracts';
import {createPricingEngine} from '@lumin/core';
import {journeyVisible,type BookingOption,type BookingProblem,type BookingState,type JourneyContract} from '@lumin/workflow';
import {calendarDepartures,checkCalendarAllocation} from './calendar-allocation';

export class RuntimeProblem extends Error {
  constructor(readonly code:BookingProblem,readonly field?:string){super(code);}
}
type Answers=BookingState['answers'];
const customerKinds=['name','email','phone','driver','question'];
const invalid=(field:string):never=>{throw new RuntimeProblem('INVALID_CONFIGURATION',field);};
const text=z.string().trim().min(1).max(400).regex(/^[^\p{Cc}]+$/u);
export function dateValue(value:unknown){
  const date=z.iso.date().safeParse(value);
  return date.success&&date.data>='1900-01-01'&&date.data<'9999-01-01'?date.data:null;
}

export function validateCustomer(contract:JourneyContract,answers:Answers,input:BookingState['customer'],minimumAge:number|null){
  const output:Record<string,string>={};
  const reject=(field:string):never=>{throw new RuntimeProblem('INVALID_CUSTOMER',field);};
  for(const step of contract.steps){
    if(!customerKinds.includes(step.kind)||!journeyVisible(step,answers))continue;
    const key=step.id;
    if(!step.required&&input[key]===undefined)continue;
    const value=text.safeParse(input[key]).data??reject(key);
    if(step.kind==='email'&&(value.length>254||!z.email().safeParse(value).success))reject(key);
    if(step.kind==='phone'&&(value.length>32||!/^\+?[\d ()-]{7,32}$/.test(value)||
      !/^\d{7,15}$/.test(value.replace(/\D/g,''))))reject(key);
    if(['driver','name'].includes(step.kind)&&(!/\p{L}/u.test(value)||value.length>120))reject(key);
    output[key]=value;
  }
  if(minimumAge!==null){
    const value=input.driver_age;
    if(!value||!/^[1-9]\d{0,2}$/.test(value)||Number(value)<minimumAge||Number(value)>120)
      throw new RuntimeProblem('ELIGIBILITY_FAILED','driver_age');
    output.driver_age=value;
  }
  if(!output.name||!output.email||Object.keys(input).some(key=>!Object.hasOwn(output,key)))reject('customer');
  return output;
}

export function configure(calendar:OwnerCalendar,contract:JourneyContract,answers:Answers){
  const service=calendar.inventory.services.find(s=>s.id===contract.serviceId);
  if(!service?.active)throw new RuntimeProblem('JOURNEY_UPDATED');
  const catalog=toInventoryService(service,calendar.tenantId,calendar.inventory.currency);
  if(!catalog)throw new RuntimeProblem('CAPABILITY_UNSUPPORTED');
  const date=dateValue(answers.date)??invalid('date');
  const allowed=new Set(['date']);
  let periods=1;
  const rental=service.rental;
  if(rental){
    if(rental.periodMinutes%1440){
      allowed.add('periods');
      periods=typeof answers.periods==='number'?answers.periods:invalid('periods');
    }else{
      allowed.add('return_date');
      const end=dateValue(answers.return_date)??invalid('return_date');
      periods=(Date.parse(end)-Date.parse(date))/60000/rental.periodMinutes;
    }
    if(!Number.isInteger(periods)||periods<rental.minPeriods||periods>rental.maxPeriods||
      periods*rental.periodMinutes>365*1440)invalid(allowed.has('periods')?'periods':'return_date');
  }
  const selected:Selection['answers']={};
  let addonIds:string[]=[];
  for(const step of contract.steps){
    if(!journeyVisible(step,answers)||!['package','vehicle','location','guests','catalog','addons',
      'mobile_address','pickup_location','category'].includes(step.kind))continue;
    const key=step.id,value=answers[key];
    allowed.add(key);
    if(value===undefined&&!step.required)continue;
    if(step.kind==='mobile_address'){
      const parts=(v:string)=>v.split(',').map(s=>s.trim().toLowerCase());
      const area=parts(contract.serviceArea??'');
      const address=parts(text.safeParse(value).data??'');
      if(area.some(v=>!v)||address.length<=area.length||address.some(v=>!v)||(address[0]?.length??0)<3||
        address.slice(-area.length).some((value,index)=>value!==area[index]))
        throw new RuntimeProblem('ELIGIBILITY_FAILED',key);
      continue;
    }
    const id=step.kind==='catalog'?key.slice('catalog_'.length):key;
    if(step.inputType==='number'){
      if(typeof value!=='number'||!Number.isSafeInteger(value)||value<(step.min??0)||value>(step.max??100000))return invalid(key);
      selected[id]={quantity:value,choiceIds:[]};
      continue;
    }
    const ids=step.inputType==='multi'&&Array.isArray(value)?value:
      step.inputType==='select'&&typeof value==='string'?[value]:invalid(key);
    if((step.required&&!ids.length)||new Set(ids).size!==ids.length||
      ids.some(id=>!step.choices.some(c=>c.id===id)))invalid(key);
    if(step.kind==='addons')addonIds=ids;
    else if(!['pickup_location','category'].includes(step.kind)&&ids.length)selected[id]={choiceIds:ids};
  }
  for(const key of Object.keys(answers))if(!allowed.has(key))invalid(key);
  const selection=Selection.parse({serviceId:service.id,answers:selected,addonIds,...(rental?{rentalPeriods:periods}:{})});
  const quantity=selected.guests?.quantity??1;
  const pricing=(()=>{
    try{return createPricingEngine().price(catalog,selection,contract.promotion?
      {promotion:contract.promotion,departureDate:date}:undefined);}
    catch{return invalid('selection');}
  })();
  const total=pricing.total.amount,deposit=pricing.deposit.amount,due=total+deposit;
  if(!Number.isSafeInteger(due)||due<1)throw new RuntimeProblem('CAPABILITY_UNSUPPORTED');
  const location=typeof answers.mobile_address==='string'?answers.mobile_address:
    calendar.inventory.locations.find(l=>l.id===service.locationId)?.name??'';
  const amounts={total,deposit,due,currency:pricing.total.currency,tax:pricing.tax.amount,location,
    lines:pricing.lines.map(l=>({label:l.label,amount:l.amount.amount*l.quantity}))};
  const resourceName=(id:string|null)=>calendar.inventory.resources.find(r=>r.id===id)?.name??'';
  const day=new Intl.DateTimeFormat('sv-SE',{timeZone:calendar.timezone});
  // A fixed elapsed rental period may finish on a different local day at
  // a DST change. Do not advertise a choice the quote will have to reject.
  const matchesDates=(p:{start:string;end:string})=>day.format(new Date(p.start))===date&&
    (!rental||!answers.return_date||day.format(new Date(p.end))===answers.return_date);
  function options():BookingOption[]{
    return calendarDepartures(calendar,service!,date,quantity,periods)
      .filter(matchesDates)
      .flatMap(p=>p.options.map(o=>({start:p.start,end:p.end,resourceId:o.resourceId,
        resourceName:resourceName(o.resourceId),remaining:o.remaining})));
  }
  function prove(option:BookingOption){
    const check:CalendarCheck={serviceId:contract.serviceId,start:option.start,quantity,periods,resourceId:option.resourceId};
    const proof=checkCalendarAllocation(calendar,check);
    const match=proof.options.find(o=>o.resourceId===option.resourceId);
    if(!match||proof.end!==option.end||option.resourceName!==resourceName(option.resourceId)||
      !matchesDates(proof))
      throw new RuntimeProblem(service!.mode==='SCHEDULED_CAPACITY'?'CAPACITY_CHANGED':'RESOURCE_CHANGED');
    return {check,match};
  }
  return {selection,pricing,amounts,options,prove};
}
