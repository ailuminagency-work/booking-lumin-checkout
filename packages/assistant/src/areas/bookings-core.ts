import {z} from 'zod';
import {
  MoveOption,SaveOwnerOperation,visibleText,type MovePreview,type OperationAction,type OperationBooking,type OperationLead,type OwnerOperations,
} from '@lumin/contracts';
import {describeChanges,same,type Description} from '../changes';
import {namedBookings} from '../impact';
import {defineKind} from '../kinds';
import {priceLabel} from '../money';
import type {BusinessView} from '../state';
import {dateLabel,instantLabel,localDate,timeLabel,toLocal,toMinute} from '../time';
import {RefusedProposal,StaleProposal} from '../types';
import {nameOnCard} from './catalog-core';
import {seasonLabel} from './forms-core';

/** Bookings and enquiries: where one stands, what can be done with it now, and the commands that do it. */

const id=z.guid();
/** The product keeps notes on one line. */
const note=z.string().trim().min(1).max(1000).regex(/^[^\p{Cc}]+$/u,'Write it without line breaks.');
export const bookingBy=(operations:OwnerOperations,value:string):OperationBooking|undefined=>{
  const key=value.trim().toLowerCase();
  return operations.bookings.find(booking=>booking.id===key||booking.reference.toLowerCase()===key);
};
/** Payments of these providers never moved any money. */
export const isSimulated=(booking:Pick<OperationBooking,'provider'>)=>booking.provider==='staging_mock'||booking.provider==='mock';
/** For all the others. 0175_journey_stripe_attempts.sql refuses every payment that is not a test. Change this together with it. */
export const TEST_MODE='Today payments through a provider work only in its test mode, so no real money has moved.';
/** What a unit is called today, with its plate or whatever else tells it from another one of the same name. */
export async function unitNames(view:BusinessView):Promise<(id:string|null)=>string|null>{
  const inventory=await view.inventory(),names=new Map<string|null,string|null>([[null,null]]);
  return id=>{
    if(!names.has(id)){
      const unit=inventory.resources.find(item=>item.id===id);
      names.set(id,unit?visibleText(nameOnCard(inventory,unit)):'Unknown');
    }
    return names.get(id)??null;
  };
}
/** A booking with the name of its unit as it is shown. Commands and facts hold only the id, because it stays the same unit under a new name. */
export const withUnit=async(view:BusinessView,booking:OperationBooking):Promise<OperationBooking>=>({...booking,resourceName:(await unitNames(view))(booking.resourceId)});

// ---- In words -----------------------------------------------------------------

export const isRental=(booking:Pick<OperationBooking,'mode'>)=>booking.mode==='DATE_RANGE_RESOURCE';
export const hasGuests=(booking:Pick<OperationBooking,'mode'>)=>booking.mode==='SCHEDULED_CAPACITY'||booking.mode==='EXCLUSIVE_RESOURCE_SLOT';
/** The customer has the unit right now, however late it is. */
export const isOut=(booking:Pick<OperationBooking,'mode'|'phase'>)=>booking.phase==='IN_USE'||booking.phase==='CHECKED_IN'&&isRental(booking);
/** `Fri, Dec 25, 2026, 10:00 AM to 12:00 PM`. */
export function spanLabel(start:string,end:string,zone:string):string{
  const to=toLocal(end,zone);
  return instantLabel(start,zone)+' to '+(localDate(start,zone)===to.slice(0,10)?timeLabel(toMinute(to.slice(11))):instantLabel(end,zone));
}
export const km=(reading:number)=>new Intl.NumberFormat('en-US').format(reading)+' km';

