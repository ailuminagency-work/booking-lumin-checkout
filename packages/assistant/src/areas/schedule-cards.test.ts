import {describe,expect,it} from 'vitest';
import type {BusinessType} from '@lumin/contracts';
import {blockersOf} from '../plan';
import {PracticeBusiness} from '../testing/business';
import {PracticeConversation} from '../testing/conversation';
import {newBusiness} from '../testing/samples';
import {addDays,toInstant,toLocal} from '../time';
import {bookings} from './bookings';
import {catalog} from './catalog';
import {schedule} from './schedule';

/**
 * What a card about hours, rules, units, services or maintenance says about start times has to be true, whole and still so when the
 * owner approves it. Nothing that has no effect on it makes the owner decide again.
 */

const CAR={make:'Kia',model:'Rio',year:2024,plate:'A-1',odometer:100,maintenanceNote:''},ALL=[0,1,2,3,4,5,6];
const EVERY=(hours:string)=>Object.fromEntries(['monday','tuesday','wednesday','thursday','friday','saturday','sunday'].map(day=>[day,hours]));
/** One business that is open every day from nine to five. It is Thursday, December 24, 2026, 9:00 AM in New York. */
class Desk {
  readonly business:PracticeBusiness;readonly talk:PracticeConversation;
  constructor(type:BusinessType='TOURS_EXPERIENCES',days=ALL){
    this.business=new PracticeBusiness(type);
    Object.assign(this.business.answers,newBusiness(type).answers);
    this.talk=new PracticeConversation(this.business,[schedule,catalog,bookings]);
    this.business.openWeekdays();
    this.hoursOf(null).windows=days.map(weekday=>({weekday,startMinute:540,endMinute:1020}));
  }
  /** The booking rules of a service, with an hour of notice and a start every hour unless others are given. */
  rules(service:string,over:object={},hours:object={}){
    this.business.state.calendar.schedules.push({scope:'service',targetId:service,windows:[],special:[],
      policy:{leadTimeMinutes:60,horizonDays:60,slotIntervalMinutes:60,capacity:1,prepMinutes:0,cleanupMinutes:0,travelMinutes:0,...over},...hours} as never);
  }
  hoursOf(target:string|null){return this.business.state.calendar.schedules.find(item=>item.targetId===target)!;}
  /** Private charters that can take any of these yachts. */
  yachts(count:number,...lengths:number[]){
    const categoryId=this.business.addCategory('Yachts'),units=Array.from({length:count},(_,index)=>this.business.addUnit({name:'Yacht '+(index+1),kind:'vessel',categoryId}));
    const charters=lengths.map((durationMinutes,index)=>this.business.addService({name:index?'Long charter':'Private charter',mode:'EXCLUSIVE_RESOURCE_SLOT',durationMinutes,categoryId}));
    for(const charter of charters)this.rules(charter);
    return {units,charters};
  }
  /** A shared tour with a boat of its own. */
  tour(name:string,durationMinutes=120){
    const tour=this.business.addService({name,mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes,resourceId:this.business.addUnit({name:name+' boat',kind:'vessel',mode:'pooled',capacity:12})});
    this.rules(tour);
    return tour;
  }
  at(local:string){return toInstant(local,this.business.state.settings.timezone)!;}
  repair(unit:string,from:string,to:string){return this.talk.use('propose_closure',{what:'units',unit_ids:[unit],kind:'maintenance',from,to});}
  /** Somebody puts it into maintenance by hand, for whole days. */
  byHand(unit:string,from:string,to:string){
    this.business.state.calendar.blocks.push({id:this.business.id(),scope:'resource',targetId:unit,kind:'maintenance',start:this.at(from+'T00:00'),end:this.at(addDays(to,1)+'T00:00'),label:'Repair'});
  }
  approve(number=this.talk.proposals.length){return this.talk.approve(number);}
  async done(result:Promise<{failed:boolean}>){
    expect(await result).toMatchObject({failed:false});
    expect(await this.approve()).toMatchObject({outcome:'applied'});
  }
  /** What a card says about these. */
  said(name:string,number=this.talk.proposals.length){
    const {consequences,warnings}=this.talk.proposal(number).card;
    return [...consequences,...warnings].filter(line=>line.includes('"'+name+'"'));
  }
  /** What the server offers on one day. */
  async starts(service:string,date:string,periods=1){
    const {departures,read}=this.business.port().calendar!,calendar=await read(date,7);
    return departures(calendar,{serviceId:service,date,quantity:1,periods}).map(proof=>toLocal(proof.start,calendar.timezone).slice(11)).join(' ');
  }
}
/** A business with one yacht and one charter. */
function yacht(minutes=120,rules:object={}){
  const desk=new Desk(),{units:[boat],charters:[charter]}=desk.yachts(1,minutes);
  Object.assign(desk.hoursOf(charter!).policy!,rules);
  return {desk,boat:boat!,charter:charter!};
}

