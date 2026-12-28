import {describe,expect,it} from 'vitest';
import type {CalendarSchedule,InventoryService,OwnerCalendar} from '@lumin/contracts';
import {PracticeBusiness} from '../testing/business';
import {PracticeConversation} from '../testing/conversation';
import {newBusiness} from '../testing/samples';
import {addDays,dateLabel,fromMinute,localDate,toInstant,toLocal,toMinute} from '../time';
import {catalog} from './catalog';
import {schedule} from './schedule';

/**
 * A card about hours, rules, units or services says everything that becomes of start times, for every day of the coming year.
 * Here a reader who only has the card compares it with what the server offers before and after, for businesses made up at random.
 * The practice server has its own rules and knows nothing about how the card was written.
 */

const DAYS=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'] as const;
type Day=typeof DAYS[number];
const dayOf=(date:string)=>DAYS[new Date(date+'T00:00:00Z').getUTCDay()]!;
const plural=(date:string)=>dayOf(date)[0]!.toUpperCase()+dayOf(date).slice(1)+'s';
const same=(one:unknown,other:unknown)=>JSON.stringify(one)===JSON.stringify(other);

/** Always the same numbers for one seed. */
function dice(seed:number){
  let state=seed*7919+13;
  const next=()=>(state=(state*1103515245+12345)%2147483648)/2147483648;
  for(let index=0;index<5;index++)next();
  return {chance:(part:number)=>next()<part,pick:<T>(...list:readonly T[]):T=>list[Math.floor(next()*list.length)]!,
    int:(from:number,to:number)=>from+Math.floor(next()*(to-from+1))};
}
type Dice=ReturnType<typeof dice>;

// ---- Reading the card --------------------------------------------------------

