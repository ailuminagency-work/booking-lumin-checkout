import {expect,it} from 'vitest';
import {fitting} from '@lumin/assistant/src/areas/schedule';
import {PracticeBusiness} from '@lumin/assistant/src/testing/business';
import {addDays,localDate,toLocal} from '@lumin/assistant/src/time';
import type {CalendarSchedule} from '@lumin/contracts';
import {calendarDepartures} from './calendar-allocation';

/** Every way in which the clocks change: at two, at midnight in both directions, by half an hour, and never. */
const ZONES:readonly [zone:string,...days:string[]][]=[
  ['America/New_York','2027-03-14','2027-11-07'],['Europe/Madrid','2027-03-28','2027-10-31'],['Australia/Lord_Howe','2027-04-04','2027-10-03'],['America/Havana','2027-03-14','2027-11-07'],
  ['America/Santiago','2027-04-04','2027-09-05'],['Atlantic/Azores','2027-03-28','2027-10-31'],['Africa/Cairo','2027-04-30','2027-10-29'],['America/Aruba','2027-03-14'],
];
/** Always the same numbers, so a failure comes again. */
function numbers(seed:number){
  const next=()=>(seed=(seed*1103515245+12345)%2147483648)/2147483648;
  return {chance:(share:number)=>next()<share,pick:<T,>(...list:readonly T[]):T=>list[Math.floor(next()*list.length)]!,int:(from:number,to:number)=>from+Math.floor(next()*(to-from+1))};
}
/** A business that is often open at night, with one trip or rental, and a day on which its clocks change. */
function random(seed:number){
  const {chance,pick,int}=numbers(seed),[zone,...days]=ZONES[seed%ZONES.length]!,turn=pick(...days),rental=chance(.3),nights=pick(.3,.9);
  const business=new PracticeBusiness(rental?'EQUIPMENT_RENTAL':'TOURS_EXPERIENCES',addDays(turn,-20)+'T12:00:00.000Z',{timezone:zone}),locationId=rental?business.addLocation():null,period=pick(60,240,720,1440);
  const unit=business.addUnit({name:'Unit',kind:rental?'equipment':'vessel',mode:rental?'exclusive':'pooled',capacity:rental?1:12,locationId,turnaroundMinutes:pick(0,45)});
  const service=business.addService({resourceId:unit,locationId,...(rental?{mode:'DATE_RANGE_RESOURCE',durationMinutes:period,rental:{periodMinutes:period,minPeriods:int(1,4),maxPeriods:30,depositAmount:0},turnaroundMinutes:pick(0,60)}
    :{mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:pick(60,90,240,480,960,1440,2880,4320)})});
  const hours=()=>{const startMinute=chance(nights)?0:pick(0,60,90,120,150,180,480),late=chance(nights)?1440:startMinute+int(1,40)*30;return {startMinute,endMinute:Math.min(1440,late)};};
  const plan=(share:number)=>({windows:[0,1,2,3,4,5,6].flatMap(weekday=>chance(share)?[{weekday,...hours()}]:[]),special:chance(.35)?[{date:addDays(turn,int(-2,2)),...hours()}]:[]});
  const time=(...list:number[])=>rental?0:pick(...list),schedules:CalendarSchedule[]=[{scope:'business',targetId:null,...plan(1),policy:null},
    {scope:'service',targetId:service,...plan(pick(0,.85)),policy:{slotIntervalMinutes:pick(30,60,120,180,1440),capacity:12,leadTimeMinutes:0,horizonDays:365,prepMinutes:time(0,0,30,120),cleanupMinutes:time(0,0,60),travelMinutes:time(0,20)}}];
  if(chance(.3))schedules.push({scope:'resource',targetId:unit,...plan(.85),policy:null});
  business.state.calendar.schedules=schedules;
  return {business,zone,turn,seed};
}
it.each(Array.from({length:8},(_,part)=>part))('finds the same start times as the server, also around the nights on which the clocks change (part %i)',async part=>{
  let starts=0;
  for(let seed=part;seed<96;seed+=8){
    const {business,zone,turn}=random(seed),port=business.port().calendar!,calendar=await port.read(null,1),service=calendar.inventory.services[0]!,at=fitting(calendar,service),periods=service.rental?.minPeriods??1;
    for(let day=-5;day<=3;day++){
      const date=addDays(turn,day),proofs=calendarDepartures(calendar,service,date,1,periods),times=(list:typeof proofs)=>list.map(({start})=>toLocal(start,zone).slice(11)),about={seed,zone,date,turn};
      expect({...about,times:times(port.departures(calendar,{serviceId:service.id,date,quantity:1,periods}))}).toEqual({...about,times:times(proofs)});
      // The website sells a rental by the day from date to date, so one that would end on another date is not offered.
      const whole=!!service.rental&&service.rental.periodMinutes%1440===0,offered=proofs.filter(({end})=>!whole||localDate(Date.parse(end),zone)===addDays(date,periods*service.rental!.periodMinutes/1440));
      expect({...about,times:at(date).map(minute=>[Math.floor(minute/60),minute%60].map(part=>String(part).padStart(2,'0')).join(':'))}).toEqual({...about,times:times(offered)});
      starts+=offered.length;
    }
  }
  // Enough of them that agreeing means something.
  expect(starts).toBeGreaterThan(100);
},30000);