describe('a card about a rental with very many lengths',()=>{
  it.each([
    ['whose own hours are longer than those of the business','service'],['whose vans are only there for a part of the day','units'],
  ])('%s does not hold up anybody else',async(_,own)=>{
    const desk=new Desk('VEHICLE_RENTAL'),{business}=desk,locationId=business.addLocation(),categoryId=business.addCategory('Vans'),day=(startMinute:number,endMinute:number)=>ALL.map(weekday=>({weekday,startMinute,endMinute}));
    const vans=[1,2,3].map(n=>business.addUnit({name:'Van '+n,kind:'vehicle',vehicle:{...CAR,plate:'V-'+n},locationId,categoryId}));
    const van=business.addService({name:'Van',mode:'DATE_RANGE_RESOURCE',locationId,categoryId,durationMinutes:60,rental:{periodMinutes:60,minPeriods:2,maxPeriods:720,depositAmount:0}});
    desk.rules(van,{},own==='service'?{windows:day(480,1080)}:{});
    if(own==='units')for(const targetId of vans)business.state.calendar.schedules.push({scope:'resource',targetId,policy:null,special:[],windows:day(600,960)});
    desk.byHand(vans[0]!,'2027-01-04','2027-01-04');
    // The longest time in which nobody else had a turn. It was 13 seconds, and is below a tenth of one. All of it takes one or two.
    const began=performance.now();
    let last=began,longest=0,running=true;
    const tick=()=>{const now=performance.now();longest=Math.max(longest,now-last);last=now;if(running)setImmediate(tick);};
    setImmediate(tick);
    await desk.done(desk.talk.use('propose_service_changes',{changes:[{service_id:van,rental:{minimum:3}}]}));
    await desk.done(desk.talk.use('propose_unit_changes',{changes:[{unit_id:vans[1],turnaround_minutes:60}]}));
    running=false;
    expect(longest).toBeLessThan(1500);
    expect(performance.now()-began).toBeLessThan(12000);
    expect((await desk.starts(van,'2027-01-05',3)).split(' ')).toHaveLength(own==='service'?6:4);
  },60000);
});