/** `9:00 AM, 10:00 AM` or `9:00 AM to 3:00 PM, every hour`, as minutes. */
function timesIn(text:string):number[]{
  const minute=(label:string)=>{const [,hour,rest,half]=/(\d+):(\d\d) ([AP]M)/.exec(label)!;return Number(hour)%12*60+Number(rest)+(half==='PM'?720:0);};
  const every=/every (?:(\d+) )?(minute|hour|day)s?(?: and (\d+) minutes)?|once a day/.exec(text),step=!every?1:every[0]==='once a day'?1440:Number(every[1]??1)*(every[2]==='hour'?60:every[2]==='day'?1440:1)+Number(every[3]??0);
  return [...text.matchAll(/(\d+:\d\d [AP]M)(?: to (\d+:\d\d [AP]M))?/g)].flatMap(([,from,to])=>to?Array.from({length:(minute(to)-minute(from!))/step+1},(_,index)=>minute(from!)+index*step):[minute(from!)]);
}
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const LABEL=/(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\w{3}) (\d+), (\d{4})/;
const isoOf=(label:string)=>{const [,month,day,year]=LABEL.exec(label)!;return year+'-'+String(MONTHS.indexOf(month!)+1).padStart(2,'0')+'-'+day!.padStart(2,'0');};
/** How a list of days has this one: by its `date`, by its `day` of the week, or only as one of many that are not written out. */
type How='date'|'day'|'perhaps';
/** `Mondays, Thu, Dec 31, 2026 and Mon, Jan 4, 2027 to Sun, Jan 10, 2027`. */
function names(list:string,date:string):How|null{
  const one=new RegExp(LABEL.source,'g'),range=new RegExp(LABEL.source+' to '+LABEL.source,'g');
  if([...list.matchAll(range)].some(([text])=>{const [from,to]=text.split(' to ') as [string,string];return isoOf(from)<=date&&date<=isoOf(to);})||[...list.matchAll(one)].some(([label])=>isoOf(label)===date))return 'date';
  return list.includes(plural(date))?'day':/more dates/.test(list)?'perhaps':null;
}
interface Said {line:string;how:How;wherever?:boolean;lost?:number[]|'all';more?:number[]|'all';/** All start times that day. */now?:number[]}
/** From when to when units are taken out, in the clock of the business. */
type Away={from:string;to:string};
/** What the sentences of a card say about one service on one day. */
function sentences(lines:readonly string[],name:string,date:string,away:readonly Away[],rental:boolean):Said[]{
  return lines.filter(line=>line.includes('"'+name+'"')).flatMap((line):Said[]=>{
    const about=(days:string,what:Omit<Said,'line'|'how'>):Said[]=>{const how=names(days,date);return how?[{line,how,...what}]:[];};
    const night=/ (cannot|can also) be booked(?: for (.*?))? on (.*?)\. /.exec(line);
    if(night)return about(night[3]!,night[1]!=='cannot'?{more:timesIn(night[2]!)}:{lost:night[2]?timesIn(night[2]):'all'});
    if(/ cannot be booked then, because /.test(line)){
      // Only the days themselves, and before them what would still be out, which is on the card for rentals.
      const during=away.some(({from,to})=>date>=from.slice(0,10)&&date+'T00:00'<to);
      return during||rental&&away.some(({from})=>date<from)?[{line,how:during&&!rental?'date':'perhaps',lost:'all',wherever:true}]:[];
    }
    if(/ cannot be booked at all|nobody can book it|^Nothing is left to book for/.test(line))return [{line,how:'perhaps',lost:'all'}];
    const special=/ do(?:es)? not start on (.*), because of special hours\.| starts? at (.*) instead of .* on (.*), because of special hours\./.exec(line);
    if(special)return about(special[1]??special[3]!,{lost:'all',now:special[2]?timesIn(special[2]):[]});
    const longer=/ cannot be picked up (on .*?), because .* closed\./.exec(line);
    if(longer)return longer[1]!.includes(plural(date).slice(0,-1))?[{line,how:'perhaps',lost:'all'}]:[];
    const instead=/ then (?:starts?|can be picked up) on (.*?) at (.*) instead of (.*)\.$/.exec(line);
    if(instead)return about(instead[1]!,{lost:'all',more:'all',now:timesIn(instead[2]!)});
    // The card of a changed service: `can then no longer start at 4:00 PM and at 3:00 PM on Mondays, because …`. Without a day it is meant wherever there was one.
    const usual=/ can then no longer start (at .*?), because /.exec(line);
    if(usual)return usual[1]!.split(/(?:^|, | and )at /).filter(Boolean).flatMap((part):Said[]=>/ on /.test(part)?about(part,{lost:timesIn(part)}):[{line,how:'day',lost:timesIn(part),wherever:true}]);
    const gone=/ can then (no longer|also) (?:start|be picked up) (on .*?)(?: for \d[^,]*)?(?:, because .*)?\.$/.exec(line);
    return !gone?[]:gone[2]!.split(/(?:^| and |, )on (?=\w+days|\w{3}, )/).filter(Boolean).flatMap(part=>{
      const [days,times]=part.split(' at ') as [string,string?];
      return about(days,gone[1]==='also'?{more:timesIn(times!)}:{lost:times?timesIn(times):'all'});
    });
  });
}

// ---- What the server offers ----------------------------------------------------

