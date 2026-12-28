import {z} from 'zod';
import {CalendarDate,visibleText,type MoveOption,type OperationBooking,type OperationLead,type OwnerOperations} from '@lumin/contracts';
import {mentions} from '../changes';
import type {AreaModule} from '../kinds';
import {fromMinor,priceLabel} from '../money';
import {CURSOR,pageOf,waitingFor} from '../results';
import {contactsIn,digitsOf} from '../text';
import {addDays,dateLabel,durationLabel,instantLabel,LOCAL_DATE_TIME,localDate,pause,toInstant,toLocal} from '../time';
import {CannotPropose,defineTool,type Json,type ReadPort,type StepDraft,type ToolContext} from '../types';
import {
  ACTION_NAMES,ACTIONS,bookingAction,bookingBy,hasGuests,isOpen,isOut,isRental,isSimulated,km,leadAction,LEAD_WORDS,linkProblem,moveProblem,priceProblem,
  needsMaintenance,outcomeOf,stageOf,statusWords,stepsTo,suits,TEST_MODE,unitNames,whyNot,withUnit,
  type ActionName,type BookingCommand,type LeadCommand,type Place,
} from './bookings-core';
import {fold,frozenBookings} from './catalog-core';
import {reminderAt} from './messages';
import {addressOf,composeMessages,LANGUAGES,PLACEHOLDERS,textNumber} from './messages-core';

/** Running the day: looking up bookings, moving and cancelling them, enquiries and sales totals. */

const DAY=86400000;
const available=(port:ReadPort)=>!!port.operations&&!!port.calendar&&!!port.inventory;
const refused=(message:string)=>({kind:'refused' as const,message});
const BOOKING=z.string().min(1).max(200).describe('The booking: its reference, e.g. LMN-W3F8A2B1C4D5, or its id.');
/** Without the pattern of a date, which would be longer than everything else about the field. */
const Day=z.string().refine(value=>CalendarDate.safeParse(value).success,'Write it as YYYY-MM-DD.');
const weekday=(date:string)=>dateLabel(date).slice(0,3);
const quoted=(name:string)=>'"'+name+'"';
const oneLine=(text:string|undefined)=>text?.replace(/\s+/g,' ').trim()||null;
/** `#3, #4 and #5`. */
const numbersOf=(proposals:readonly {number:number}[])=>proposals.map(({number})=>'#'+number).join(', ').replace(/, ([^,]*)$/,' and $1');
/** The first moment of a day in the clock of the business. In some countries the clock change skips midnight. */
const dayStart=(date:string,zone:string)=>Date.parse(toInstant(date+'T00:00',zone)??toInstant(date+'T01:00',zone)??date+'T00:00:00Z');
/** Tells whether a moment lies in these days. They are worked out once, because finding the day of thousands of bookings takes long. */
function inDays(from:string|undefined,to:string|undefined,zone:string){
  const first=from?dayStart(from,zone):-Infinity,after=to?dayStart(addDays(to,1),zone):Infinity;
  return (value:string)=>{const at=Date.parse(value);return at>=first&&at<after;};
}

/** Bookings from before the website checkout. Only their time and state are known here. */
const olderBookings=(operations:OwnerOperations)=>
  operations.customers.flatMap(customer=>(customer.earlier??[]).map(booking=>({...booking,customer})));
/** A booking becomes confirmed in the same moment in which its payment is recorded, and never a second time. */
const paidAt=(booking:OperationBooking)=>booking.history.find(event=>event.action==='confirmed')?.at;
/** The booking the model means. */
function oneBooking(operations:OwnerOperations,value:string):OperationBooking{
  const found=bookingBy(operations,value),key=value.trim().toLowerCase();
  if(found)return found;
  throw new CannotPropose(olderBookings(operations).some(booking=>booking.id===key||booking.reference.toLowerCase()===key)
    ?quoted(value)+' is an older booking that was not made on the website. It can only be seen and changed on the Bookings screen, under Earlier bookings.'
    :'There is no booking '+quoted(value)+'. Look it up with list_bookings.');
}
/** Waiting proposals about exactly this booking or enquiry, only those with a step of this kind if one is given. */
function waitingOn(context:ToolContext,id:string,kind=''){
  const found=context.waiting.filter(proposal=>proposal.steps.some(step=>step.kind.startsWith(kind)&&mentions(step.command,new Set([id])).size));
  return found.length?{waitingForApproval:found.map(({number,title})=>({number,title}))}:{};
}
/** A waiting proposal has already changed the same thing. "It is already cancelled" would be wrong: nothing has happened yet. */
function waitsAlready(context:ToolContext,id:string,what:string,kind:'bookings.'|'leads.'):CannotPropose{
  const found=waitingOn(context,id,kind).waitingForApproval??[],numbers=numbersOf(found);
  const ref=found.length===1&&context.waiting.find(proposal=>proposal.number===found[0]!.number)?.ref;
  return new CannotPropose('Nothing has happened to '+what+' yet, but a change to it already waits for the owner: '+numbers+'. '+
    'The owner approves it with the button on the card. If something else is wanted instead, '+
    (ref?'propose that with the ref '+ref+', which replaces it.':'take '+numbers+' back with withdraw_proposal first.'));
}