describe('an approval',()=>{
  it('is not refused because time has passed, however long the notice is',async()=>{
    const {desk,charter}=yacht(120,{leadTimeMinutes:2880});
    desk.hoursOf(null).special.push({date:'2026-12-27',startMinute:540,endMinute:840});
    await desk.talk.use('propose_service_changes',{changes:[{service_id:charter,duration_minutes:180}]});
    expect(desk.said('Private charter')).toContainEqual(expect.stringContaining('Dec 27'));
    desk.business.now='2026-12-25T14:00:00.000Z';
    expect(await desk.approve()).toMatchObject({outcome:'applied'});
  });
  it('is not refused because a closure that the card speaks about is over',async()=>{
    const {desk,charter}=yacht();
    await desk.done(desk.talk.use('propose_closure',{what:'business',from:'2026-12-28T13:00',to:'2026-12-28T17:00',label:'Staff meeting'}));
    await desk.talk.use('propose_hours',{for:'services',service_ids:[charter],cleanup_minutes:60});
    desk.business.now='2026-12-29T14:00:00.000Z';
    expect(await desk.approve()).toMatchObject({outcome:'applied'});
  });
  it('is not refused for something that the card does not say: start times that a shorter service gains',async()=>{
    const {desk,charter}=yacht();
    await desk.talk.use('propose_service_changes',{changes:[{service_id:charter,duration_minutes:60}]});
    expect(desk.said('Private charter')).toEqual([]);
    desk.hoursOf(null).windows.find(({weekday})=>weekday===5)!.endMinute=1080;
    expect(await desk.approve()).toMatchObject({outcome:'applied'});
  });
  it('is not refused because of another service that the card does not name',async()=>{
    const desk=new Desk(),cruise=desk.tour('Harbour cruise');
    desk.hoursOf(null).windows=ALL.map(weekday=>({weekday,startMinute:0,endMinute:1440}));
    await desk.talk.use('propose_hours',{for:'business',days:{sunday:'closed'}});
    expect(desk.said('Harbour cruise')).toEqual(['"Harbour cruise" can then no longer start on Saturdays at 11:00 PM, because it would not fit into these hours.']);
    desk.tour('Reef trip');
    expect(await desk.approve()).toMatchObject({outcome:'applied'});
    expect((await desk.starts(cruise,'2026-12-26')).slice(-5)).toBe('22:00');
  });
  it('is refused when a service loses other start times than its card says',async()=>{
    const {desk,charter}=yacht(),windows=()=>desk.hoursOf(null).windows;
    const longer=()=>desk.talk.use('propose_service_changes',{changes:[{service_id:charter,duration_minutes:180}]});
    await longer();
    expect(desk.said('Private charter')).toEqual(['"Private charter" can then no longer start at 3:00 PM, because it would not fit into its hours.']);
    for(const window of windows())window.endMinute=840;
    expect(await desk.approve()).toMatchObject({outcome:'stale'});
    // Nobody could book it any more, and the card does not say so.
    await longer();
    for(const window of windows())window.endMinute=700;
    expect(await desk.approve()).toMatchObject({outcome:'stale'});
  });
  it('is refused when a unit takes other start times than its card says, and only then',async()=>{
    const {desk,boat,charter}=yacht(),slower=(turnaround_minutes:number)=>desk.talk.use('propose_unit_changes',{changes:[{unit_id:boat,turnaround_minutes}]});
    await slower(90);
    expect(desk.said('Private charter')).toEqual(['"Private charter" can then no longer start at 2:00 PM and 3:00 PM, because it would not fit into its hours.']);
    for(const window of desk.hoursOf(null).windows)window.endMinute=840;
    expect(await desk.approve()).toMatchObject({outcome:'stale'});
    await slower(90);
    expect(desk.said('Private charter')).toEqual(['"Private charter" can then no longer start at 11:00 AM and 12:00 PM, because it would not fit into its hours.']);
    // The business opens an hour longer in the morning, which does not touch what the card says.
    for(const window of desk.hoursOf(null).windows)window.startMinute=480;
    expect(await desk.approve()).toMatchObject({outcome:'applied'});
    expect(await desk.starts(charter,'2026-12-28')).toBe('08:00 09:00 10:00');
  });
  it('is refused when a unit is the last one by now, and its card does not say so',async()=>{
    const desk=new Desk(),{units:[one,two],charters:[charter]}=desk.yachts(2,120);
    await desk.talk.use('propose_unit_changes',{changes:[{unit_id:one,active:false}]});
    expect(desk.said('Private charter')).toEqual([]);
    desk.business.state.inventory.resources.find(({id})=>id===two)!.maintenance=true;
    expect(await desk.approve()).toMatchObject({outcome:'stale'});
    desk.business.state.inventory.resources.find(({id})=>id===two)!.maintenance=false;
    await desk.done(desk.talk.use('propose_unit_changes',{changes:[{unit_id:one,active:false}]}));
    expect(await desk.starts(charter!,'2026-12-28')).toBe('09:00 10:00 11:00 12:00 13:00 14:00 15:00');
  });
  it('of a maintenance is refused when nobody can take over by now, or somebody can again',async()=>{
    const desk=new Desk(),{units:[one,two],charters:[charter]}=desk.yachts(2,120),week=()=>desk.repair(one!,'2027-01-04','2027-01-08');
    await week();
    expect(desk.said('Private charter')).toEqual([]);
    desk.byHand(two!,'2027-01-04','2027-01-08');
    expect(await desk.approve()).toMatchObject({outcome:'stale'});
    await week();
    expect(desk.said('Private charter')).toEqual(['"Private charter" cannot be booked then, because "Yacht 2" cannot take it either.']);
    desk.business.state.calendar.blocks=[];
    expect(await desk.approve()).toMatchObject({outcome:'stale'});
    // What is closed at another time, and other hours on these days, make no difference to what it says.
    await week();
    desk.byHand(two!,'2027-01-11','2027-01-15');
    desk.hoursOf(null).windows.find(({weekday})=>weekday===3)!.endMinute=900;
    expect(await desk.approve()).toMatchObject({outcome:'applied'});
    expect(await desk.starts(charter!,'2027-01-06')).toBe('09:00 10:00 11:00 12:00 13:00');
  });
  it('of a maintenance that has begun is possible until it is over',async()=>{
    const desk=new Desk(),{units:[one,two]}=desk.yachts(2,120);
    desk.byHand(two!,'2026-12-20','2026-12-25');
    await desk.repair(one!,'2026-12-24','2026-12-27');
    expect(desk.said('Private charter')).toEqual([expect.stringContaining('on Thu, Dec 24, 2026 and Fri, Dec 25, 2026')]);
    desk.business.now='2026-12-26T14:00:00.000Z';
    expect(await desk.approve()).toMatchObject({outcome:'applied'});
  });
});

