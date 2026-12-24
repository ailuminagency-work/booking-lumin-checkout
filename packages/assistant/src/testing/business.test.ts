import {expect,it} from 'vitest';
import {toInstant,toLocal} from '../time';
import {PracticeBusiness} from './business';

// It is Thursday, December 24, 2026, 9:00 AM in New York. Everybody is open from Monday to Friday, nine to five.
const zone='America/New_York',at=(local:string)=>toInstant(local,zone)!;

it('offers for a move only what the server would: around the other jobs, the days off and the notice',async()=>{
  const business=new PracticeBusiness('HOUSEKEEPING'),crew=business.addUnit({name:'Our team',mode:'pooled'}),service=business.addService({resourceId:crew});
  business.openWeekdays(service);
  const {schedules,blocks}=business.state.calendar,booking=business.addBooking(service,at('2026-12-31T14:00'));
  schedules[1]!.policy!.leadTimeMinutes=5*1440;
  blocks.push({id:business.id(),scope:'resource',targetId:crew,kind:'unavailable',label:'Day off',start:at('2026-12-30T00:00'),end:at('2026-12-31T00:00')});
  business.addBooking(service,at('2026-12-31T10:00'));
  const {preview}=business.port().operations!;
  const on=async(date:string)=>(await preview({action:'reschedule',bookingId:booking.id,revision:0,date})).options.map(option=>toLocal(option.start,zone).slice(11));
  expect([await on('2026-12-31'),await on('2026-12-30'),await on('2026-12-25')]).toEqual([['12:00','13:00','15:00'],[],[]]);
});
it('says of a rental that the return falls on a closed day, and looks at one unit when it is asked for one',async()=>{
  const business=new PracticeBusiness('VEHICLE_RENTAL'),locationId=business.addLocation(),categoryId=business.addCategory('Compact');
  const [first,second]=['A-1','A-2'].map(plate=>business.addUnit({name:plate,kind:'vehicle',locationId,categoryId,
    vehicle:{make:'Kia',model:'Picanto',year:2024,plate,odometer:1,maintenanceNote:''}}));
  const serviceId=business.addService({mode:'DATE_RANGE_RESOURCE',durationMinutes:1440,locationId,categoryId,rental:{periodMinutes:1440,minPeriods:1,maxPeriods:9,depositAmount:0}});
  business.openWeekdays(serviceId);
  business.addBooking(serviceId,at('2026-12-28T10:00'),{resourceId:first!,end:at('2026-12-29T10:00')});
  const calendar=await business.port().calendar!.read('2026-12-25',7);
  const why=(day:string,resourceId:string|null=null)=>business.port().calendar!.obstacle(calendar,{serviceId,start:at(day+'T10:00'),periods:1,quantity:1,resourceId});
  expect(why('2026-12-25')).toBe('It would come back on Sat, Dec 26, 2026, 10:00 AM. It is closed then.');
  expect(why('2026-12-26')).toBe('The business or this service is not open then.');
  expect([why('2026-12-28'),why('2026-12-28',second),why('2026-12-28',first)]).toEqual([null,null,'"A-1" is busy then.']);
});