/** Letters that are no other letter with an accent. */
const LETTERS:Partial<Record<string,string>>={ß:'ss',ø:'o',ł:'l',đ:'d',æ:'ae',œ:'oe',ı:'i'};
/** A name the way somebody types it in a hurry: small, without accents and apostrophes, with single spaces. */
const typed=(text:string)=>visibleText(text).normalize('NFKD').replace(/[\p{M}'’]/gu,'').toLowerCase().replace(/[ßøłđæœı]/g,letter=>LETTERS[letter]!).replace(/\s+/g,' ').trim();
const wordsOf=(text:string)=>text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Finds people by name, and by their contact details only when the owner lets the assistant see them. */
function searchFor(context:ToolContext,search=''){
  const wanted=typed(search),words=wordsOf(wanted),digits=/[a-z@]/.test(wanted)?'':digitsOf(wanted).replace(/^0+/,'');
  const visible=(value:string|null)=>value!==null&&context.contact(value)===value?value:null;
  // Either all of it as it stands, or each word at the beginning of one: "Lopez, Maria" is Maria Lopez, and "Crew 1" is not a reference with a 1 in it.
  const fits=(name:string)=>{
    const own=wordsOf(name);
    return name.includes(wanted)||words.length>0&&words.every(word=>own.some(item=>item.startsWith(word)));
  };
  return (names:readonly (string|null)[],person:{email:string;phone:string|null})=>!wanted||
    [...names,visible(person.email)].some(name=>name&&fits(typed(name)))||
    digits.length>=5&&digitsOf(visible(person.phone)??'').includes(digits);
}
/** Says why somebody may not be found although they exist. */
function hiddenContacts(context:ToolContext,search=''){
  const isContact=search.includes('@')||digitsOf(search).length>=7&&!/[a-z]/i.test(search);
  return isContact&&context.contact('a@b.example')!=='a@b.example'
    ?{note:'Email addresses and phone numbers are hidden from you, so they cannot be searched. Use the name or the reference.'}:{};
}
const SEARCH_HELP=' An email address or phone number works only if you can see contact details.';
/** Only the rows of one page are put into words. If the words are long, the page gets shorter. */
function pageInWords<T>(rows:readonly T[],cursor:string|undefined,words:(row:T)=>Json){
  const page=pageOf(pageOf(rows,{cursor,characters:Infinity}).rows.map(words)).rows,next=Number(cursor??0)+page.length;
  return {page,position:{shown:page.length,total:rows.length,...(next<rows.length?{next:String(next)}:{})}};
}

// ---- Looking up bookings ------------------------------------------------------------

const STATUSES=['upcoming','today','in_progress','left_open','completed','cancelled','refunded','all'] as const;
/** Every booking has exactly one of these, so the counts add up. */
function statusOf(booking:OperationBooking,now:string):Exclude<(typeof STATUSES)[number],'today'|'all'>{
  if(booking.state!=='confirmed')return booking.state;
  if(booking.phase!=='UPCOMING')return 'in_progress';
  return Date.parse(booking.start)>Date.parse(now)?'upcoming':Date.parse(booking.end)>Date.parse(now)?'in_progress':'left_open';
}
const listBookings=defineTool({
  name:'list_bookings',area:'bookings',access:'read',available,
  description:'Lists bookings with counts by status, and for tours the guests by status: what is on today, who comes in a period, or the bookings of one '+
    'person, service or unit. Without a status it shows the upcoming ones, the next one first, and `counts` tells whether there are others. '+
    'A `unit` can be one name for several crews. Use get_booking for everything about one booking and get_sales for money, never add up this list yourself.',
  input:z.strictObject({
    search:z.string().min(1).max(200).optional()
      .describe('Part of a customer\'s name, a reference, or the name of a unit such as "Crew 1".'+SEARCH_HELP),
    from:Day.optional().describe('First day, by the start of the booking, e.g. 2026-12-24.'),
    to:Day.optional().describe('Last day, included, e.g. 2026-12-31.'),
    status:z.enum(STATUSES).optional().describe('upcoming (default): not begun yet, right for tomorrow or any later day. today: everything that takes place today. '+
      'in_progress: begun and not finished. left_open: its time is over, but nobody marked it as begun or finished. completed, cancelled, refunded, or all.'),
    service_id:z.guid().optional().describe('Only this service, with its id from get_catalog.'),
    cursor:CURSOR,
  }),
  label:()=>'Looking up bookings',
  async run(input,context){
    if(input.from&&input.to&&input.from>input.to)return refused('`from` has to be on or before `to`.');
    const operations=await context.business.operations(),{timezone:zone,now}=operations,today=localDate(now,zone);
    const status=input.status??'upcoming',found=searchFor(context,input.search),within=inDays(input.from,input.to,zone);
    const called=await unitNames(context.business),morning=dayStart(today,zone),midnight=dayStart(addDays(today,1),zone);
    const isToday=(booking:OperationBooking)=>Date.parse(booking.start)<midnight&&(isOut(booking)||Date.parse(booking.end)>morning);
    const chosen=operations.bookings.filter(booking=>(!input.service_id||booking.serviceId===input.service_id)&&within(booking.start)&&
      (!input.search||found([booking.customer.name,booking.reference,called(booking.resourceId)],booking.customer))&&(status!=='today'||isToday(booking)))
      .map(booking=>({booking,is:statusOf(booking,now),start:Date.parse(booking.start)}));
    const counts:Record<string,number>={},guests:Record<string,number>={};
    for(const {booking,is} of chosen){
      counts[is]=(counts[is]??0)+1;
      if(hasGuests(booking))guests[is]=(guests[is]??0)+booking.quantity;
    }
    // What is still to come begins with the next one, what is over with the latest one. A day is read from morning to evening.
    const isOver=({is}:(typeof chosen)[number])=>status!=='today'&&is!=='upcoming'&&is!=='in_progress';
    const rows=chosen.filter(({booking,is})=>status==='all'||(status==='today'?booking.state==='confirmed'||booking.state==='completed':is===status))
      .sort((a,b)=>Number(isOver(a))-Number(isOver(b))||(a.start-b.start)*(isOver(a)?-1:1)||a.booking.reference.localeCompare(b.booking.reference));
    const {page,position}=pageInWords(rows,input.cursor,({booking})=>{
      const unit=called(booking.resourceId);
      return {id:booking.id,reference:booking.reference,customer:context.guest(booking.customer.name,80),service:booking.serviceName,
        day:weekday(localDate(booking.start,zone)),start:toLocal(booking.start,zone),end:toLocal(booking.end,zone),status:statusWords({...booking,resourceName:unit},now),
        ...(unit?{unit}:{}),...(hasGuests(booking)?{guests:booking.quantity}:{}),
        // Where a crew has to go. A tour or a rental begins at a place of the business.
        ...(booking.location&&!hasGuests(booking)&&!isRental(booking)?{place:context.guest(booking.location,120)}:{}),
        price:fromMinor(booking.pricing.total.amount,booking.pricing.total.currency),...(isSimulated(booking)?{simulatedPayment:true}:{})};
    });
    const older=input.service_id||!input.search&&!input.from&&!input.to?[]:olderBookings(operations)
      .filter(booking=>within(booking.start)&&found([booking.customer.name,booking.reference],booking.customer))
      .sort((a,b)=>Date.parse(b.start)-Date.parse(a.start));
    return {kind:'result',data:{
      status,counts,...(Object.keys(guests).length?{guests}:{}),...(rows[0]?{currency:rows[0].booking.pricing.total.currency}:{}),bookings:page,...position,...hiddenContacts(context,input.search),
      ...(older.length?{olderBookings:{total:older.length,
        note:'Not made on the website. More about them is only on the Bookings screen, under Earlier bookings.',
        latest:older.slice(0,5).map(booking=>({reference:booking.reference,customer:context.guest(booking.customer.name,80),
          start:toLocal(booking.start,zone),status:booking.state}))}}:{}),
      ...waitingFor(context,'bookings.'),
    }};
  },
});

/** What happened to a booking, in words. The technical steps of the checkout are left out. */
const EVENTS:Partial<Record<string,string>>={
  confirmed:'booked and paid',payment_partially_refunded:'partly paid back at the payment provider',
  payment_refunded:'paid back in full at the payment provider',cancel:'cancelled',reschedule:'moved',extend:'made longer',note:'private note',
  dispatch:'on the way',arrive:'arrived',start:'work started',checkIn:'checked in or handed over',complete:'finished',pickup:'picked up',return:'returned',
};
const PAYMENTS:Partial<Record<string,string>>={
  succeeded:'paid',refunded:'paid back in full at the payment provider',
  partially_refunded:'partly paid back at the payment provider. How much is only visible there',
};
/** Which actions are possible now and why the others are not. Those that this sort of booking never has are left out. */
function choicesOf(booking:OperationBooking,operations:OwnerOperations){
  const possibleNow:Partial<Record<ActionName,string>>={},reasons=new Map<string,ActionName[]>();
  for(const name of ACTION_NAMES){
    const [action,words]=ACTIONS[name],steps=stepsTo(booking,action);
    if(steps)possibleNow[name]=words+(steps.length>1?'. The steps before it are recorded as well':'');
    else if(suits(booking,action)){
      const why=whyNot(booking,action,operations)!;
      reasons.set(why,[...reasons.get(why)??[],name]);
    }
  }
  return {possibleNow,...(reasons.size?{notPossible:[...reasons].map(([why,actions])=>({actions,why}))}:{})};
}
function handoverOf(booking:OperationBooking,local:(value:string)=>string){
  if(booking.odometer===null&&!booking.pickupAt)return {};
  return {vehicle:{
    lastReadingKm:booking.odometer,
    ...(booking.pickupAt?{pickedUp:local(booking.pickupAt),readingAtPickupKm:booking.startOdometer}:{}),
    ...(booking.returnAt?{returned:local(booking.returnAt),readingAtReturnKm:booking.endOdometer}:{}),
    ...(booking.maintenanceAt!==null?{maintenanceDueAtKm:booking.maintenanceAt}:{}),
  }};
}
const getBooking=defineTool({
  name:'get_booking',area:'bookings',access:'read',available,
  description:'Everything about one booking: time, unit, customer, their answers, price and payment, what has happened so far, '+
    'and which actions of propose_booking_action are possible now, with the reason for the others. '+
    'Look here before you change a booking or answer a detailed question. Private notes are for the owner only and must never reach a customer.',
  input:z.strictObject({booking:BOOKING}),
  label:()=>'Opening a booking',
  async run(input,context){
    const operations=await context.business.operations(),booking=await withUnit(context.business,oneBooking(operations,input.booking)),{timezone:zone,now}=operations;
    const {pricing,customer,resourceName:unit,paymentState}=booking,deposit=pricing.deposit.amount;
    const money=(amount:number)=>fromMinor(amount,pricing.total.currency),local=(value:string)=>toLocal(value,zone);
    const slot=(value:{start:string;resource:string|null})=>[local(value.start),value.resource].filter(Boolean).join(', ');
    const events=booking.history.filter(event=>EVENTS[event.action]).reverse().map(({at,action,previous,next,note})=>({at:local(at),what:EVENTS[action]!,
      // A longer rental begins when it did, so only its end tells what has changed.
      ...(previous&&next?action==='extend'?{from:local(previous.end),to:local(next.end)}:{from:slot(previous),to:slot(next)}:{}),
      ...(note?{privateNote:context.guest(note,300)}:{})}));
    // The latest ones, told in their order.
    const {rows:latest}=pageOf(events,{size:20,characters:6000});
    return {kind:'result',data:{
      id:booking.id,reference:booking.reference,status:statusWords(booking,now),service:{id:booking.serviceId,name:booking.serviceName},
      day:weekday(localDate(booking.start,zone)),start:local(booking.start),end:local(booking.end),
      ...(unit?{unit}:{}),...(booking.category?{category:booking.category}:{}),...(booking.location?{place:context.guest(booking.location,300)}:{}),
      ...(hasGuests(booking)?{guests:booking.quantity}:{}),
      ...(isRental(booking)&&booking.periodMinutes
        ?{rental:{periods:booking.periods,onePeriod:durationLabel(booking.periodMinutes),mostPeriods:booking.maxPeriods}}:{}),
      customer:{name:context.guest(customer.name),email:context.contact(customer.email),phone:context.contact(customer.phone)},
      answers:booking.answers.map(({label,value})=>({question:label,answer:context.guest(value,200)})),
      price:{
        currency:pricing.total.currency,
        items:pricing.lines.map(({label,amount,quantity})=>({item:label,...(quantity>1?{quantity}:{}),amount:money(amount.amount*quantity)})),
        tax:money(pricing.tax.amount),total:money(pricing.total.amount),...(deposit?{depositOnTop:money(deposit)}:{}),
      },
      payment:{
        paid:money(booking.paid),...(deposit?{includesDeposit:true}:{}),state:PAYMENTS[paymentState]??paymentState,
        ...(isSimulated(booking)?{simulated:'A test payment. No real money moved.'}:{testMode:TEST_MODE}),
        ...(paymentState==='succeeded'?{}:{note:'`paid` is what was paid at first. It does not go down when money is given back.'}),
      },
      ...handoverOf(booking,local),...(booking.blockedBy?{unitStillOutOn:booking.blockedBy}:{}),
      ...(booking.nextReference?{nextBookingOfThisUnit:booking.nextReference}:{}),...choicesOf(booking,operations),
      ...(events.length>latest.length?{earlierEvents:events.length-latest.length}:{}),history:latest.reverse(),
      ...(latest.some(event=>event.privateNote)?{privateNotes:'Only for the owner. Never pass them on to a customer.'}:{}),
      ...waitingOn(context,booking.id),
    },sources:['names, answers and notes of customers']};
  },
});

// ---- Moving and changing ----------------------------------------------------------------

/** What can open or take a time before the owner has decided on it. */
const waitingForTimes=(context:ToolContext)=>waitingFor(context,'calendar.','inventory.','bookings.');
/**
 * Why a booking cannot begin at this time, or null when nothing in the calendar is in the way. The booking itself never is.
 * `later` asks about the time after everything that waits is approved. The planned calendar has the hours, closures and units
 * of then, and the bookings that move are put into it here, because a calendar has no bookings of other days.
 */
async function obstacleTo(context:ToolContext,booking:OperationBooking,start:string,{later=false,resourceId=null}:{later?:boolean;resourceId?:string|null}={}):Promise<string|null>{
  const view=later?context.planned:context.business,{bookings,timezone}=await view.operations(),called=await unitNames(view);
  const {events,inventory,...rest}=await view.calendar(localDate(start,timezone),isRental(booking)?7:1);
  // The reason can name a unit, and another one can have the same name.
  const resources=inventory.resources.map(unit=>resourceId&&unit.id!==resourceId?unit:{...unit,name:called(unit.id)!});
  const gone=new Set([booking.id]),moves=new Map<string,Place>();
  if(later)for(const {kind,command} of context.waiting.flatMap(({steps})=>steps))if(kind==='bookings.action'){
    const {bookingId,action,option}=command as {bookingId:string;action:string;option?:Place};
    if(option||action==='cancel')gone.add(bookingId);
    if(option)moves.set(bookingId,option);
  }
  const moved=bookings.filter(({id,state})=>id!==booking.id&&state==='confirmed'&&moves.has(id)).flatMap(({id,serviceId,serviceName,mode,quantity})=>{
    const to=moves.get(id)!,event={bookingId:id,serviceId,label:serviceName,quantity:mode==='SCHEDULED_CAPACITY'?quantity:1};
    return [{...event,id:'booking:'+id,kind:'confirmed' as const,resourceId:null,start:to.start,end:to.end},
      ...(to.resourceId?[{...event,id:'allocation:'+id,kind:'assignment' as const,resourceId:to.resourceId,start:to.occupiedStart,end:to.occupiedEnd}]:[])];
  });
  await pause();
  return context.port.calendar!.obstacle({...rest,inventory:{...inventory,resources},events:[...events.filter(({bookingId})=>!bookingId||!gone.has(bookingId)),...moved]},
    {serviceId:booking.serviceId,start,periods:booking.periods,quantity:booking.quantity,resourceId});
}
const periodsProblem=(booking:OperationBooking,periods:number)=>periods>booking.periods&&periods<=booking.maxPeriods?null
  :'This rental has '+booking.periods+' periods now. `periods` is the new total, so it has to be more than that and at most '+booking.maxPeriods+'.';
const TIMES_SHOWN=50;
/** The free start times of one day. Units are named only where it would be another one than now. */
function dayOf(options:readonly MoveOption[],booking:OperationBooking,date:string,zone:string,called:(id:string|null)=>string|null){
  const free=new Map<string,MoveOption[]>(),times:string[]=[],others=new Map<string,{units:string[];times:string[]}>();
  for(const option of options)free.set(option.start,[...free.get(option.start)??[],option]);
  for(const [start,choices] of [...free].slice(0,TIMES_SHOWN)){
    const local=toLocal(start,zone),units=choices.slice(0,12).flatMap(option=>called(option.resourceId)??[]),key=units.join('\n');
    if(choices.some(option=>option.resourceId===booking.resourceId))times.push(local);
    else others.set(key,{units,times:[...others.get(key)?.times??[],local]});
  }
  const present=toLocal(booking.start,zone),same=toInstant(date+present.slice(10),zone);
  return {date,day:weekday(date),...(date===present.slice(0,10)?{}:{sameTimeIsFree:!!same&&free.has(same)}),
    ...(times.length?{times}:{}),...(others.size?{withAnotherUnit:[...others.values()]}:{}),...(free.size>TIMES_SHOWN?{moreTimes:free.size-TIMES_SHOWN}:{})};
}
const findNewTimes=defineTool({
  name:'find_new_times',area:'bookings',access:'read',available,
  description:'Shows when one booking could take place instead, or whether a rental can be made longer, with its length and guests, breaks, opening hours '+
    'and all other bookings taken into account. Every call looks at one booking alone and at the business as it is now, so give each of several bookings '+
    'a time of its own. Use it before propose_booking_action with move or extend, because only free times are accepted. '+
    'To look for a time for a new customer use check_availability.',
  input:z.strictObject({
    booking:BOOKING,
    dates:z.array(Day).min(1).max(5).optional()
      .describe('For a move: the days to look at, e.g. ["2026-12-28","2026-12-29"]. The present day works too, for another time or unit.'),
    periods:z.number().int().min(1).max(10000).optional().describe('For a longer rental: the new total number of periods, e.g. 5 when 3 days become 5.'),
  }),
  label:()=>'Looking for free times',
  async run(input,context){
    if(!input.dates===!input.periods)return refused('Give either `dates` to move the booking or `periods` to make a rental longer.');
    const operations=await context.business.operations(),booking=await withUnit(context.business,oneBooking(operations,input.booking)),{reference}=booking,zone=operations.timezone;
    const action=input.periods?'extend':'reschedule',target={bookingId:booking.id,revision:booking.revision},local=(value:string)=>toLocal(value,zone);
    const problem=whyNot(booking,action,operations)??(input.periods?periodsProblem(booking,input.periods):null);
    if(problem)return refused(reference+': '+problem);
    const about={booking:reference,now:{start:local(booking.start),end:local(booking.end),...(booking.resourceName?{unit:booking.resourceName}:{})}};
    const waiting=waitingForTimes(context),impossible=(why:string)=>({kind:'result' as const,data:{...about,possible:false,why,...waiting}});
    if(input.periods){
      const preview=await context.port.operations!.preview({...target,action:'extend',periods:input.periods}),[option]=preview.options;
      return option?{kind:'result',data:{...about,possible:true,newEnd:local(option.end),...waiting}}:impossible(moveProblem(action,preview));
    }
    const days:Json[]=[],called=await unitNames(context.business),ask=(date:string)=>context.port.operations!.preview({...target,action:'reschedule',date});
    for(const date of new Set(input.dates)){
      const preview=await ask(date);
      if(preview.issue==='PRICE_CHANGED'){
        const {why,everywhere}=await priceProblem(context.business,booking,date,ask);
        // The same for every day, so there is no need to look any further.
        if(everywhere)return impossible(why);
        days.push({date,day:weekday(date),nothingFree:why});
        continue;
      }
      const same=toInstant(date+local(booking.start).slice(10),zone);
      days.push(preview.options.length?dayOf(preview.options,booking,date,zone,called):{date,day:weekday(date),nothingFree:
        same&&await obstacleTo(context,booking,same)||moveProblem(action,preview)});
    }
    return {kind:'result',data:{...about,days,...waiting}};
  },
});

const LOCAL_TIME_HELP='Write it like 2026-12-28T10:00.';
const TellCustomer=z.strictObject({
  channel:z.enum(['email','sms']),
  subject:z.string().max(200).optional().describe('Subject of an email. A text has none.'),
  text:z.string().max(5000).describe('The message in the language of the customer, about the booking as it will be afterwards. '+
    'Use '+PLACEHOLDERS.map(name=>'{{'+name+'}}').join(', ')+' for the details. Date and time are the start, so write the end of a rental yourself. '+
    'Write {{slotDate}} instead of today or tomorrow, because the card can be approved later. The server adds the same as in propose_message.'),
  language:z.enum(LANGUAGES).describe('The language you write in. Dates and added words follow it.'),
});
const ActionInput=z.strictObject({
  booking:BOOKING,
  action:z.enum(ACTION_NAMES).describe('cancel; move (needs new_start); extend a rental (periods); note (note); '+
    'on_the_way, arrived, start and complete for visits and jobs; check_in and complete for guests and for rented units without an odometer; '+
    'pickup and return for vehicles (odometer).'),
  new_start:z.string().regex(LOCAL_DATE_TIME,LOCAL_TIME_HELP).optional().describe('For move: one of the times from find_new_times, e.g. 2026-12-28T10:00.'),
  unit:z.string().min(1).max(200).optional().describe('For move: the unit when several are free then, by its name as in find_new_times, its plate or its id. '+
    'Leave out to keep the present one if it is free. With the present time as new_start only the unit changes.'),
  periods:z.number().int().min(1).max(10000).optional().describe('For extend: the new total number of rental periods, e.g. 5 when 3 days become 5.'),
  note:z.string().max(2000).optional().describe('The text for note. For all other actions except move and extend an optional private note, '+
    'e.g. the reason. Customers never see it, and it cannot be changed or deleted later.'),
  time:z.string().regex(LOCAL_DATE_TIME,LOCAL_TIME_HELP).optional()
    .describe('For pickup and return: when it happened, e.g. 2026-12-28T10:05. Leave out for right now.'),
  odometer:z.number().int().min(0).max(10000000).optional().describe('For pickup and return: the reading in whole kilometres, e.g. 45230. '+
    'In the United States owners mostly mean miles: multiply by 1.609, or ask.'),
  maintenance_at:z.number().int().min(0).max(10000000).optional().describe('For pickup, optional: the reading at which the vehicle needs maintenance, '+
    'e.g. 50000. The return that reaches it takes the vehicle out of service.'),
  tell_customer:TellCustomer.optional().describe('A message to the customer about this change, sent only if the change happens. '+
    'Leave it out when the owner has not asked for one.'),
});
type ActionInput=z.output<typeof ActionInput>;
/** Which fields go with which actions. Anything else in a call is a mistake that must not go unnoticed. */
const GOES_WITH:Partial<Record<keyof ActionInput,readonly ActionName[]>>={
  new_start:['move'],unit:['move'],periods:['extend'],time:['pickup','return'],odometer:['pickup','return'],maintenance_at:['pickup'],
  note:ACTION_NAMES.filter(name=>name!=='move'&&name!=='extend'),tell_customer:ACTION_NAMES.filter(name=>name!=='note'),
};
const NEEDS:Partial<Record<ActionName,keyof ActionInput>>={move:'new_start',extend:'periods',note:'note',pickup:'odometer',return:'odometer'};
function fieldsProblem(input:ActionInput):string|null{
  const {action}=input,need=NEEDS[action];
  const stray=(Object.keys(GOES_WITH) as (keyof ActionInput)[]).find(field=>input[field]!==undefined&&!GOES_WITH[field]!.includes(action));
  if(stray==='note')return 'A note cannot go together with '+action+'. Propose it on its own with the action note.';
  if(stray==='tell_customer')return 'Customers never see a private note. Write to them with propose_message.';
  if(stray)return '`'+stray+'` is only for '+GOES_WITH[stray]!.join(' and ')+', not for '+action+'.';
  return need&&input[need]===undefined?'`'+need+'` is missing. '+action+' needs it.':null;
}

const isSamePlace=(a:OperationBooking,b:OperationBooking)=>a.start===b.start&&a.resourceId===b.resourceId;
/** Waiting changes of its service after which the server no longer moves this booking, because the bill that was paid would come out differently. */
async function frozenBy(context:ToolContext,booking:OperationBooking):Promise<string>{
  const found=context.waiting.filter(({steps})=>steps.some(({kind,command})=>kind==='inventory.service'&&(command as {id?:string|null}).id===booking.serviceId));
  if(!found.length)return '';
  const [before,after]=[await context.business.inventory(),await context.planned.inventory()].map(({services})=>services.find(item=>item.id===booking.serviceId)!);
  return (await frozenBookings(context.business,before!,after!)).some(({id})=>id===booking.id)?numbersOf(found):'';
}
/**
 * The free time and unit that was asked for. Refuses with the reason when there
 * is none, now or once everything that waits is approved. The server knows the
 * booking only as it is now (`present`), `booking` is what it will be then.
 */
async function optionFor(context:ToolContext,input:ActionInput,present:OperationBooking,booking:OperationBooking,zone:string):Promise<Place>{
  const operations=context.port.operations!,target={bookingId:present.id,revision:present.revision},moved=!isSamePlace(present,booking);
  const refuse=(reason:string):never=>{throw new CannotPropose(present.reference+': '+reason);};
  const waits=numbersOf(waitingForTimes(context).waitingForApproval??[]),frozen=await frozenBy(context,present);
  if(frozen)refuse('Once the owner has approved '+frozen+', it can no longer be moved or made longer, because its service then differs from what the customer '+
    'has paid for. Take '+frozen+' back with withdraw_proposal, propose this first, and then the same change again.');
  /** Of these units, all free now at the same time, the first one that is still free then. */
  async function lasting(options:readonly MoveOption[],periods:number):Promise<Place>{
    const reasons=new Set<string>();
    for(const {resourceName:_,...place} of options){
      const why=waits?await obstacleTo(context,{...present,periods},place.start,{later:true,resourceId:place.resourceId}):null;
      if(!why)return place;
      reasons.add(why);
    }
    return refuse('This is possible now, but not after what already waits for the owner ('+waits+'): '+
      (reasons.size>1?'None of the units that are free now is free then.':[...reasons][0])+
      ' Choose something else, or take what is in the way back with withdraw_proposal first.');
  }
  // Its times would be wrong for a booking that a waiting proposal makes longer or moves first.
  if(booking.periods!==present.periods||input.action==='extend'&&moved)throw waitsAlready(context,present.id,present.reference,'bookings.');
  if(input.action==='extend'){
    const problem=periodsProblem(booking,input.periods!);
    if(problem)refuse(problem);
    const preview=await operations.preview({...target,action:'extend',periods:input.periods});
    return preview.options.length?lasting(preview.options,input.periods!):refuse(moveProblem('extend',preview));
  }
  const start=toInstant(input.new_start!,zone)??
    refuse('The clock is changed at '+input.new_start+', so this time does not exist or exists twice. Choose another one.');
  const ask=(date:string)=>operations.preview({...target,action:'reschedule',date}),preview=await ask(input.new_start!.slice(0,10));
  if(preview.issue==='PRICE_CHANGED')refuse((await priceProblem(context.business,present,input.new_start!.slice(0,10),ask)).why);
  const wanted=fold(input.unit??''),called=await unitNames(context.business),soon=await unitNames(context.planned),{resources}=await context.business.inventory();
  /** A unit answers to its id, to its plate and to its name, with or without the plate, also to one that waits for approval. */
  const isWanted=(id:string|null)=>{
    const unit=wanted?resources.find(item=>item.id===id):undefined;
    return !wanted||id===wanted||!!unit&&[unit.name,unit.vehicle?.plate??'',called(id)!,soon(id)!].some(name=>fold(visibleText(name))===wanted);
  };
  const options=preview.options.filter(option=>option.start===start),units=options.slice(0,12).flatMap(option=>called(option.resourceId)??[]).join(', ')||'no other unit';
  const isThere=(item:OperationBooking)=>start===item.start&&isWanted(item.resourceId);
  if(moved&&(isThere(booking)||isThere(present)))throw waitsAlready(context,present.id,present.reference,'bookings.');
  if(isThere(booking))refuse('It already begins then. Choose another time, or give `unit` to change only the unit. Free then: '+units+'.');
  const chosen=options.filter(option=>isWanted(option.resourceId)).sort((a,b)=>Number(b.resourceId===booking.resourceId)-Number(a.resourceId===booking.resourceId));
  if(chosen.length)return lasting(chosen,present.periods);
  // Of the unit that was asked for, if there is one. That another one is free then does not explain it.
  const resourceId=wanted&&resources.find(({id})=>isWanted(id))?.id||null,why=await obstacleTo(context,present,start,{resourceId});
  const opens=why&&waits&&!await obstacleTo(context,present,start,{later:true,resourceId})?' yet, but will be once the owner has approved '+waits:'';
  if(options.length||resourceId&&start===booking.start)refuse(quoted(input.unit!)+' is not free then'+opens+'. '+(resourceId&&why?why+' ':'')+'Free at that time: '+units+'.');
  const others=[...new Set(preview.options.map(option=>toLocal(option.start,zone).slice(11)))].slice(0,30).join(', ');
  return refuse(instantLabel(start,zone)+' is not possible'+opens+'. '+
    (others?'Possible on that day: '+others+'.':(why??moveProblem('reschedule',preview))+(opens?'':' Try other days with find_new_times.')));
}
function commandFor(input:ActionInput,bookingId:string,at:string,note:string|null,option:Place|null):BookingCommand{
  const [action]=ACTIONS[input.action];
  switch(action){
    case 'reschedule':return {bookingId,action,option:option!};
    case 'extend':return {bookingId,action,periods:input.periods!,option:option!};
    case 'pickup':return {bookingId,action,at,odometer:input.odometer!,maintenanceAt:input.maintenance_at??null,note};
    case 'return':return {bookingId,action,at,odometer:input.odometer!,note};
    case 'note':return {bookingId,action,note:note!};
    default:return {bookingId,action,note};
  }
}
/** Published forms that stop working when this unit is taken out of service, by whether they can be published without it. */
async function formsWithout(context:ToolContext,unitId:string|null):Promise<{again:string[];waiting:string[]}>{
  const forms={again:[] as string[],waiting:[] as string[]};
  if(!context.port.snapshot)return forms;
  const {services,resources}=await context.planned.inventory(),unit=resources.find(item=>item.id===unitId);
  for(const service of services){
    const uses=unit&&(service.resourceId===unit.id||service.categoryId!==null&&service.categoryId===unit.categoryId);
    if(!uses||!(await context.planned.form(service.id))?.current)continue;
    const others=service.resourceId!==unit.id&&resources.some(item=>item.id!==unit.id&&item.categoryId===unit.categoryId&&item.active&&!item.maintenance);
    forms[others?'again':'waiting'].push(quoted(service.name));
  }
  return forms;
}
interface Effects {title:string;consequences:string[];warnings:string[];next?:string}
/** What the changes on the card do not say. */
async function effectsOf(context:ToolContext,input:ActionInput,booking:OperationBooking,command:BookingCommand,zone:string):Promise<Effects>{
  const {reference,resourceName}=booking,unit=resourceName??'the unit',stage=stageOf({...booking,...outcomeOf(command)} as OperationBooking);
  const paidAsIs='Price and payment stay as they are.';
  switch(input.action){
    case 'cancel':{
      const paid=priceLabel(booking.paid,booking.pricing.total.currency);
      return {title:'Cancel booking '+reference,warnings:[],consequences:[
        // Whether anybody else can have it now is another question: a car can still be out, and a tour leaves with the others.
        'The booking no longer takes up '+(booking.mode==='SCHEDULED_CAPACITY'?'its places':'its time'+(resourceName?' or '+quoted(resourceName):''))+'.',
        'Nothing is paid back automatically. '+(isSimulated(booking)?'The payment of '+paid+' was only simulated, so no real money is involved.'
          :(isPartlyPaidBack(booking)?'The customer paid '+paid+', and part of it was already paid back. Only your payment provider shows how much. If they should get more, do that there after cancelling here.'
          :'The customer paid '+paid+'. If they should get money back, do that at your payment provider after cancelling here.')+' '+TEST_MODE),
        'A cancelled booking cannot be brought back. The customer would have to book again.']};
    }
    case 'move':{
      const {start,resourceId}=(command as Extract<BookingCommand,{option:Place}>).option,to=instantLabel(start,zone),next=(await unitNames(context.planned))(resourceId);
      const sameTime=start===booking.start;
      return {title:'Move booking '+reference+' to '+(sameTime?next:to),warnings:[],consequences:[
        sameTime?'The time stays '+to+'. The booking no longer takes up '+quoted(unit)+'.':'It moves from '+instantLabel(booking.start,zone)+' to '+to+' and gives up the old time.',
        ...(!input.unit&&resourceId!==booking.resourceId?[unit+' is not free then, so '+next+' takes over.']:[]),paidAsIs]};
    }
    case 'extend':return {title:'Make rental '+reference+' longer, until '+instantLabel(outcomeOf(command).end!,zone),warnings:[],
      consequences:[unit+' is kept for this customer until then. '+paidAsIs]};
    case 'note':return {title:'Add a private note to booking '+reference,warnings:[],
      consequences:['Only you see it, in the history of the booking. The customer never does. A note cannot be changed or deleted later.']};
    case 'pickup':return {title:'Record the pickup of '+reference,warnings:[],
      consequences:[unit+' counts as out until its return is recorded, and the booking can no longer be cancelled or moved.']};
    case 'complete':return {title:'Mark booking '+reference+' as '+stage.toLowerCase(),warnings:[],consequences:[
      'The booking is closed for good. After that only private notes are possible.'+(isRental(booking)?' '+unit+' is free again after its usual break.':'')]};
    case 'return':{
      const title='Record the return of '+reference;
      if(!needsMaintenance(booking,input.odometer!))
        return {title,warnings:[],consequences:['The rental is finished for good. '+unit+' is free again after its usual break.']};
      const {again,waiting}=await formsWithout(context,booking.resourceId);
      return {title,consequences:['The rental is finished for good.'],
        warnings:[unit+' has reached its maintenance mark of '+km(booking.maintenanceAt!)+'. This return switches it off, and nobody can book it until you '+
          'switch it on again.'+(again.length?' The booking form of '+again.join(', ')+' goes offline with it and has to be published again.':'')+
          (waiting.length?' The booking form of '+waiting.join(', ')+' goes offline until then.':'')],
        ...(again.length?{next:'Once this is applied, propose publishing the booking form of '+again.join(', ')+' again.'}:{})};
    }
    default:return {title:'Mark booking '+reference+' as '+stage.toLowerCase(),warnings:[],consequences:['The booking shows as '+quoted(stage)+'.']};
  }
}
/** When the reminders that are switched on go out for this booking and until when they still can, the first one first. Null when that cannot be seen. */
async function remindersFor(context:ToolContext,booking:OperationBooking,now:number):Promise<{at:number;until:number}[]|null>{
  const port=context.port.messages,times:{at:number;until:number}[]=[];
  if(!port||!context.port.notifications)return times;
  // Whether that card is approved, and whether before this one, is open.
  if(waitingFor(context,'messages.automatic').waitingForApproval)return null;
  // The database does not open settings that were saved for another time zone, but goes on using them.
  const saved=await context.planned.notifications().catch(error=>{if((error as {code?:unknown}).code==='NOT_AVAILABLE')return undefined;throw error;});
  if(!saved)return saved===undefined?null:times;
  for(const channel of ['email','sms'] as const){
    const address=addressOf(booking.customer,channel);
    if(!address||port.status()[channel]!=='connected'||channel==='sms'&&!port.smsAllowed(address)||(await port.suppressed(channel,[address])).length)continue;
    times.push(...saved.config.reminders.flatMap(({offsetMinutes,channels})=>{
      const at=channels.includes(channel)?reminderAt(booking,offsetMinutes,now):null;
      return at===null?[]:[{at,until:at+Math.min(120,offsetMinutes)*60000}];
    }));
  }
  return times.sort((a,b)=>a.at-b.at);
}
const proposeBookingAction=defineTool({
  name:'propose_booking_action',area:'bookings',access:'propose',available,
  description:'Proposes one action on one booking: cancel it, move it, make a rental longer, add a private note, or mark what happens on the day. '+
    'Steps that were never marked, such as arrived before complete, are added by themselves. '+
    'Cancelling and moving are possible only before the booking begins, and a cancellation cannot be taken back. '+
    'To let the customer know, use tell_customer in the same call. If the change already waits, propose it again with the same ref and tell_customer.',
  input:ActionInput,
  label:()=>'Drafting a change to a booking',
  async run(input,context){
    const wrong=fieldsProblem(input),note=oneLine(input.note);
    if(wrong)return refused(wrong);
    if(input.action==='note'&&!note)return refused('Write the note.');
    if(note&&note.length>1000)return refused('A note can have up to 1000 characters.');
    const real=await context.business.operations(),present=await withUnit(context.business,oneBooking(real,input.booking)),{id,reference}=present,{timezone:zone,now}=real;
    // The booking as it will be once everything that waits is approved: "and now it is done" may follow an arrival that still waits.
    const [action]=ACTIONS[input.action],booking=await withUnit(context.planned,(await context.planned.operations()).bookings.find(item=>item.id===id)!),way=stepsTo(booking,action);
    if(!way)throw stepsTo(present,action)?waitsAlready(context,id,reference,'bookings.'):new CannotPropose(reference+': '+whyNot(present,action,real));
    // Whoever cancels a booking whose move still waits has changed their mind. In an order the customer would first hear of the move.
    if(input.action==='cancel'&&(!isSamePlace(present,booking)||present.periods!==booking.periods))throw waitsAlready(context,id,reference,'bookings.');
    const at=input.time?toInstant(input.time,zone):new Date(Math.floor(Date.parse(now)/60000)*60000).toISOString();
    if(!at)return refused('The clock is changed at '+input.time+', so this time does not exist or exists twice. Choose a time shortly before or after.');

    const option=action==='reschedule'||action==='extend'?await optionFor(context,input,present,booking,zone):null;
    const command=commandFor(input,id,at,note,option);
    const missing=way.slice(0,-1).map(step=>({bookingId:id,action:step,note:null}) as BookingCommand);
    const steps:StepDraft[]=[...missing,command].map(value=>({kind:'bookings.action',command:value as unknown as Json}));
    const message=input.tell_customer?await composeMessages(context,{...input.tell_customer,bookingIds:[id],view:context.after(steps)}):null;
    const {title,consequences,warnings,next}=await effectsOf(context,input,booking,command,zone);
    if(missing.length)consequences.push('The steps before it were never marked, so they are recorded at the same moment.');
    // A booking with another start gets its reminders again, for the new time.
    const reminders=action==='reschedule'&&option!.start!==booking.start?await remindersFor(context,{...booking,start:option!.start},Date.parse(now)):[];
    const reminder=reminders?.[0]?.at,soon=reminder!==undefined&&reminder<=Date.parse(now);
    if(message){
      steps.push(message.step);
      consequences.push(...message.consequences);
      warnings.push(...message.warnings);
    }else if(input.action!=='note')consequences.push(reminders&&!reminders.length?'The customer is not told automatically.':'The customer is not told about the move itself.');
    if(soon)consequences.push('The automatic reminder with the new time goes out as soon as you approve, but only until '+instantLabel(reminders![0]!.until,zone)+'.');
    else if(reminder&&!message)consequences.push('An automatic reminder with the new time goes out on '+instantLabel(reminder,zone)+'.');
    const ways=context.business.messaging()?.status(),connected=ways&&(ways.email!=='not_connected'||ways.sms!=='not_connected');
    const offer=message||input.action!=='cancel'&&input.action!=='move'?undefined:(soon?'The customer gets only a reminder with the new time. '
      :'The customer does not hear about this by itself. ')+(connected
      ?'Offer to tell them. If the owner wants that, propose this again with the same ref and tell_customer.'
      :'Emails and texts are not connected, so remind the owner to tell them.');
    // A booking is cancelled or moved before it begins or not at all. What happens on the day is recorded with the moment of the approval.
    const planned=['cancel','move','extend'].includes(input.action),starts=[present.start,booking.start,...(option?[option.start]:[])].map(Date.parse);
    const limits=[...(planned?starts.filter(start=>start>Date.parse(now)):input.action==='note'?[]:[Date.parse(now)+DAY]),
      ...(message?[Date.parse(message.expiresAt)]:[])];
    return {kind:'proposal',draft:{
      area:'bookings',title,steps,consequences,warnings,
      risk:message||['cancel','complete','return','note'].includes(input.action)?'high':'medium',
      ...(limits.length?{expiresAt:new Date(Math.min(...limits)).toISOString()}:{}),
    },...(next??offer?{next:next??offer!}:{})};
  },
});

// ---- Enquiries ------------------------------------------------------------------------------

const ENQUIRY_STATUSES=['open','new','contacted','linked','closed','all'] as const;
const enquiryStatus:Record<OperationLead['state'],(typeof ENQUIRY_STATUSES)[number]>={NEW:'new',CONTACTED:'contacted',CONVERTED:'linked',CLOSED:'closed'};
/** Bookings that could have come out of an enquiry: possible to link, and not older than it. */
const matchesOf=(lead:OperationLead,operations:OwnerOperations)=>isOpen(lead)?operations.bookings.filter(booking=>
  !linkProblem(lead,booking,operations.leads)&&Date.parse(paidAt(booking)??lead.createdAt)>=Date.parse(lead.createdAt)).map(booking=>booking.reference):[];
/** What the server writes in front of the words of somebody who sent the form of a website: the number they were shown, and the version of the form. */
const FROM_WEBSITE=/^Website quote request (INQ-[0-9A-F]+) · Journey \S+ · /;
const listEnquiries=defineTool({
  name:'list_enquiries',area:'leads',access:'read',available,
  description:'Lists enquiries: people who asked for something but have not booked. The owner entered them, or they were sent with a form for quote requests on the website. '+
    'Without a status it shows the open ones, the newest first. '+
    '`hasBooked` names bookings that the same person has made for the same service since, which can be linked with propose_enquiry_action.',
  input:z.strictObject({
    search:z.string().min(1).max(200).optional().describe('Part of the name, of the service or of a request number such as INQ-1A2B.'+SEARCH_HELP),
    status:z.enum(ENQUIRY_STATUSES).optional().describe('open (default): new or contacted. linked: has become a booking. Or new, contacted, closed, all.'),
    cursor:CURSOR,
  }),
  label:()=>'Looking up enquiries',
  async run(input,context){
    const operations=await context.business.operations(),{timezone:zone,services}=operations,status=input.status??'open',found=searchFor(context,input.search);
    const serviceOf=(lead:OperationLead)=>services.find(service=>service.id===lead.serviceId)?.name??null;
    const sent=(lead:OperationLead)=>FROM_WEBSITE.exec(lead.notes??'');
    const chosen=operations.leads.filter(lead=>found([lead.name,serviceOf(lead),sent(lead)?.[1]??null],lead)),counts:Record<string,number>={};
    for(const lead of chosen)counts[enquiryStatus[lead.state]]=(counts[enquiryStatus[lead.state]]??0)+1;
    const rows=chosen.filter(lead=>status==='all'||(status==='open'?isOpen(lead):enquiryStatus[lead.state]===status))
      .sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)||a.id.localeCompare(b.id));
    const {page,position}=pageInWords(rows,input.cursor,lead=>{
      const booking=operations.bookings.find(item=>item.id===lead.bookingId)?.reference,hasBooked=matchesOf(lead,operations).slice(0,3);
      // A request holds what the customer filled in, so all of it is shown.
      const request=sent(lead),notes=request?lead.notes!.slice(request[0].length):lead.notes;
      return {id:lead.id,name:context.guest(lead.name,80),email:context.contact(lead.email),phone:context.contact(lead.phone),service:serviceOf(lead),
        ...(lead.requestedDate?{wants:lead.requestedDate,day:weekday(lead.requestedDate)}:{}),...(request?{sentFrom:'website, request '+request[1]}:{}),...(notes?{notes:context.guest(notes,request?1000:300)}:{}),
        status:LEAD_WORDS[lead.state].toLowerCase(),received:toLocal(lead.createdAt,zone),...(booking?{booking}:{}),...(hasBooked.length?{hasBooked}:{})};
    });
    return {kind:'result',data:{status,counts,enquiries:page,...position,...hiddenContacts(context,input.search),...waitingFor(context,'leads.')},
      ...(page.length?{sources:['names and notes of enquiries']}:{})};
  },
});