describe('a card that counts on a maintenance which only waits',()=>{
  it('waits for it',async()=>{
    const desk=new Desk(),{units:[one,two],charters:[charter]}=desk.yachts(2,120);
    await desk.repair(two!,'2027-01-04','2027-01-08');
    await desk.talk.use('propose_hours',{for:'units',unit_ids:[one],days:EVERY('12:00-17:00')});
    expect(desk.said('Private charter')).toEqual([expect.stringContaining('on Mon, Jan 4, 2027 to Fri, Jan 8, 2027')]);
    expect(blockersOf(desk.talk.proposal(2),desk.talk.proposals).map(({number})=>number)).toEqual([1]);
    expect(await desk.approve(2)).toMatchObject({outcome:'blocked'});
    await desk.approve(1);
    expect(await desk.approve(2)).toMatchObject({outcome:'applied'});
    expect(await desk.starts(charter!,'2027-01-05')).toBe('12:00 13:00 14:00 15:00');
  });
  it('goes with it when the owner does not want it',async()=>{
    const desk=new Desk(),{units:[one,two],charters:[charter]}=desk.yachts(2,120);
    await desk.repair(one!,'2027-01-04','2027-01-08');
    await desk.repair(two!,'2027-01-04','2027-01-08');
    expect(desk.said('Private charter')).toEqual(['"Private charter" cannot be booked then, because "Yacht 1" cannot take it either.']);
    expect(await desk.approve(2)).toMatchObject({outcome:'blocked'});
    await desk.talk.reject(1);
    expect(desk.talk.proposal(2).status).toBe('withdrawn');
    expect(await desk.starts(charter!,'2027-01-05')).toBe('09:00 10:00 11:00 12:00 13:00 14:00 15:00');
  });
  it('waits for a closure of the whole business as well',async()=>{
    const {desk,charter}=yacht();
    await desk.talk.use('propose_closure',{what:'business',from:'2026-12-28T13:00',to:'2026-12-28T17:00',label:'Staff meeting'});
    await desk.talk.use('propose_hours',{for:'services',service_ids:[charter],cleanup_minutes:60});
    expect(desk.said('Private charter')).toContainEqual(expect.stringContaining('on Mon, Dec 28, 2026 at 11:00 AM'));
    expect(await desk.approve(2)).toMatchObject({outcome:'blocked'});
    await desk.talk.reject(1);
    expect(desk.talk.proposal(2).status).toBe('withdrawn');
    // The same for a card that changes the service itself.
    await desk.talk.use('propose_closure',{what:'business',from:'2026-12-28T13:00',to:'2026-12-28T17:00',label:'Staff meeting'});
    await desk.talk.use('propose_service_changes',{changes:[{service_id:charter,duration_minutes:180}]});
    expect(desk.said('Private charter')).toContainEqual(expect.stringContaining('on Mon, Dec 28, 2026 at 11:00 AM'));
    expect(await desk.approve(4)).toMatchObject({outcome:'blocked'});
    expect([await desk.approve(3),await desk.approve(4)]).toMatchObject([{outcome:'applied'},{outcome:'applied'}]);
    expect(await desk.starts(charter,'2026-12-28')).toBe('09:00 10:00');
  });
  it('waits for it as well when only the start times in its row count on it',async()=>{
    const {desk,boat,charter}=yacht();
    await desk.repair(boat,'2026-12-25T09:00','2026-12-25T11:00');
    await desk.talk.use('propose_hours',{for:'business',special_dates:{'2026-12-25':'09:00-14:00'}});
    expect(desk.talk.proposal(2).card.steps[0]!.changes.at(-1)).toMatchObject({before:'"Private charter" 11:00 AM, 12:00 PM, 1:00 PM, 2:00 PM, 3:00 PM',after:'"Private charter" 11:00 AM, 12:00 PM'});
    expect(await desk.approve(2)).toMatchObject({outcome:'blocked'});
    await desk.talk.reject(1);
    expect(desk.talk.proposal(2).status).toBe('withdrawn');
    expect(await desk.starts(charter,'2026-12-25')).toBe('09:00 10:00 11:00 12:00 13:00 14:00 15:00');
  });
  it('is the only one that waits: other cards can be approved in any order',async()=>{
    const desk=new Desk(),{units:[one,two],charters:[charter]}=desk.yachts(2,120);
    await desk.repair(one!,'2027-01-04','2027-01-08');
    await desk.repair(two!,'2027-02-01','2027-02-05');
    await desk.talk.use('propose_hours',{for:'services',service_ids:[charter],cleanup_minutes:60});
    await desk.talk.use('propose_service_changes',{changes:[{service_id:charter,price:'500'}]});
    expect(desk.talk.proposals.map(proposal=>blockersOf(proposal,desk.talk.proposals).map(({number})=>number))).toEqual([[],[],[],[]]);
    for(const number of [3,2,4,1])expect(await desk.approve(number)).toMatchObject({outcome:'applied'});
  });
});

