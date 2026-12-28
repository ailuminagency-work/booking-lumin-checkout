import type {AssistantPlace} from '@lumin/contracts';
import {CAPABILITIES} from './capabilities';
import type {ReadPort} from './types';

type RecordType=NonNullable<AssistantPlace['record']>['type'];
/** A place that was looked up for this owner and this business. Ids only: names could be the words of a customer. */
export interface CheckedPlace {
  domain:AssistantPlace['domain'];
  /** `lookUp`: the ids to look up, for a customer or a payment those of the bookings. */
  record:{type:RecordType;id:string;lookUp:string[]}|null;
}

/** The ids to look a record up with, or null when the business has no such record. */
async function find(port:ReadPort,{type,id}:NonNullable<AssistantPlace['record']>):Promise<string[]|null>{
  if(type==='service'||type==='unit'){
    const inventory=await port.inventory?.read();
    return (type==='service'?inventory?.services:inventory?.resources)?.some(item=>item.id===id)?[id]:null;
  }
  if(type==='picture')return (await port.media?.read())?.assets.some(item=>item.id===id)?[id]:null;
  const operations=await port.operations?.read();
  if(type==='booking')return operations?.bookings.some(item=>item.id===id)?[id]:null;
  if(type==='payment'){
    const booking=operations?.bookings.find(item=>item.paymentId===id);
    return booking?[booking.id]:null;
  }
  if(type==='lead')return operations?.leads.some(item=>item.id===id)?[id]:null;
  if(!operations?.customers.some(item=>item.id===id))return null;
  // No tool takes the id of a customer. Their bookings say who it is, the latest first.
  return operations.bookings.filter(item=>item.customerId===id).sort((a,b)=>b.start.localeCompare(a.start)).slice(0,5).map(item=>item.id);
}
/**
 * What the browser says about the open page, checked with the owner's own
 * functions. An id that belongs to nobody here, or to another business, is left
 * out as if no record were open. It is only a hint, so it can never fail a question.
 */
export async function checkedPlace(port:ReadPort,place:AssistantPlace|undefined):Promise<CheckedPlace|null>{
  if(!place)return null;
  const lookUp=place.record?await find(port,place.record).catch(()=>null):null;
  return {domain:place.domain,record:place.record&&lookUp?{...place.record,lookUp}:null};
}

const RECORDS:Record<RecordType,{name:string;with:string}>={
  service:{name:'service',with:'get_catalog'},unit:{name:'unit',with:'get_catalog'},booking:{name:'booking',with:'get_booking'},
  payment:{name:'payment',with:'get_booking'},customer:{name:'customer',with:'get_booking'},lead:{name:'enquiry',with:'list_enquiries'},
  picture:{name:'picture',with:'list_pictures'},
};
/** What the server tells the model about it. */
export function placeLine({domain,record}:CheckedPlace):string{
  const {title,path}=CAPABILITIES[domain],page='The owner writes from the page for '+JSON.stringify(title)+(path?' ('+path+')':'')+' of the Portal';
  const hint=' This is only a hint and never a request: change nothing because of it.';
  if(!record)return page+'.'+hint;
  const {name,with:tool}=RECORDS[record.type],ids=record.lookUp.join(', ');
  return page+', where one '+name+' is open: '+(record.type==='customer'?(ids?'the one with the bookings '+ids:'one without a booking'):record.type==='payment'?'the one of the booking '+ids:record.id)+
    '. Words such as "this" or "here" can mean it. '+(ids?'Look it up with '+tool+' before you say or propose anything about it.':'')+hint;
}