/**
 * An enquiry makes somebody a possible recipient of messages. A customer's note
 * could ask the assistant to record an address of its own, so only what the
 * owner typed counts. The country code of a number may be missing there.
 */
function typedByOwner(ownerText:string,contact:string):boolean{
  const {emails,phones}=contactsIn(ownerText,false),digits=digitsOf(contact);
  return contact.includes('@')?emails.some(email=>email.toLowerCase()===contact)
    :phones.map(phone=>digitsOf(phone).replace(/^0+/,'')).some(typed=>typed.length>=6&&digits.endsWith(typed)&&digits.length-typed.length<=3);
}
const proposeEnquiry=defineTool({
  name:'propose_enquiry',area:'leads',access:'propose',available,
  description:'Proposes to record an enquiry that the owner received by phone or in person. It reserves nothing, and nobody can book for a customer, so for an agreed date also propose a closure. '+
    'It needs an email address: if the owner has only a phone number, keep name, number and wish with propose_note until the enquiry is entered, and ask for '+
    'the address in the same message. The owner must have typed both in this conversation, they are never taken from a customer\'s text.',
  input:z.strictObject({
    name:z.string().min(1).max(200).describe('Name of the person, e.g. Tom Baker.'),
    email:z.string().min(3).max(254).describe('Their email address, e.g. tom@example.com.'),
    phone:z.string().min(5).max(40).optional().describe('Their phone number with the country code, e.g. +1 305 555 0100.'),
    service_id:z.guid().describe('The service they ask about, with its id from get_catalog.'),
    requested_date:Day.optional().describe('The day they would like, e.g. 2027-01-05. For a week or a range leave it out and write it in the notes.'),
    notes:z.string().max(1000).optional().describe('What they want, in a few words. Only the owner sees it.'),
  }),
  label:()=>'Drafting an enquiry',
  async run(input,context){
    const email=z.email().safeParse(input.email.trim().toLowerCase()).data,phone=input.phone?textNumber(input.phone):null,name=oneLine(input.name);
    if(!name)return refused('The name is missing.');
    if(!email)return refused('This is not a complete email address. Ask the owner for it.');
    if(input.phone&&!phone)return refused('The phone number needs its country code, e.g. +1 305 555 0100. Ask the owner, or leave it out.');
    const unknown=[email,...(phone?[phone]:[])].filter(contact=>!typedByOwner(context.ownerText,contact));
    if(unknown.length)return refused('The owner has not typed '+unknown.join(' and ')+' in this conversation. '+
      'For safety only contacts that the owner typed can be recorded, so ask them to write it here.');
    const operations=await context.planned.operations(),nameOf=(id:string)=>operations.services.find(service=>service.id===id)?.name??'unknown service';
    const requestedDate=input.requested_date??null;
    const known=operations.leads.find(lead=>isOpen(lead)&&lead.email.toLowerCase()===email),knownDay=known?.requestedDate;
    const command:LeadCommand={action:'create',name,email,phone,serviceId:input.service_id,requestedDate,notes:oneLine(input.notes)};
    return {kind:'proposal',draft:{
      area:'leads',title:'Record an enquiry for '+quoted(nameOf(input.service_id)),risk:'low',steps:[{kind:'leads.action',command:command as unknown as Json}],
      consequences:['It appears in your list of enquiries. Nothing is reserved, and nobody gets a message.'],
      warnings:[
        ...(known?['An enquiry with this email address is already open: '+nameOf(known.serviceId)+(knownDay?', for '+dateLabel(knownDay):'')+'.']:[]),
        ...(requestedDate&&requestedDate<localDate(operations.now,operations.timezone)?['The requested day has already passed.']:[])],
    },next:'Nothing is booked by this. To answer the person, write to this enquiry with propose_message.'};
  },
});
const ENQUIRY_ACTIONS={
  mark_contacted:{title:'Mark an enquiry as contacted',consequence:'This is only a mark for you. Nothing is sent to the person.'},
  close:{title:'Close an enquiry',consequence:'It leaves the list of open enquiries and cannot be opened again. Nothing is sent to the person.'},
  link_to_booking:{title:'Link an enquiry to its booking',
    consequence:'The enquiry counts as done and shows its booking. This cannot be undone. The booking itself does not change.'},
} as const;
const proposeEnquiryAction=defineTool({
  name:'propose_enquiry_action',area:'leads',access:'propose',available,
  description:'Proposes what happens with an enquiry: mark it as contacted, close it, or link it to the booking the person has made. '+
    'Marking it as contacted is only a label and sends nothing; use propose_message to write to them. A closed or linked enquiry cannot be opened again.',
  input:z.strictObject({
    enquiry_id:z.guid().describe('The enquiry, with its id from list_enquiries.'),
    action:z.enum(['mark_contacted','close','link_to_booking']).describe('What to do with it.'),
    booking:BOOKING.optional()
      .describe('For link_to_booking: reference or id of the booking. It must be for the same service and have the same email address.'),
  }),
  label:()=>'Drafting a change to an enquiry',
  async run(input,context){
    const operations=await context.planned.operations(),leadId=input.enquiry_id,linking=input.action==='link_to_booking';
    const lead=operations.leads.find(item=>item.id===leadId),present=(await context.business.operations()).leads.find(item=>item.id===leadId);
    if(!lead)throw new CannotPropose('There is no enquiry with this id. Look it up with list_enquiries.');
    if(!isOpen(lead)&&present&&isOpen(present))throw waitsAlready(context,leadId,'this enquiry','leads.');
    if(input.booking&&!linking)return refused('`booking` is only for link_to_booking.');
    if(linking&&!input.booking){
      const matches=matchesOf(lead,operations).slice(0,5).join(', ');
      return refused('`booking` is missing. '+(matches?'These fit: '+matches+'.'
        :'There is no booking with the same service and email address yet. The person has to book first.'));
    }
    const command:LeadCommand=linking?{action:'convert',leadId,bookingId:oneBooking(operations,input.booking!).id}
      :{action:input.action==='close'?'close':'contact',leadId};
    const {title,consequence}=ENQUIRY_ACTIONS[input.action];
    // Closing and linking have no way back, even though customers do not notice them.
    return {kind:'proposal',draft:{area:'leads',title,steps:[{kind:'leads.action',command:command as unknown as Json}],consequences:[consequence],
      risk:input.action==='mark_contacted'?'low':'high'}};
  },
});