describe('a card that was written while another one counted, which the owner then rejects',()=>{
  /** A harbour that is open day and night, with a long trip and a short one. */
  function harbour(){
    const desk=new Desk(),long=desk.tour('Island trip',480),short=desk.tour('Sunset tour'),boat=desk.business.state.inventory.resources[0]!.id;
    desk.hoursOf(null).windows=ALL.map(weekday=>({weekday,startMinute:0,endMinute:1440}));
    return {desk,long,short,boat};
  }
  const friday=(desk:Desk)=>desk.talk.use('propose_hours',{for:'business',days:{friday:'09:00-14:30'}});
  it('goes with it when it would then take away more than it says',async()=>{
    const {desk,boat}=harbour();
    await desk.talk.use('propose_hours',{for:'units',unit_ids:[boat],days:{thursday:'08:00-20:00'}});
    await friday(desk);
    // The long trip cannot leave on Thursday evening anyway, as long as the first card counts.
    expect(desk.said('Island trip')).toEqual([]);
    await desk.talk.reject(1);
    expect(desk.talk.proposal(2).status).toBe('withdrawn');
    await friday(desk);
    expect(desk.said('Island trip')).toEqual([expect.stringMatching(/ can then no longer start on Thursdays at 5:00 PM to 11:00 PM, every hour, because /)]);
  });
  it('goes with package dates, because of which it left a tour out',async()=>{
    const {desk,long}=harbour(),january=()=>desk.talk.use('propose_hours',{for:'business',special_dates:{'2027-01-15':'09:00-17:00'}});
    await desk.talk.use('propose_package_dates',{service_id:long,dates:{first_day:'2027-04-01',last_day:'2027-08-31'}});
    await january();
    expect(desk.said('Island trip')).toEqual([]);
    await desk.talk.reject(1);
    expect(desk.talk.proposal(2).status).toBe('withdrawn');
    await january();
    expect(desk.said('Island trip')).toEqual([expect.stringContaining(' on Thu, Jan 14, 2027 at 5:00 PM to 11:00 PM')]);
  });
  it('goes with new hours that made room for a longer trip',async()=>{
    const {desk,short}=harbour();
    await desk.talk.use('propose_hours',{for:'business',days:{sunday:'closed'}});
    await desk.talk.use('propose_service_changes',{changes:[{service_id:short,duration_minutes:240}]});
    await desk.talk.reject(1);
    // On Saturdays the trip could leave until 10 PM as long as the first card counts, and until midnight without it.
    expect(desk.talk.proposal(2).status).toBe('withdrawn');
  });
  it('stays when that one had nothing to do with it',async()=>{
    const {desk,long,short,boat}=harbour();
    await desk.talk.use('propose_service_changes',{changes:[{service_id:long,price:'500'}]});
    await desk.repair(boat,'2027-01-11','2027-01-13');
    await desk.talk.use('propose_package_dates',{service_id:short,dates:{first_day:'2026-12-24',last_day:'2027-12-31'}});
    await desk.talk.use('propose_service_changes',{changes:[{service_id:short,duration_minutes:60}]});
    await friday(desk);
    const states=()=>desk.talk.proposals.map(({status})=>status);
    for(const number of [1,2])await desk.talk.reject(number);
    expect(states()).toEqual(['rejected','rejected','waiting','waiting','waiting']);
    // The shorter tour is another matter: on Thursdays it could have left later.
    await desk.talk.reject(4);
    expect(states()).toEqual(['rejected','rejected','waiting','rejected','withdrawn']);
    await friday(desk);
    await desk.talk.reject(3);
    expect(desk.talk.proposal(6).status).toBe('waiting');
    expect(await desk.approve(6)).toMatchObject({outcome:'applied'});
  });
});