const scheduleOf=(calendar:OwnerCalendar,targetId:string|null)=>calendar.schedules.find(item=>item.targetId===targetId);
/** The hours of one schedule on a date, `follows` when it has none of its own. */
function hoursOn(item:CalendarSchedule|undefined,date:string):{startMinute:number;endMinute:number}|null|'follows'{
  const special=item?.special.find(one=>one.date===date);
  if(special)return special;
  if(!item||item.scope!=='business'&&!item.windows.length)return 'follows';
  return item.windows.find(one=>DAYS[one.weekday]===dayOf(date))??null;
}
class World {
  readonly business:PracticeBusiness;readonly talk:PracticeConversation;
  constructor(type:Parameters<typeof newBusiness>[0],timezone:string,now:string){
    this.business=new PracticeBusiness(type,now,{timezone});
    Object.assign(this.business.answers,newBusiness(type).answers);
    this.talk=new PracticeConversation(this.business,[schedule,catalog]);
  }
  /** Everything can be booked at once and for the whole year, so that only the hours, the rules and what is closed count. */
  async calendar():Promise<OwnerCalendar>{
    const calendar=await this.business.port().calendar!.read(null,1);
    return {...calendar,events:[],schedules:calendar.schedules.map(item=>item.policy?{...item,policy:{...item.policy,leadTimeMinutes:0,horizonDays:365}}:item)};
  }
  /** For a rental of the shortest length, or of `any` length. */
  starts(calendar:OwnerCalendar,service:InventoryService,date:string,any=false):number[]{
    if(!calendar.inventory.services.some(item=>item.id===service.id&&item.active)||!scheduleOf(calendar,service.id))return [];
    const {rental}=calendar.inventory.services.find(item=>item.id===service.id)!,least=rental?.minPeriods??1,found=new Set<number>();
    for(let periods=least;periods<=(any?rental?.maxPeriods??1:least);periods++)for(const {start,end} of this.business.port().calendar!.departures(calendar,{serviceId:service.id,date,quantity:1,periods}))
      // The website asks for dates, so a rental by the day has to end on the one that the customer chose.
      if(!rental||rental.periodMinutes%1440>0||localDate(end,calendar.timezone)===addDays(date,periods*rental.periodMinutes/1440))found.add(toMinute(toLocal(start,calendar.timezone).slice(11)));
    return [...found].sort((a,b)=>a-b);
  }
}

interface Step {command:{scope:string;targetId:string|null;week?:'business hours'|Partial<Record<Day,unknown>>;special?:Record<string,unknown>;starts?:{date:string;of:{name:string|null;was:number[]|null;at:number[]}[]};from?:string;to?:string};kind:string}
/** Why a card says that start times are lost, if it says so. */
const REASONS=[['hours',/ would not fit into | could not be brought back within /],['counted',/, counted from the beginning of |, at the beginning of /],['closed',/ is closed or in maintenance then/]] as const;
/** Days that are worth a look: the next weeks, everything around special hours, closures and changes of the clocks, the first weeks of package dates, and some others. */
function worth(calendars:readonly OwnerCalendar[],today:string,{int}:Dice):string[]{
  const zone=calendars[0]!.timezone,year=Array.from({length:364},(_,index)=>addDays(today,index+1)),noon=(date:string)=>Date.parse(date+'T12:00:00Z')-Date.parse(toInstant(date+'T12:00',zone)!);
  const marks=new Set([...calendars.flatMap(({schedules,blocks})=>[...schedules.flatMap(item=>item.special.map(({date})=>date)),...blocks.flatMap(({start,end})=>[start,end].filter(time=>time>'2000'&&time<'2100').map(time=>localDate(time,zone)))]),
    ...year.filter(date=>noon(date)!==noon(addDays(date,1)))]);
  const opens=calendars.flatMap(({blocks})=>blocks.filter(({start})=>start<'2000').map(({end})=>localDate(end,zone)));
  const near=new Set([...[...marks].flatMap(mark=>Array.from({length:8},(_,index)=>addDays(mark,index-5))),...opens.flatMap(first=>Array.from({length:16},(_,index)=>addDays(first,index)))]),some=new Set(Array.from({length:12},()=>year[int(0,year.length-1)]!));
  return year.filter((date,index)=>index<17||near.has(date)||some.has(date));
}
/**
 * Every day on which a service starts at other times than before, although the card neither says so nor has the hours from which it follows.
 * Around a change of the clocks nearly everything moves by an hour, so there only a day without any start counts. And everything that the
 * card says and that is not so.
 */