/** Where a booking stands, whatever the time is. */
export function stageOf(booking:Pick<OperationBooking,'state'|'phase'|'mode'>):string{
  return booking.state==='refunded'?'Refunded':{
    UPCOMING:'Confirmed, not begun',DISPATCHED:'On the way',ARRIVED:'Arrived',IN_SERVICE:'Work in progress',
    CHECKED_IN:isRental(booking)?'Handed over':'Checked in',COMPLETED:'Finished',IN_USE:'Picked up',RETURNED:'Returned and finished',CANCELLED:'Cancelled',
  }[booking.phase];
}
/** The same with a look at the clock: what is due, late, or was never marked. */
export function statusWords(booking:OperationBooking,now:string):string{
  const stage=stageOf(booking).toLowerCase(),begun=Date.parse(booking.start)<=Date.parse(now),over=Date.parse(booking.end)<=Date.parse(now);
  if(booking.state!=='confirmed')return stage;
  if(booking.phase!=='UPCOMING')return stage+(over?isRental(booking)?', overdue':', past its planned end':'');
  if(!begun)return stage;
  const mark=isRental(booking)?'handed over':hasGuests(booking)?'checked in':'arrived';
  return booking.blockedBy?'cannot begin, because '+(booking.resourceName??'the unit')+' is still out on '+booking.blockedBy
    :over?'its time is over, but it was never marked as '+mark:'should have begun, but is not marked as '+mark;
}

/** Every action under the name the model uses, with what it does. */
export const ACTIONS={
  cancel:['cancel','Cancel it'],
  move:['reschedule','Move it to another time or unit'],
  extend:['extend','Make the rental longer'],
  on_the_way:['dispatch','Mark the crew as on the way'],
  arrived:['arrive','Mark it as arrived'],
  start:['start','Mark the work as started'],
  check_in:['checkIn','Check the guests in, or hand over a unit without an odometer'],
  complete:['complete','Mark it as finished'],
  pickup:['pickup','Record that the vehicle was picked up'],
  return:['return','Record that the vehicle came back'],
  note:['note','Add a private note'],
} as const satisfies Record<string,readonly [OperationAction,string]>;
export type ActionName=keyof typeof ACTIONS;
export const ACTION_NAMES=Object.keys(ACTIONS) as [ActionName,...ActionName[]];

// ---- What can be done now --------------------------------------------------------

/** How far a visit has come, and how far an action takes it. */
const ORDER:Partial<Record<OperationAction|OperationBooking['phase'],number>>={
  dispatch:1,DISPATCHED:1,arrive:2,ARRIVED:2,start:3,checkIn:3,pickup:3,IN_SERVICE:3,CHECKED_IN:3,IN_USE:3,complete:4,return:4,
};
/** An action that this sort of booking does not have, with the one to use instead. */
function wrongSort(booking:OperationBooking,action:OperationAction):string|null{
  // Only a unit with vehicle details has an odometer.
  const metered=booking.odometer!==null;
  switch(action){
    case 'extend':return isRental(booking)?null:'Only a rental can be made longer.';
    case 'dispatch':case 'arrive':case 'start':
      return isRental(booking)?'A rental is handed over with '+(metered?'pickup':'check_in')+'.':hasGuests(booking)?'Guests are checked in with check_in.':null;
    case 'checkIn':
      return isRental(booking)?metered?'A vehicle is handed over with pickup, because its odometer has to be recorded.':null
        :hasGuests(booking)?null:'A visit or job is marked with on_the_way, arrived or start.';
    case 'complete':return isRental(booking)&&metered?'A vehicle comes back with return, because its odometer has to be recorded.':null;
    case 'pickup':case 'return':
      return !isRental(booking)?'Only a rental is picked up and returned.':metered?null
        :'This unit has no odometer. It is handed over with check_in and comes back with complete.';
    default:return null;
  }
}
export const suits=(booking:OperationBooking,action:OperationAction)=>wrongSort(booking,action)===null;
/** The server still lists a move for a booking that was partly paid back, but then never finds a time for it. */
const isStuck=(booking:OperationBooking,action:OperationAction)=>(action==='reschedule'||action==='extend')&&booking.paymentState!=='succeeded';
/** Why the server would refuse this now, or null when it is allowed. The server's own list of allowed actions decides, this only explains it. */
export function whyNot(booking:OperationBooking,action:OperationAction,{now,timezone}:Pick<OwnerOperations,'now'|'timezone'>):string|null{
  if(booking.actions.includes(action))return isStuck(booking,action)
    ?'Part of the payment was given back at the payment provider, and such a booking cannot be moved or made longer any more.':null;
  if(booking.state==='refunded')return 'It was paid back in full at the payment provider, so only private notes are possible.';
  if(booking.state!=='confirmed')return 'It is already '+(booking.state==='completed'?'finished':'cancelled')+'.';
  const wrong=wrongSort(booking,action);
  if(wrong)return wrong;
  const from=instantLabel(booking.start,timezone),begun=Date.parse(booking.start)<=Date.parse(now),unit=booking.resourceName??'The unit';
  // Only a return with an odometer can be recorded for an earlier moment. A late one is refused as long as this booking is in its way.
  if(booking.blockedBy)return unit+' is still out on '+booking.blockedBy+
    (booking.odometer===null?', so ':'. If it came back in time, record that return first, with the time it really came back. If not, ')+
    (booking.actions.includes('cancel')?'this booking can only be moved or cancelled.':'nothing can be done here, because this is part of a combined booking.');
  if(action==='cancel'||action==='reschedule'||action==='extend'){
    if(begun)return 'It began on '+from+'. A booking can only be cancelled, moved or made longer before it begins.'+
      (booking.phase==='UPCOMING'?' If the customer did not come, a private note is the place for it.':'');
    if(!booking.actions.includes('cancel'))return 'It belongs to a combined booking, which cannot be changed one by one.';
    if(!booking.actions.includes('reschedule'))return 'Its service is switched off or works in another way now, so it can only be cancelled.';
    return 'It is already as long as the service allows.';
  }
  if(!begun)return 'It has not begun yet. This is possible from '+from+'.';
  if(isRental(booking)&&booking.phase==='UPCOMING'){
    if(booking.actions.some(item=>item==='pickup'||item==='checkIn'))return 'It was not handed over yet. Record that first.';
    return Date.parse(booking.end)<=Date.parse(now)?'The rental time is over, so it can no longer be handed over.'
      :unit+' is switched off or marked for maintenance, so it cannot be handed over.';
  }
  if(action==='dispatch'&&booking.phase==='UPCOMING')return 'The customer comes to you for this one. Mark it as arrived instead.';
  return (ORDER[action]??0)<=(ORDER[booking.phase]??0)?'It is already marked as '+stageOf(booking).toLowerCase()+'.'
    :'It is '+stageOf(booking).toLowerCase()+' now, and another step has to come first.';
}

