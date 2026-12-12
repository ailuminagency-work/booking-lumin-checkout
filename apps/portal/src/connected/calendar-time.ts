import {CalendarDate,type CalendarEvent} from '@lumin/contracts';

// Date-only calendar labels are never used as reservation instants.
export function changeDay(day:string,count:number){
  const date=new Date(day+'T00:00:00Z');
  date.setUTCDate(date.getUTCDate()+count);
  return date.toISOString().slice(0,10);
}
export function dateLabel(day:string){
  return new Intl.DateTimeFormat('en-US',{weekday:'short',month:'short',day:'numeric',year:'numeric',timeZone:'UTC'})
    .format(new Date(day+'T00:00:00Z'));
}
function clock(zone:string){
  const f=new Intl.DateTimeFormat('en-US',{timeZone:zone,hourCycle:'h23',year:'numeric',month:'2-digit',
    day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  return (ms:number)=>{
    const p=Object.fromEntries(f.formatToParts(ms).map(v=>[v.type,v.value]));
    return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute+':'+p.second;
  };
}
export function wallMinute(iso:string,zone:string){
  return clock(zone)(Date.parse(iso)).slice(0,16);
}
export function instantLabel(iso:string,zone:string){
  return new Intl.DateTimeFormat('en-US',{timeZone:zone,month:'short',day:'numeric',year:'numeric',
    hour:'numeric',minute:'2-digit',timeZoneName:'shortOffset'}).format(new Date(iso));
}
export function occursOn(event:CalendarEvent,day:string,zone:string){
  const wall=clock(zone);
  return wall(Date.parse(event.start)).slice(0,10)<=day&&day<=wall(Date.parse(event.end)-1).slice(0,10);
}

// An HTML datetime-local input has no offset. Try both sides of a transition
// and require exactly one real UTC instant that maps back to the input.
export function toInstant(value:string,zone:string){
  if(!CalendarDate.safeParse(value.slice(0,10)).success||!/^.{10}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))return null;
  const wall=clock(zone), nominal=Date.parse(value+':00Z');
  const matches=new Set<number>();
  for(const delta of [-36,0,36]){
    const sample=nominal+delta*3600000;
    const candidate=nominal-(Date.parse(wall(sample)+'Z')-sample);
    if(wall(candidate)===value+':00'&&candidate%60000===0)matches.add(candidate);
  }
  return matches.size===1?new Date([...matches][0]!).toISOString():null;
}