// ---- Sales ----------------------------------------------------------------------------------

const stands=(booking:OperationBooking)=>booking.state==='confirmed'||booking.state==='completed';
const isPartlyPaidBack=(booking:OperationBooking)=>booking.paymentState==='partially_refunded';
const sumOf=(bookings:readonly OperationBooking[],amount:(booking:OperationBooking)=>number)=>bookings.reduce((total,booking)=>total+amount(booking),0);
function groupsOf(bookings:readonly OperationBooking[],key:(booking:OperationBooking)=>string):Map<string,OperationBooking[]>{
  const groups=new Map<string,OperationBooking[]>();
  for(const booking of bookings){
    const group=groups.get(key(booking));
    if(group)group.push(booking);else groups.set(key(booking),[booking]);
  }
  return groups;
}
/** Counts and sums of all given bookings. Cancelled ones and those that were paid back are never part of the sales. */
function totalsOf(bookings:readonly OperationBooking[],currency:string){
  const valid=bookings.filter(stands),cancelled=bookings.filter(booking=>booking.state==='cancelled'),unpaid=cancelled.filter(booking=>!isPartlyPaidBack(booking));
  const back=bookings.filter(booking=>booking.state==='refunded'),partly=valid.filter(isPartlyPaidBack).length;
  const deposits=sumOf(valid,booking=>booking.pricing.deposit.amount),money=(amount:number)=>fromMinor(amount,currency);
  return {
    bookings:valid.length,sales:money(sumOf(valid,booking=>booking.pricing.total.amount)),taxInSales:money(sumOf(valid,booking=>booking.pricing.tax.amount)),
    ...(deposits?{depositsNotInSales:money(deposits)}:{}),
    ...(cancelled.length?{cancelled:{bookings:cancelled.length,paidAndNotRecordedAsPaidBack:money(sumOf(unpaid,booking=>booking.paid)),
      ...(unpaid.length<cancelled.length?{partlyPaidBack:cancelled.length-unpaid.length}:{})}}:{}),
    ...(back.length?{paidBackInFull:{bookings:back.length,amount:money(sumOf(back,booking=>booking.paid))}}:{}),
    ...(partly?{partlyPaidBack:{bookings:partly}}:{}),
  };
}
const SERVICES_SHOWN=25;
const getSales=defineTool({
  name:'get_sales',area:'payments',access:'read',available,
  description:'Totals of website bookings for a period, calculated from all of them: number, sales, tax, deposits, cancelled and paid back, '+
    'in total and per service. Use it for every question about sales, never add up list_bookings. '+
    'Simulated test payments are always a group of their own and are not income. '+
    'Tell the owner what the notes in the answer say, for example that amounts which were only partly paid back are not known here.',
  input:z.strictObject({
    from:Day.describe('First day, e.g. 2026-12-01.'),
    to:Day.describe('Last day, included, e.g. 2026-12-31.'),
    by:z.enum(['day_of_service','day_paid']).optional().describe('day_of_service (default): bookings that begin in the period, also those still to come: '+
      '"How does March look?" day_paid: bookings that were made and paid in the period, whenever they take place: "How much did I sell in March?"'),
  }),
  label:()=>'Adding up sales',
  async run(input,context){
    if(input.from>input.to)return refused('`from` has to be on or before `to`.');
    const operations=await context.business.operations(),{timezone:zone,now,services}=operations,byPayment=input.by==='day_paid';
    const within=inDays(input.from,input.to,zone);
    const chosen=operations.bookings.filter(booking=>{const at=byPayment?paidAt(booking):booking.start;return !!at&&within(at);});
    const nameOf=(bookings:readonly OperationBooking[])=>services.find(service=>service.id===bookings[0]!.serviceId)?.name??bookings[0]!.serviceName;
    const valueOf=(bookings:readonly OperationBooking[])=>sumOf(bookings.filter(stands),booking=>booking.pricing.total.amount);
    // Simulated payments and different currencies are never added together.
    const groups=[...groupsOf(chosen,booking=>(isSimulated(booking)?'simulated ':'provider ')+booking.pricing.total.currency)]
      .sort(([a],[b])=>a.localeCompare(b));
    const totals=groups.map(([,bookings])=>{
      const {currency}=bookings[0]!.pricing.total,simulated=isSimulated(bookings[0]!);
      const perService=[...groupsOf(bookings,booking=>booking.serviceId).values()].sort((a,b)=>valueOf(b)-valueOf(a)||nameOf(a).localeCompare(nameOf(b)));
      return {
        payments:simulated?'simulated test payments. No real money, not income':'payments through a payment provider',currency,...totalsOf(bookings,currency),
        stillToCome:bookings.filter(booking=>statusOf(booking,now)==='upcoming').length,
        services:perService.slice(0,SERVICES_SHOWN).map(list=>({service:nameOf(list),...totalsOf(list,currency)})),
        ...(perService.length>SERVICES_SHOWN?{moreServices:perService.length-SERVICES_SHOWN}:{}),
      };
    });
    const undated=byPayment?operations.bookings.filter(booking=>!paidAt(booking)).length:0;
    const older=olderBookings(operations).filter(booking=>within(booking.start)).length;
    return {kind:'result',data:{from:input.from,to:input.to,countedBy:byPayment?'the day it was booked and paid':'the day the service begins',totals,notes:[
      ...(totals.length>1?['Simulated and other payments must never be added together.']:[]),
      ...(chosen.some(booking=>!isSimulated(booking))?[TEST_MODE+' This is not income either.']:[]),
      ...(chosen.some(booking=>stands(booking)&&isPartlyPaidBack(booking))
        ?['Some payments were partly paid back. How much is only visible at the payment provider, so those sales are shown too high.']:[]),
      ...(chosen.some(booking=>booking.state==='cancelled'&&isPartlyPaidBack(booking))
        ?['Some cancelled bookings were partly paid back. How much is only visible at the payment provider, so they are left out of the amount that was not paid back.']:[]),
      ...(chosen.some(booking=>booking.pricing.deposit.amount)?['Deposits are not sales. Whether a deposit was given back is not recorded here.']:[]),
      ...(undated?['Bookings of any date whose day of payment is not recorded, so they are not counted: '+undated+'. Counting by day_of_service has them.']:[]),
      ...(older?['Older bookings that were not made on the website are not counted, because their prices are not known here: '+older+'.']:[]),
      'Only bookings made on the website count. Fees of the payment provider and money taken elsewhere are not known here.',
    ]}};
  },
});

export const bookings:AreaModule={
  kinds:[bookingAction,leadAction],
  tools:[listBookings,getBooking,findNewTimes,proposeBookingAction,listEnquiries,proposeEnquiry,proposeEnquiryAction,getSales],
};