// ---- Bookings: the command ---------------------------------------------------------

const instant=z.iso.datetime(),reading=z.number().int().min(0).max(10000000);
/** A free time and unit that the server offers. */
const Place=MoveOption.omit({resourceName:true});
export type Place=z.output<typeof Place>;
export const BookingCommand=z.discriminatedUnion('action',[
  z.strictObject({bookingId:id,action:z.enum(['cancel','dispatch','arrive','start','checkIn','complete']),note:note.nullable()}),
  z.strictObject({bookingId:id,action:z.literal('note'),note}),
  z.strictObject({bookingId:id,action:z.literal('pickup'),at:instant,odometer:reading,maintenanceAt:reading.nullable(),note:note.nullable()}),
  z.strictObject({bookingId:id,action:z.literal('return'),at:instant,odometer:reading,note:note.nullable()}),
  // The day is not part of it: it is the day of the option, and the card shows that one.
  z.strictObject({bookingId:id,action:z.literal('reschedule'),option:Place}),
  z.strictObject({bookingId:id,action:z.literal('extend'),periods:z.number().int().min(1).max(10000),option:Place}),
]);
export type BookingCommand=z.output<typeof BookingCommand>;

/** The fields a command changes, exact in everything a customer can be told and in what can be done next. */
export function outcomeOf(command:BookingCommand):Partial<OperationBooking>{
  switch(command.action){
    case 'note':return {};
    case 'cancel':return {state:'cancelled',phase:'CANCELLED',actions:['note']};
    case 'dispatch':return {phase:'DISPATCHED',actions:['note','arrive','start']};
    case 'arrive':return {phase:'ARRIVED',actions:['note','start']};
    case 'start':return {phase:'IN_SERVICE',actions:['note','complete']};
    case 'checkIn':return {phase:'CHECKED_IN',actions:['note','complete']};
    case 'complete':return {state:'completed',phase:'COMPLETED',actions:['note']};
    case 'pickup':return {phase:'IN_USE',actions:['note','return'],pickupAt:command.at,startOdometer:command.odometer,
      ...(command.maintenanceAt===null?{}:{maintenanceAt:command.maintenanceAt})};
    case 'return':return {state:'completed',phase:'RETURNED',actions:['note'],returnAt:command.at,endOdometer:command.odometer,odometer:command.odometer};
    case 'reschedule':case 'extend':{
      const {start,end,resourceId}=command.option;
      return {start,end,resourceId,resourceName:null,blockedBy:undefined,...(command.action==='extend'?{periods:command.periods}:{})};
    }
  }
}
const VISIT=['dispatch','arrive','checkIn','start','complete'] as const;
/**
 * The steps from where a booking stands to this action, which comes last, or
 * null when there is no way. The product wants every step of a visit one after
 * the other, but an owner who has not marked anything says only "it is done".
 */