describe('a maintenance after which nobody can take over',()=>{
  it('names the start times of today, as far as they are still to come',async()=>{
    const desk=new Desk(),{units:[one,two],charters:[charter]}=desk.yachts(2,120);
    desk.byHand(two!,'2026-12-24','2026-12-26');
    expect(await desk.starts(charter!,'2026-12-24')).toBe('10:00 11:00 12:00 13:00 14:00 15:00');
    await desk.repair(one!,'2026-12-24T12:00','2026-12-24T17:00');
    expect(desk.said('Private charter')).toEqual(['"Private charter" can then no longer start on Thu, Dec 24, 2026 at 11:00 AM, 12:00 PM, 1:00 PM, 2:00 PM, 3:00 PM, because "Yacht 2" cannot take it either.']);
    await desk.talk.reject(1);
    // At half past ten nobody can book eleven o'clock any more, so that is not lost by it.
    desk.business.now='2026-12-24T15:30:00.000Z';
    await desk.repair(one!,'2026-12-24T12:00','2026-12-24T13:00');
    expect(desk.said('Private charter')).toEqual(['"Private charter" can then no longer start on Thu, Dec 24, 2026 at 12:00 PM, because "Yacht 2" cannot take it either.']);
    await desk.approve();
    expect(await desk.starts(charter!,'2026-12-24')).toBe('13:00 14:00 15:00');
    await desk.repair(one!,'2026-12-24T17:00','2026-12-24T18:00');
    expect(desk.said('Private charter')).toEqual([]);
  });
  it.each([['"Yacht 2" cannot take it either',2],['it has no other unit',1]])('names the day before, on which a trip of two days can no longer leave, because %s',async(why,count)=>{
    const desk=new Desk(),{units:[one,two],charters:[charter]}=desk.yachts(count,2880);
    desk.hoursOf(null).windows=ALL.map(weekday=>({weekday,startMinute:0,endMinute:1440}));
    desk.hoursOf(charter!).policy!.slotIntervalMinutes=1440;
    if(two)desk.byHand(two,'2027-01-01','2027-01-20');
    const week=async()=>Promise.all(['2027-01-04','2027-01-05','2027-01-06','2027-01-07'].map(date=>desk.starts(charter!,date)));
    expect(await week()).toEqual(['00:00','00:00','00:00','00:00']);
    await desk.repair(one!,'2027-01-06','2027-01-06');
    expect(desk.said('Private charter')).toEqual(['"Private charter" can then no longer start on Tue, Jan 5, 2027 and Wed, Jan 6, 2027, because '+why+'.']);
    await desk.approve();
    expect(await week()).toEqual(['00:00','','','00:00']);
  });
  it('says it in a few words when only its own days are touched',async()=>{
    const desk=new Desk(),{units:[one,two]}=desk.yachts(2,120,240);
    desk.byHand(two!,'2027-01-01','2027-03-31');
    await desk.repair(one!,'2027-01-04','2027-03-05');
    expect(desk.said('Long charter')).toEqual(['"Private charter" and "Long charter" cannot be booked then, because "Yacht 2" cannot take them either.']);
  });
});

