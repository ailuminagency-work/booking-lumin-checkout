import {CalendarDate} from '@lumin/contracts';

/**
 * Owners and the model speak in the business's own clock. Everything stored is
 * an instant. The conversions live here and refuse local times that do not
 * exist or happen twice, so nothing is ever booked or closed an hour off.
 */
export const LOCAL_TIME=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
/** Closing times may also be 24:00, the end of the day. */
export const CLOSING_TIME=/^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/;
export const LOCAL_DATE_TIME=/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/;
export const WEEKDAYS=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'] as const;
export type Weekday=(typeof WEEKDAYS)[number];

export const toMinute=(time:string)=>Number(time.slice(0,2))*60+Number(time.slice(3,5));
export const fromMinute=(minute:number)=>String(Math.floor(minute/60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0');

/** One for each time zone. Making one takes ten times as long as using it, and a calendar needs thousands of conversions. */
const clocks=new Map<string,Intl.DateTimeFormat>();
function wallClock(zone:string){
  const format=clocks.get(zone)??new Intl.DateTimeFormat('en-US',{timeZone:zone,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',second:'2-digit'});
  clocks.set(zone,format);
  return (instant:number)=>{
    const part=Object.fromEntries(format.formatToParts(instant).map(p=>[p.type,p.value]));
    return part.year+'-'+part.month+'-'+part.day+'T'+part.hour+':'+part.minute+':'+part.second;
  };
}
/** The one instant at which this business's clock shows `local`, or null if there is none or there are two. */
export function toInstant(local:string,zone:string):string|null{
  if(!LOCAL_DATE_TIME.test(local))return null;
  const key=local+zone,known=moments.get(key);
  if(known!==undefined)return known;
  // A card about hours asks for the same moments for every service of a business, and a time zone is slow to ask.
  if(moments.size>19999)moments.clear();
  const instant=CalendarDate.safeParse(local.slice(0,10)).success?momentOf(local,zone):null;
  moments.set(key,instant);
  return instant;
}
const moments=new Map<string,string|null>();
function momentOf(local:string,zone:string):string|null{
  const wall=wallClock(zone),nominal=Date.parse(local+':00Z'),matches=new Set<number>();
  for(const hours of [-36,0,36]){
    const sample=nominal+hours*3600000;
    const candidate=nominal-(Date.parse(wall(sample)+'Z')-sample);
    if(candidate%60000===0&&wall(candidate)===local+':00')matches.add(candidate);
  }
  return matches.size===1?new Date([...matches][0]!).toISOString():null;
}
/** `2026-12-24T09:30`, the business's own clock. */
export const toLocal=(instant:string|number|Date,zone:string)=>wallClock(zone)(new Date(instant).getTime()).slice(0,16);
export const localDate=(instant:string|number|Date,zone:string)=>toLocal(instant,zone).slice(0,10);
export function addDays(date:string,days:number):string{
  const value=new Date(date+'T00:00:00Z');
  value.setUTCDate(value.getUTCDate()+days);
  return value.toISOString().slice(0,10);
}
/** `Thu, Dec 24, 2026` for a calendar date without a clock. */
export function dateLabel(date:string):string{
  return new Intl.DateTimeFormat('en-US',{weekday:'short',month:'short',day:'numeric',year:'numeric',timeZone:'UTC'})
    .format(new Date(date+'T00:00:00Z'));
}
/** `Thu, Dec 24, 2026, 9:30 AM` in the business's zone. */
export function instantLabel(instant:string|number|Date,zone:string):string{
  return new Intl.DateTimeFormat('en-US',{timeZone:zone,weekday:'short',month:'short',day:'numeric',year:'numeric',
    hour:'numeric',minute:'2-digit'}).format(new Date(instant)).replace(/[\u00a0\u202f]/g,' ');
}
export function timeLabel(minute:number):string{
  if(minute===1440)return 'midnight';
  const hour=Math.floor(minute/60);
  return (hour%12||12)+':'+String(minute%60).padStart(2,'0')+(hour<12?' AM':' PM');
}
/** `2 hours 30 minutes`, `1 day`. */
export function durationLabel(minutes:number):string{
  const parts:string[]=[];
  for(const [size,name] of [[1440,'day'],[60,'hour'],[1,'minute']] as const){
    const amount=Math.floor(minutes/size);
    minutes-=amount*size;
    if(amount)parts.push(amount+' '+name+(amount===1?'':'s'));
  }
  return parts.join(' ')||'none';
}
/** Lets others have their turn. The API answers customers in the checkout with the same thread. */
export const pause=()=>new Promise<void>(resolve=>{setTimeout(resolve,0);});