export function stepsTo(booking:OperationBooking,action:OperationAction):OperationAction[]|null{
  const steps:OperationAction[]=[],before=VISIT.slice(0,Math.max(0,VISIT.findIndex(step=>step===action)));
  if(isStuck(booking,action))return null;
  for(let current=booking;;){
    if(current.actions.includes(action))return [...steps,action];
    const next=before.filter(step=>current.actions.includes(step)).at(-1);
    if(!next)return null;
    steps.push(next);
    current={...current,...outcomeOf({bookingId:current.id,action:next,note:null})};
  }
}

/** What the card shows of the booking as it is. */
type Stand=Pick<OperationBooking,'reference'|'state'|'phase'|'mode'|'start'|'end'|'resourceId'|'periods'|'pickupAt'|'startOdometer'|'returnAt'|
  'endOdometer'|'maintenanceAt'>&{customer:string;service:string};
const described=(stand:Stand,zone:string,called:(id:string|null)=>string|null):Description=>[
  ['Status',stageOf(stand)],['Time',spanLabel(stand.start,stand.end,zone)],['Unit',called(stand.resourceId)],['Rental periods',String(stand.periods)],
  ['Picked up',stand.pickupAt&&instantLabel(stand.pickupAt,zone)],['Odometer at pickup',stand.startOdometer===null?null:km(stand.startOdometer)],
  ['Returned',stand.returnAt&&instantLabel(stand.returnAt,zone)],['Odometer at return',stand.endOdometer===null?null:km(stand.endOdometer)],
  ['Maintenance due at',stand.maintenanceAt===null?null:km(stand.maintenanceAt)],
];

/** The return would trip the maintenance mark, and the server takes the unit out of service. */
export const needsMaintenance=(booking:OperationBooking,odometer:number)=>booking.maintenanceAt!==null&&odometer>=booking.maintenanceAt;
/**
 * Later bookings of the same unit that a return at this moment would run into.
 * The server refuses the return until they are moved or cancelled. It compares
 * the time that is kept free, so breaks and travel count.
 */