describe('the reason on a card',()=>{
  it('is the new distance between start times where nothing else has changed, also for a rental',async()=>{
    const {desk,charter}=yacht(60);
    desk.hoursOf(null).windows.find(({weekday})=>weekday===6)!.endMinute=960;
    await desk.talk.use('propose_hours',{for:'services',service_ids:[charter],start_every_minutes:90});
    expect(desk.said('Private charter')).toEqual(['"Private charter" can then also start on Mondays, Tuesdays, Wednesdays, Thursdays, Saturdays and Sundays at 10:30 AM, 1:30 PM.',
      '"Private charter" can then no longer start on Mondays, Tuesdays, Wednesdays, Thursdays and Sundays at 10:00 AM, 11:00 AM, 1:00 PM, 2:00 PM, 4:00 PM '+
      'and on Saturdays at 10:00 AM, 11:00 AM, 1:00 PM, 2:00 PM, because it then starts every 1 hour 30 minutes, counted from the beginning of its hours.']);
    const rental=new Desk('VEHICLE_RENTAL'),{business}=rental,locationId=business.addLocation(),resourceId=business.addUnit({name:'Kia',kind:'vehicle',vehicle:CAR,locationId});
    const car=business.addService({name:'Kia rental',mode:'DATE_RANGE_RESOURCE',locationId,resourceId,durationMinutes:1440,rental:{periodMinutes:1440,minPeriods:1,maxPeriods:14,depositAmount:0}});
    rental.rules(car);
    rental.hoursOf(null).windows.find(({weekday})=>weekday===6)!.endMinute=780;
    await rental.talk.use('propose_hours',{for:'services',service_ids:[car],start_every_minutes:120});
    expect(rental.said('Kia rental').filter(line=>line.includes('no longer'))).toEqual([expect.stringMatching(/ for 1 day, because it can then be picked up every 2 hours, counted from the beginning of its hours\.$/)]);
  });
  it('is the hours where they count, and the distance only for the others',async()=>{
    const {desk,charter}=yacht(120);
    desk.hoursOf(null).windows.find(({weekday})=>weekday===6)!.endMinute=960;
    await desk.talk.use('propose_hours',{for:'services',service_ids:[charter],start_every_minutes:120,cleanup_minutes:60});
    const said=desk.said('Private charter').filter(line=>line.includes('no longer'));
    expect(said).toEqual([
      '"Private charter" can then no longer start on Mondays, Tuesdays, Wednesdays, Thursdays and Sundays at 3:00 PM and on Saturdays at 2:00 PM, because it would not fit into its hours.',
      '"Private charter" can then no longer start on Mondays, Tuesdays, Wednesdays, Thursdays and Sundays at 10:00 AM, 12:00 PM, 2:00 PM and on Saturdays at 10:00 AM, 12:00 PM, because it then starts every 2 hours, counted from the beginning of its hours.']);
  });
});