async function mistakes(world:World,before:OwnerCalendar,dates:readonly string[],away:readonly Away[]=[]):Promise<string[]>{
  const after=await world.calendar(),last=world.talk.proposals.at(-1)!,{card}=last,lines=[...card.consequences,...card.warnings],zone=after.timezone,found:string[]=[];
  const steps=last.steps as unknown as Step[],hours=steps.filter(({kind})=>kind==='calendar.schedule').map(({command})=>command),timed=hours.some(({week,special})=>week||special);
  const noon=(date:string)=>Date.parse(date+'T12:00:00Z')-Date.parse(toInstant(date+'T12:00',zone)!);
  const departures=/departures(?: of (.*?))?(?: on ([^:]*))?: (.*)$/i.exec(card.title);
  // What the hours alone allow, with the start times of the card and with one every five minutes.
  const open={...after,blocks:[]},fine={...open,schedules:after.schedules.map(item=>item.policy?{...item,policy:{...item.policy,slotIntervalMinutes:5}}:item)};
  for(const service of after.inventory.services){
    const known=before.inventory.services.some(item=>item.id===service.id);
    // What nobody could book before is new, and the card has its start times.
    if(!known||!scheduleOf(before,service.id))continue;
    const units=after.inventory.resources.filter(unit=>unit.id===service.resourceId||!!service.categoryId&&unit.categoryId===service.categoryId).map(unit=>unit.id);
    const policy=scheduleOf(after,service.id)!.policy!,rental=service.rental,length=rental?rental.periodMinutes*rental.minPeriods:service.durationMinutes;
    const lead=rental?0:policy.prepMinutes+policy.travelMinutes,trail=rental?0:policy.cleanupMinutes+policy.travelMinutes+Math.max(service.turnaroundMinutes,...after.inventory.resources.filter(unit=>units.includes(unit.id)).map(unit=>unit.turnaroundMinutes));
    const about=hours.filter(({scope,targetId})=>scope==='business'||targetId===service.id||units.includes(targetId!)),row=hours.flatMap(({starts,targetId})=>starts?starts.of.filter(({name})=>name===null?targetId===service.id:name===service.name).map(item=>({...item,date:starts.date})):[])[0];
    // Other terms or units: a rental counts as long as any length is possible. And what ends earlier because it is shorter can start later, which nobody has to be told, unless its own hours are its timetable.
    const changed=!hours.length&&steps.some(({kind})=>kind.startsWith('inventory.')),quiet=changed&&(!!rental||!scheduleOf(after,service.id)!.windows.length);
    // Of today only what can still be booked with the notice of the service.
    const notice=toLocal(Date.parse(world.business.now)+(world.business.state.calendar.schedules.find(({targetId})=>targetId===service.id)?.policy?.leadTimeMinutes??0)*60000,zone),still=(date:string,times:number[])=>times.filter(time=>date+'T'+fromMinute(time)>=notice);
    const changes=dates.map(date=>({date,was:still(date,world.starts(before,service,date,changed)),at:still(date,world.starts(after,service,date,changed))}));
    // Whether new rules do the same on every weekday. One date alone is a special one.
    const uniform=!timed&&!!row&&DAYS.every(day=>{
      const count=new Map<string,number>();
      for(const {date,was,at} of changes)if(dayOf(date)===day&&was.length+at.length)count.set(JSON.stringify([was,at]),(count.get(JSON.stringify([was,at]))??0)+1);
      const [most]=[...count].sort((a,b)=>b[1]-a[1]);
      return !most||most[1]<2||most[0]===JSON.stringify([row.was??[],row.at]);
    });
    /** A sentence about a weekday has to be true for most of its dates. */
    const votes=new Map<string,{yes:number;no:string[]}>(),asked=new Map<string,number>();
    for(const {date,was,at} of changes){
      const said=sentences(lines,service.name,date,away,!!rental),near=Array.from({length:Math.ceil(((changed&&rental?rental.periodMinutes*rental.maxPeriods:length)+trail)/1440)+4},(_,index)=>addDays(date,index-2)),turning=near.some(day=>noon(day)!==noon(addDays(day,1)));
      for(const {line,how,lost,more,now,wherever} of said)if(how==='date'||how==='day'&&was.length+at.length){
        // Every time has the reason that the sentence gives. Where nothing is left it is the reason for one of them.
        const [reason]=REASONS.flatMap(([cause,words])=>words.test(line)?[cause]:[]),times=asked.get(line+dayOf(date))??0,gone=reason&&lost&&!turning&&times<3?was.filter(time=>!at.includes(time)&&(lost==='all'||lost.includes(time))):[];
        if(gone.length)asked.set(line+dayOf(date),times+1);
        const causes=gone.length?(([free,any])=>gone.map(time=>free!.includes(time)?'closed':any!.includes(time)?'counted':'hours'))([open,fine].map(calendar=>world.starts(calendar,service,date,changed))):[];
        const untrue=causes.length>0&&(lost==='all'?!causes.some(cause=>cause===reason):causes.some(cause=>cause!==reason));
        const wrong=untrue||(now?!same(now,at):lost==='all'?at.length>0||!was.length&&!wherever&&!/clock/.test(line):lost?.some(time=>at.includes(time)||!was.includes(time)&&!wherever&&!/clock/.test(line))||more!=='all'&&more?.some(time=>!at.includes(time)||was.includes(time)));
        const words=service.name+' on '+dateLabel(date)+' ('+dayOf(date)+'): '+(was.map(fromMinute).join(' ')||'nothing')+' -> '+(at.map(fromMinute).join(' ')||'nothing')+'. Not true: '+line,key=line+dayOf(date),vote=votes.get(key)??{yes:0,no:[]};
        if(how==='date'){if(wrong)found.push(words);}else{votes.set(key,vote);if(wrong)vote.no.push(words);else vote.yes++;}
      }
      if(same(was,at))continue;
      // The row shows one day, and what is lost and new on this one is lost and new there.
      const old=row?.was??[],alike=!!row&&(at.length>0||!row.at.length)&&was.every(time=>at.includes(time)||old.includes(time)&&!row.at.includes(time))&&at.every(time=>was.includes(time)||row.at.includes(time)&&!old.includes(time));
      if(alike&&(uniform||dayOf(row.date)===dayOf(date)||about.some(({week})=>week==='business hours'||week?.[dayOf(date)]!==undefined)))continue;
      if(turning&&at.length)continue;
      const tells=(kind:'lost'|'more',time:number)=>said.some(one=>one[kind]==='all'||!!one.now?.includes(time)||Array.isArray(one[kind])&&one[kind].includes(time));
      // The title says at which times it leaves on these days.
      const titled=departures&&(!departures[1]||departures[1].includes('"'+service.name+'"')||/^\d+ services$/.test(departures[1])&&about.some(({targetId})=>targetId===service.id))&&(!departures[2]||departures[2].toLowerCase().includes(dayOf(date)))?timesIn(departures[3]!.replace(/ and /g,', ')):null;
      /**
       * Whether a time is none for the hours that the card has for this day, before or after: the part of the visit on this day is outside
       * of them, or they begin at another time, from which start times are counted.
       */
      const follows=(time:number,which:OwnerCalendar)=>about.some(({targetId,week,special})=>{
        if(special?.[date]===undefined&&(week!=='business hours'&&week?.[dayOf(date)]===undefined||scheduleOf(which,targetId)?.special.some(one=>one.date===date)))return false;
        const windowOf=(target:string|null)=>{const own=hoursOn(scheduleOf(which,target),date);return own==='follows'?hoursOn(scheduleOf(which,null),date) as Exclude<typeof own,'follows'>:own;};
        const window=windowOf(targetId),grid=windowOf(service.id),every=scheduleOf(which,service.id)!.policy!.slotIntervalMinutes;
        if(!window||!grid)return true;
        const from=Math.max(0,time-lead),to=rental&&length>=1440?null:Math.min(1440,time+length+trail);
        return from<window.startMinute||(to===null?time>=window.endMinute:to>window.endMinute)||(time-grid.startMinute)%every!==0;
      });
      const lost=was.filter(time=>!at.includes(time)&&!tells('lost',time)&&!follows(time,after)&&!(titled&&!titled.includes(time))),more=quiet?[]:at.filter(time=>!was.includes(time)&&!tells('more',time)&&!follows(time,before)&&!titled?.includes(time));
      if(lost.length||more.length)found.push(service.name+' on '+dateLabel(date)+' ('+dayOf(date)+'): '+(was.map(fromMinute).join(' ')||'nothing')+' -> '+(at.map(fromMinute).join(' ')||'nothing')+'. Not said:'+
        (lost.length?' lost '+lost.map(fromMinute).join(' '):'')+(more.length?' new '+more.map(fromMinute).join(' '):''));
    }
    for(const {yes,no} of votes.values())if(no.length>yes)found.push(no[0]!);
  }
  return found;
}