async function inTheWay(view:BusinessView,booking:OperationBooking,at:string,maintenance:boolean):Promise<string|null>{
  const {bookings,timezone,now}=await view.operations(),unit=booking.resourceName??'The unit';
  const later=bookings.filter(item=>item.id!==booking.id&&item.resourceId===booking.resourceId&&Date.parse(item.start)>Date.parse(booking.start)&&
    (item.state==='confirmed'||item.state==='refunded'&&item.phase==='UPCOMING'));
  if(!later.length)return null;
  const {schedules,inventory}=await view.calendar(),NONE={prepMinutes:0,cleanupMinutes:0,travelMinutes:0};
  const policyOf=(item:OperationBooking)=>schedules.find(schedule=>schedule.scope==='service'&&schedule.targetId===item.serviceId)?.policy??NONE;
  const pause=Math.max(inventory.services.find(item=>item.id===booking.serviceId)?.turnaroundMinutes??0,
    inventory.resources.find(item=>item.id===booking.resourceId)?.turnaroundMinutes??0);
  const ready=Date.parse(at)+(policyOf(booking).cleanupMinutes+policyOf(booking).travelMinutes+pause)*60000;
  const late=later.filter(item=>Date.parse(item.start)-(policyOf(item).prepMinutes+policyOf(item).travelMinutes)*60000<ready);
  const still=maintenance?later.filter(item=>item.state==='confirmed'&&Date.parse(item.end)>Date.parse(now)):[];
  return late.length?unit+' would not be ready for '+namedBookings(late,timezone)+'. '+
      (booking.odometer===null?'Move':'If it came back earlier, give that time. If not, move')+' or cancel that booking first, then record the return.'
    :still.length?'With this reading '+unit+' has to go to maintenance ('+km(booking.maintenanceAt!)+'), but '+namedBookings(still,timezone)+' still '+
      (still.length===1?'needs':'need')+' it. Move or cancel that first, then record the return.':null;
}
async function handoverProblem(view:BusinessView,booking:OperationBooking,command:Extract<BookingCommand,{odometer:number}>):Promise<string|null>{
  const {now,timezone}=await view.operations(),label=(value:string)=>instantLabel(value,timezone);
  const unit=booking.resourceName??'The vehicle',at=Date.parse(command.at);
  if(at>Date.parse(now))return label(command.at)+' is in the future. Only what has happened can be recorded.';
  if(command.action==='return'){
    if(at<=Date.parse(booking.pickupAt!))return unit+' was picked up on '+label(booking.pickupAt!)+', so the return has to be later.';
    if(command.odometer<booking.startOdometer!)return unit+' was picked up with '+km(booking.startOdometer!)+'. The reading at the return cannot be lower.';
    return inTheWay(view,booking,command.at,needsMaintenance(booking,command.odometer));
  }
  if(at<Date.parse(booking.start))return 'The rental begins on '+label(booking.start)+', so the pickup cannot be earlier.';
  if(at>=Date.parse(booking.end))return 'The rental ended on '+label(booking.end)+', so the pickup has to be earlier.';
  if(command.odometer<(booking.odometer??0))return 'The last recorded reading of '+unit+' is '+km(booking.odometer!)+'. The new one cannot be lower.';
  const mark=command.maintenanceAt??booking.maintenanceAt;
  if(command.maintenanceAt!==null&&booking.maintenanceAt!==null&&command.maintenanceAt>booking.maintenanceAt)
    return unit+' already has its maintenance due at '+km(booking.maintenanceAt)+', and a pickup can only make that earlier.';
  return mark!==null&&mark<=command.odometer
    ?'Maintenance of '+unit+' is due at '+km(mark)+'. It cannot be handed over with '+km(command.odometer)+'. Check both numbers.':null;
}
/** Why a booking cannot be moved or made longer, in words for the owner. */
export function moveProblem(action:'reschedule'|'extend',preview:Pick<MovePreview,'issue'|'due'|'currency'>):string{
  const longer=action==='extend';
  switch(preview.issue){
    case 'PRICE_CHANGED':return 'The price or a name in this service has changed since the customer booked. A booking can only be '+
      (longer?'made longer':'moved')+' at exactly the price that was paid, so this one can only stay as it is or be cancelled.';
    case 'PAYMENT_REQUIRED':return 'The longer rental costs '+priceLabel(preview.due,preview.currency)+' more, and Booking Lumin cannot charge for that. '+
      'The extra time would have to be a new booking.';
    default:return longer?'The longer rental does not fit. Somebody else needs the unit right afterwards, or the new return time is outside your hours.'
      :'Nothing is free for this booking then: closed, already full, too short notice or too far ahead.';
  }
}
/**
 * Why a booking would not cost on another day what was paid for it. The server calculates every day with the form it was made
 * with, so when that has a seasonal price, the booking can be moved within the season or outside of it. `everywhere`: the
 * service has changed, so no other day is any better. `preview` asks the server about a day.
 */
export async function priceProblem(view:BusinessView,booking:OperationBooking,date:string,preview:(day:string)=>Promise<Pick<MovePreview,'issue'>>):Promise<{why:string;everywhere:boolean}>{
  const {timezone}=await view.operations(),service=(await view.inventory()).services.find(({id})=>id===booking.serviceId),booked=localDate(booking.start,timezone);
  const sold=view.has('journey')?(await view.journey(booking.serviceId).catch(()=>null))?.versions.find(({versionId})=>versionId===booking.versionId):undefined;
  const season=sold?.document.promotion,counts=(day:string)=>!!season?.enabled&&day>=season.startsOn&&day<=season.endsOn,then=counts(booked);
  const seasonal=season?counts(date)!==then:!sold&&date!==booked&&(booking.mode==='SCHEDULED_CAPACITY'||booking.mode==='EXCLUSIVE_RESOURCE_SLOT');
  // On its own day no season makes a difference. If nothing else is free there, the server does not say what it would cost.
  const fare=booking.pricing.lines.find(({code})=>code==='base'||code==='question:guests')?.amount.amount;
  if(!seasonal||fare!==undefined&&service&&fare!==service.price||(await preview(booked)).issue==='PRICE_CHANGED')
    return {everywhere:true,why:moveProblem('reschedule',{issue:'PRICE_CHANGED',due:0,currency:booking.pricing.total.currency})};
  const exactly=' A booking can only be moved at exactly the price that was paid';
  return {everywhere:false,why:!season?'On '+dateLabel(date)+' it would not cost what was paid for it. Either a seasonal price counts on one of the two days and not on the other, or the service has changed since.'+
    exactly+'. Another day can still work.'
    :'A booking keeps the prices of the form it was made with. That form has a seasonal price ('+seasonLabel(season)+'), and this one was booked '+(then?'at it':'at the usual price')+', but '+
      dateLabel(date)+' is '+(then?'not ':'')+'in that season.'+exactly+', so only a day '+(then?'in':'outside')+' that season can work.'};
}
const named=(booking:OperationBooking)=>booking.reference+' of '+visibleText(booking.customer.name);