describe('a card that changes several services or days',()=>{
  it('names every day on which a service changes, not only the first one',async()=>{
    const desk=new Desk(),{business}=desk,boat=business.addUnit({name:'Yacht',kind:'vessel',mode:'pooled',capacity:12});
    const [cruise,reef]=['Harbour cruise','Reef trip'].map(name=>business.addService({name,mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:120,resourceId:boat})) as [string,string];
    desk.rules(cruise);
    desk.rules(reef,{},{windows:[1,2,3].map(weekday=>({weekday,startMinute:540,endMinute:1020}))});
    await desk.talk.use('propose_hours',{for:'units',unit_ids:[boat],days:{friday:'09:00-13:00',monday:'09:00-13:00',tuesday:'09:00-15:00',wednesday:'12:00-17:00'}});
    const usual='9:00 AM to 3:00 PM, every hour';
    expect(desk.said('Reef trip')).toEqual([`"Reef trip" then starts on Mondays at 9:00 AM, 10:00 AM, 11:00 AM instead of ${usual}.`,
      `"Reef trip" then starts on Tuesdays at 9:00 AM, 10:00 AM, 11:00 AM, 12:00 PM, 1:00 PM instead of ${usual}.`,`"Reef trip" then starts on Wednesdays at 12:00 PM, 1:00 PM, 2:00 PM, 3:00 PM instead of ${usual}.`]);
  });
  it('names a weekday as well when the day in its row is not like the others, because something is closed on it',async()=>{
    const desk=new Desk(),long=desk.tour('Island trip',2880),boat=desk.business.state.inventory.resources[0]!.id;
    desk.hoursOf(null).windows=ALL.map(weekday=>({weekday,startMinute:0,endMinute:1440}));
    await desk.done(desk.repair(boat,'2026-12-26T08:30','2026-12-26T09:30'));
    await desk.talk.use('propose_hours',{for:'units',unit_ids:[boat],days:{saturday:'00:00-24:00',sunday:'closed'}});
    expect(desk.talk.proposal(2).card.steps[0]!.changes.at(-1)).toMatchObject({field:'Start times on Sat, Dec 26, 2026, as long as nothing is booked',before:'"Island trip" 10:00 AM to 11:00 PM, every hour',after:'"Island trip" none'});
    expect(desk.said('Island trip')).toContain('"Island trip" can then no longer start on Saturdays, because it would not fit into these hours.');
    await desk.approve();
    expect(await desk.starts(long,'2027-01-02')).toBe('');
  });
  it('names every service that its row only counts',async()=>{
    const desk=new Desk();
    for(const letter of 'ABCDEF')desk.tour('Trip '+letter,letter==='F'?60:120);
    await desk.talk.use('propose_hours',{for:'business',days:{friday:'09:00-13:00'}});
    expect(desk.talk.proposals[0]!.card.steps[0]!.changes.at(-1)!.after).toMatch(/; and 2 more services$/);
    expect(desk.said('Trip D')).toEqual([]);
    expect([...desk.said('Trip E'),...desk.said('Trip F')]).toEqual(['"Trip E" then starts on Fridays at 9:00 AM, 10:00 AM, 11:00 AM instead of 9:00 AM to 3:00 PM, every hour.',
      '"Trip F" then starts on Fridays at 9:00 AM, 10:00 AM, 11:00 AM, 12:00 PM instead of 9:00 AM to 4:00 PM, every hour.']);
  });
  it('says which one is meant when two have the same name',async()=>{
    const desk=new Desk(),first=desk.tour('Sunset tour'),second=desk.tour('Sunset tour',60);
    desk.hoursOf(null).windows.find(({weekday})=>weekday===6)!.endMinute=700;
    await desk.talk.use('propose_hours',{for:'services',service_ids:[first,second],cleanup_minutes:45});
    const [one,two]=desk.talk.proposals[0]!.card.steps.map(({target})=>/"(.*)"/.exec(target.name)![1]!);
    expect(one).not.toBe(two);
    expect(desk.said(one!)).toContain('"'+one+'" can then no longer start on Saturdays, because it would not fit into its hours.');
    expect(desk.said(two!)).toContainEqual(expect.stringContaining(' on Saturdays at 10:00 AM, because it would not fit into its hours.'));
    expect(desk.said('Sunset tour')).toEqual([]);
  });
  it('does not call start times regular that have gaps',async()=>{
    const {desk,charter}=yacht(60);
    desk.hoursOf(null).windows=ALL.map(weekday=>({weekday,startMinute:480,endMinute:weekday===6?960:1200}));
    await desk.talk.use('propose_hours',{for:'services',service_ids:[charter],start_every_minutes:180});
    expect(desk.said('Private charter')[0]).toContain(' Thursdays and Sundays at 9:00 AM, 10:00 AM, 12:00 PM, 1:00 PM, 3:00 PM, 4:00 PM, 6:00 PM, 7:00 PM and on Saturdays at ');
  });
});

describe('a hint',()=>{
  it('how others keep their hours can be followed when the same card closes a day',async()=>{
    const desk=new Desk('TOURS_EXPERIENCES',[1,2,3,4,5]),cruise=desk.tour('Harbour cruise'),night=desk.tour('Night sail');
    const {next}=await desk.talk.use('propose_hours',{for:'business',days:{saturday:'09:00-24:00',thursday:'closed'},service_ids:[night],departures:['20:00'],departure_days:['saturday']});
    const [,ids,days]=/right after: for: services, service_ids (\[.*?\]), days (\{.*?\})/.exec(String(next))!;
    expect(JSON.parse(ids!)).toEqual([cruise]);
    expect(JSON.parse(days!)).toEqual({...EVERY('09:00-17:00'),thursday:'closed',saturday:'closed',sunday:'closed'});
    await desk.approve();
    await desk.done(desk.talk.use('propose_hours',{for:'services',service_ids:JSON.parse(ids!),days:JSON.parse(days!)}));
    expect(await Promise.all(['2026-12-30','2026-12-31','2027-01-02'].map(date=>desk.starts(cruise,date)))).toEqual(['09:00 10:00 11:00 12:00 13:00 14:00 15:00','','']);
  });
});