const ZONES=['America/New_York','Europe/Madrid','America/Havana','America/Santiago','Australia/Sydney','Asia/Beirut','UTC','Asia/Kolkata'] as const;
const NOWS=['2026-12-24T14:00:00.000Z','2027-02-24T15:00:00.000Z','2027-06-02T15:00:00.000Z','2027-10-06T15:00:00.000Z'] as const;
/** A window, `closed` or open all day. */
function span({chance,int}:Dice):string{
  if(chance(.3))return '00:00-24:00';
  if(chance(.15))return 'closed';
  const from=int(0,30);
  return fromMinute(from*30)+'-'+(chance(.3)?'24:00':fromMinute(Math.min(47,from+int(4,30))*30));
}
function made(world:World,random:Dice,rental:boolean){
  const {business}=world,{pick,int,chance}=random,category=business.addCategory('Fleet'),location=rental?business.addLocation():null;
  const car={make:'Kia',model:'Rio',year:2024,plate:'A-1',odometer:100,maintenanceNote:''};
  const units=[0,1,2].map(index=>business.addUnit({name:'Unit '+index,turnaroundMinutes:pick(0,0,30),...(rental?{kind:'vehicle',mode:'exclusive',locationId:location,vehicle:{...car,plate:'A-'+index}}:{kind:'vessel',mode:'pooled',capacity:12}),...(index?{categoryId:category}:{})}));
  const services=Array.from({length:pick(1,2,3,3,6)},(_,index)=>{
    // A shared tour has exactly one boat.
    const shared=!rental&&chance(.5),use=shared||chance(.5)?{resourceId:pick(...units)}:{resourceId:null,categoryId:category},name=(rental?'Rental ':'Trip ')+'ABCDEF'[index];
    if(rental){const periodMinutes=pick(60,1440,1440),minPeriods=pick(1,1,2,3);return business.addService({name,mode:'DATE_RANGE_RESOURCE',locationId:location,durationMinutes:periodMinutes,rental:{periodMinutes,minPeriods,maxPeriods:minPeriods+pick(0,5),depositAmount:0},...use});}
    return business.addService({name,mode:shared?'SCHEDULED_CAPACITY':'EXCLUSIVE_RESOURCE_SLOT',capacity:12,durationMinutes:pick(60,120,180,360,480,1440,2880),...use});
  });
  business.openWeekdays(...services);
  if(chance(.5))business.state.calendar.schedules[0]!.windows=DAYS.map((_,weekday)=>({weekday,startMinute:0,endMinute:1440}));
  return {units,services};
}
/** One wish of an owner, as the assistant would write it. */
function wish(world:World,random:Dice,{units,services}:ReturnType<typeof made>,rental:boolean):readonly [string,object]{
  const {pick,int,chance}=random,today=localDate(world.business.now,world.business.state.settings.timezone),soon=()=>addDays(today,int(1,40));
  const some=()=>[...new Set(Array.from({length:pick(1,2,3,7)},()=>pick(...DAYS)))],week=()=>Object.fromEntries(some().map(day=>[day,span(random)]));
  const kind=pick('business','business','services','services','services','units','change','unit','closure','closure','dates');
  if(kind==='change')return ['propose_service_changes',{changes:[{service_id:pick(...services),...(rental?{rental:{minimum:pick(1,2,3,4)}}:pick<object>({duration_minutes:pick(60,120,180,240,720,1440)},{turnaround_minutes:pick(0,30,60)}))}]}];
  if(kind==='unit')return ['propose_unit_changes',{changes:[{unit_id:pick(...units),...pick<object>({turnaround_minutes:pick(0,30,90)},{active:chance(.4)},{maintenance:chance(.4)})}]}];
  if(kind==='closure')return ['propose_closure',{...(chance(.7)?{what:'units',unit_ids:[pick(...units)],kind:'maintenance'}:{what:'services',service_ids:[pick(...services)],...(rental?{vehicles_may_stay_out:false}:{})}),...(()=>{
    // Often about the same days, so that several units are away at once.
    const day=addDays(today,chance(.1)?0:int(2,14)),from=int(0,40);
    return chance(.7)?{from:day,to:addDays(day,int(0,8))}:{from:day+'T'+fromMinute(from*30),to:day+'T'+fromMinute((from+int(1,7))*30)};
  })()}];
  if(kind==='dates'){const first=addDays(today,int(5,120));return ['propose_package_dates',{service_id:pick(...services),dates:chance(.2)?null:{first_day:first,last_day:addDays(first,int(10,90))}}];}
  const single=():object=>{const text=span(random);return {special_dates:{[soon()]:text==='closed'?'09:00-13:00':text}};};
  if(kind==='business')return ['propose_hours',{for:'business',...(chance(.7)?{days:week()}:single())}];
  if(kind==='units')return ['propose_hours',{for:'units',unit_ids:[pick(...units)],...(chance(.7)?{days:week()}:single())}];
  const first=int(0,40)*30,gap=pick(60,120,240),times=Array.from({length:pick(1,2,3)},(_,index)=>first+index*gap).filter(time=>time<1440).map(fromMinute);
  return ['propose_hours',{for:'services',service_ids:chance(.7)?[pick(...services)]:['all'],...(!rental&&chance(.4)?{departures:times,...(chance(.8)?{departure_days:some().slice(0,3)}:{})}
    :pick<object>({days:week()},single(),{start_every_minutes:pick(30,60,120,1440)},{cleanup_minutes:pick(0,30,90)},{prep_minutes:pick(0,30,90)},{travel_minutes:pick(0,30)}))}];
}
/** Lets a business live through some changes and returns every card that keeps something to itself. */
async function live(seed:number):Promise<{cards:number;found:string[]}>{
  const random=dice(seed),rental=seed%3===0,world=new World(rental?'VEHICLE_RENTAL':'TOURS_EXPERIENCES',random.pick(...ZONES),random.pick(...NOWS)),things=made(world,random,rental),found:string[]=[],log:string[]=[];
  let cards=0;
  for(let step=0;step<6;step++){
    const [tool,input]=wish(world,random,things,rental),before=await world.calendar(),count=world.talk.proposals.length,result=await world.talk.use(tool,input);
    log.push(tool+' '+JSON.stringify(input)+(result.failed?' refused: '+String(result.error).slice(0,140):''));
    if(world.talk.proposals.length===count)continue;
    if((await world.talk.approve(world.talk.proposals.length)).outcome!=='applied')continue;
    cards++;
    const card=world.talk.proposals.at(-1)!.card,after=await world.calendar(),today=localDate(world.business.now,after.timezone);
    // The card of a closure says that nothing can be booked then, for what is closed itself.
    if(tool==='propose_package_dates'||tool==='propose_closure'&&!('unit_ids' in input))continue;
    const away=tool==='propose_closure'?(world.talk.proposals.at(-1)!.steps as unknown as Step[]).map(({command:{from,to}})=>({from:from!,to:to!})):[];
    for(const line of (await mistakes(world,before,[...away.length?[today]:[],...worth([before,after],today,random)],away)).slice(0,2))found.push('seed '+seed+', '+after.timezone+', '+today+': '+line+'\n'+log.join('\n')+'\n'+[card.title,...card.steps.flatMap(({target,changes})=>changes.map(({field,before,after})=>target.name+' | '+field+': '+before+' -> '+after)),...card.consequences,...card.warnings].join('\n'));
  }
  return {cards,found};
}

/** Those that noticed most when the code was broken on purpose. Others with `SEED=100 COUNT=200`, and what is wrong with `SHOW=1`. */
const SEEDS=process.env.COUNT?Array.from({length:Number(process.env.COUNT)},(_,index)=>Number(process.env.SEED??1)+index):[2,5,7,14,16,25,31,32,33,42,45,47];
describe('a card about hours, rules, units or services',()=>{
  it.each(SEEDS)('says for every day of the coming year what starts at other times, and nothing that is not so: business %i',async seed=>{
    const {cards,found}=await live(seed);
    if(process.env.SHOW)console.log(cards+' cards, '+found.length+' mistakes\n'+found.join('\n\n'));
    expect(found[0]??'').toBe('');
  },30000);
});