export const bookingAction=defineKind<BookingCommand,Stand|null>({
  kind:'bookings.action',area:'bookings',object:'booking',command:BookingCommand,
  writes:command=>['booking:'+command.bookingId],touches:()=>['bookings'],
  async facts(view,command){
    const operations=await view.operations(),booking=operations.bookings.find(item=>item.id===command.bookingId);
    if(!booking)return null;
    // That it is still allowed is part of what was decided. Approval compares the facts first, so this is the place to say why not.
    const reason=whyNot(await withUnit(view,booking),command.action,operations);
    if(reason)throw new StaleProposal(booking.reference+': '+reason);
    const {state,phase,mode,start,end,resourceId,periods,pickupAt,startOdometer,returnAt,endOdometer,maintenanceAt}=booking;
    return {reference:booking.reference,customer:visibleText(booking.customer.name),service:booking.serviceName,state,phase,mode,start,end,resourceId,periods,
      pickupAt,startOdometer,returnAt,endOdometer,maintenanceAt:command.action==='pickup'||command.action==='return'?maintenanceAt:null};
  },
  async show(command,facts,view){
    const zone=(await view.operations()).timezone,called=await unitNames(view),stand=facts!,move='option' in command?command.option:null;
    const reserved=move&&(move.occupiedStart!==move.start||move.occupiedEnd!==move.end)?spanLabel(move.occupiedStart,move.occupiedEnd,zone):null;
    return {
      target:{id:command.bookingId,name:[stand.reference,stand.customer,stand.service,instantLabel(stand.start,zone)].join(' · ')},
      changes:describeChanges(described(stand,zone,called),[...described({...stand,...outcomeOf(command)} as Stand,zone,called),
        ['Kept free in the calendar',reserved],['Private note','note' in command?command.note:null]]),
    };
  },
  async refusal(view,command){
    const operations=await view.operations(),found=operations.bookings.find(item=>item.id===command.bookingId);
    if(!found)return 'There is no booking with this id. Look it up with list_bookings.';
    const booking=await withUnit(view,found),reason=whyNot(booking,command.action,operations)??await (async()=>{
      switch(command.action){
        case 'pickup':case 'return':return handoverProblem(view,booking,command);
        case 'complete':return isRental(booking)?inTheWay(view,booking,operations.now,false):null;
        default:return null;
      }
    })();
    return reason&&booking.reference+': '+reason;
  },
  project:{operations:(value,command)=>({...value,
    bookings:value.bookings.map(booking=>booking.id===command.bookingId?{...booking,...outcomeOf(command)}:booking)})},
  contended:command=>({serviceId:null,resourceId:'option' in command?command.option.resourceId:null}),
  booking:command=>command.bookingId,
  async apply({port,view,command,key}){
    const {bookings,timezone}=await view.operations(),booking=bookings.find(item=>item.id===command.bookingId)!;
    const target={bookingId:booking.id,revision:booking.revision};
    let request:SaveOwnerOperation;
    if(command.action==='reschedule'||command.action==='extend'){
      const move=command.action==='extend'?{...target,action:command.action,periods:command.periods}
        :{...target,action:command.action,date:localDate(command.option.start,timezone)};
      // The server wants its option back as it is, with the name of the unit in it.
      const preview=await port.operations!.preview(move),option=preview.options.find(({start,end,resourceId})=>same([start,end,resourceId],[command.option.start,command.option.end,command.option.resourceId]));
      if(!option){
        const gone=preview.issue==='PRICE_CHANGED'||preview.issue==='PAYMENT_REQUIRED';
        // A customer in the middle of a checkout holds a time for ten minutes. The code lets the server ask for that before it gives up.
        const words=gone?moveProblem(command.action,preview)
          :spanLabel(command.option.start,command.option.end,timezone)+' is no longer free for '+booking.reference+'. Nothing was changed.';
        throw Object.assign(new RefusedProposal(words),gone?{}:{code:'CONFLICT'});
      }
      request={...move,idempotencyKey:key,option};
    // The product wants a field without a value to be missing, not empty.
    }else request=SaveOwnerOperation.parse(Object.fromEntries(Object.entries({...command,...target,idempotencyKey:key}).filter(([,value])=>value!==null)));
    const saved=(await port.operations!.write(request)).bookings.find(item=>item.id===booking.id)!;
    const name=named(saved),when=spanLabel(saved.start,saved.end,timezone),{resourceName:unit}=await withUnit(view,saved);
    return {
      object:{type:'booking',id:saved.id,name:saved.reference},
      lines:[command.action==='note'?'Added a private note to '+name+'.'
        :command.action==='cancel'?'Cancelled '+name+' ('+when+').'
        :command.action==='reschedule'?'Moved '+name+' to '+when+(unit?', '+unit:'')+'.'
        :command.action==='extend'?name+' is now a rental of '+saved.periods+' periods: '+when+'.'
        :name+' is now marked as: '+stageOf(saved).toLowerCase()+'.',
      ...(command.action==='return'&&saved.startOdometer!==null?[km(command.odometer-saved.startOdometer)+' were driven.']:[]),
      ...(command.action==='return'&&saved.maintenanceDue
        ?[(unit??'The vehicle')+' is due for maintenance and is switched off until you switch it on again.']:[])],
      ...(command.action==='cancel'&&!isSimulated(booking)?{nextStep:{open:'booking' as const,id:saved.id,
        text:'Booking Lumin has not paid anything back. If the customer should get money back, do that at your payment provider. '+TEST_MODE}}:{}),
    };
  },
});

// ---- Enquiries --------------------------------------------------------------------

export const LEAD_WORDS:Record<OperationLead['state'],string>={NEW:'New',CONTACTED:'Contacted',CONVERTED:'Linked to a booking',CLOSED:'Closed'};
export const isOpen=(lead:OperationLead)=>lead.state==='NEW'||lead.state==='CONTACTED';
/** Why the server would not link this booking, or null. Same service, same email address, and one enquiry per booking. */
export function linkProblem(lead:OperationLead,booking:OperationBooking,leads:readonly OperationLead[]):string|null{
  const {reference,state}=booking;
  return state!=='confirmed'&&state!=='completed'?reference+' is '+stageOf(booking).toLowerCase()+'. Only a booking that stands can be linked.'
    :booking.serviceId!==lead.serviceId?reference+' is for another service than the enquiry.'
    :booking.customer.email.toLowerCase()!==lead.email.toLowerCase()?reference+' was made with another email address than the enquiry.'
    :leads.some(item=>item.id!==lead.id&&item.bookingId===booking.id)?reference+' is already linked to another enquiry.':null;
}
export const LeadCommand=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('create'),name:z.string().trim().min(1).max(200).regex(/^[^\p{Cc}]+$/u),email:z.email().max(254).toLowerCase(),
    phone:z.string().regex(/^\+[1-9]\d{6,14}$/).nullable(),serviceId:id,requestedDate:z.iso.date().nullable(),notes:note.nullable()}),
  z.strictObject({action:z.enum(['contact','close']),leadId:id}),
  z.strictObject({action:z.literal('convert'),leadId:id,bookingId:id}),
]);
export type LeadCommand=z.output<typeof LeadCommand>;
const AFTERWARDS={contact:'CONTACTED',close:'CLOSED',convert:'CONVERTED'} as const;

export const leadAction=defineKind<LeadCommand,{name:string|null;state:OperationLead['state']|null;service:string|null;booking:string|null}|null>({
  kind:'leads.action',area:'leads',object:'lead',command:LeadCommand,
  creates:command=>command.action==='create',
  writes:command=>'leadId' in command?['lead:'+command.leadId]:[],
  reads:command=>command.action==='convert'?['booking:'+command.bookingId]:[],
  async facts(view,command){
    const {leads,services,bookings}=await view.operations(),serviceName=(serviceId:string)=>services.find(service=>service.id===serviceId)?.name??null;
    if(command.action==='create')return {name:null,state:null,service:serviceName(command.serviceId),booking:null};
    const lead=leads.find(item=>item.id===command.leadId);
    return lead?{name:visibleText(lead.name),state:lead.state,service:serviceName(lead.serviceId),
      booking:command.action==='convert'?bookings.find(item=>item.id===command.bookingId)?.reference??null:null}:null;
  },
  show(command,facts){
    if(command.action==='create')return {target:{id:null,name:'Enquiry of '+command.name},changes:describeChanges(null,[
      ['Name',command.name],['Email',command.email],['Phone',command.phone],['Service',facts!.service],
      ['Requested date',command.requestedDate&&dateLabel(command.requestedDate)],['Notes',command.notes]])};
    return {target:{id:command.leadId,name:'Enquiry of '+facts!.name+(facts!.service?' · '+facts!.service:'')},
      changes:describeChanges([['Status',LEAD_WORDS[facts!.state!]]],[['Status',LEAD_WORDS[AFTERWARDS[command.action]]],['Booking',facts!.booking]])};
  },
  async refusal(view,command){
    const {leads,services,bookings}=await view.operations();
    if(command.action==='create')return services.some(service=>service.id===command.serviceId&&service.active)?null
      :'There is no active service with this id. If it was only proposed, the owner has to approve it first.';
    const lead=leads.find(item=>item.id===command.leadId);
    if(!lead)return 'There is no enquiry with this id. Look it up with list_enquiries.';
    if(!isOpen(lead))return 'This enquiry is already '+LEAD_WORDS[lead.state].toLowerCase()+'.';
    if(command.action!=='convert')return command.action==='contact'&&lead.state==='CONTACTED'?'This enquiry is already marked as contacted.':null;
    const booking=bookings.find(item=>item.id===command.bookingId);
    return booking?linkProblem(lead,booking,leads):'There is no booking with this id. Look it up with list_bookings.';
  },
  project:{operations(value,command,created){
    if(command.action==='create'){
      const {action:_,...lead}=command;
      return {...value,leads:[{...lead,id:created,revision:0,state:'NEW',createdAt:value.now,bookingId:null,customerId:null},...value.leads]};
    }
    const linked=command.action==='convert'?command.bookingId:null,booking=value.bookings.find(item=>item.id===linked);
    return {...value,leads:value.leads.map(lead=>lead.id===command.leadId
      ?{...lead,state:AFTERWARDS[command.action],bookingId:booking?.id??null,customerId:booking?.customerId??null}:lead)};
  }},
  booking:command=>command.action==='convert'?command.bookingId:undefined,
  async apply({port,view,command,key}){
    if(command.action==='create'){
      const {name,email,phone,serviceId,requestedDate,notes}=command;
      const saved=await port.operations!.write({action:'createLead',idempotencyKey:key,name,email,serviceId,
        ...(phone?{phone}:{}),...(requestedDate?{requestedDate}:{}),...(notes?{notes}:{})});
      return {object:{type:'lead',id:saved.receipt!.objectId,name},lines:['Recorded the enquiry of '+name+'.']};
    }
    const lead=(await view.operations()).leads.find(item=>item.id===command.leadId)!,target={leadId:lead.id,revision:lead.revision,idempotencyKey:key};
    const saved=await port.operations!.write(command.action==='convert'?{...target,action:'convertLead',bookingId:command.bookingId}
      :{...target,action:command.action==='contact'?'contactLead':'closeLead'}),after=saved.leads.find(item=>item.id===lead.id)!,name=visibleText(after.name);
    return {object:{type:'lead',id:lead.id,name},lines:['The enquiry of '+name+' is now marked as: '+LEAD_WORDS[after.state].toLowerCase()+
      (command.action==='convert'?' ('+saved.bookings.find(item=>item.id===after.bookingId)!.reference+')':'')+'.']};
  },
});
