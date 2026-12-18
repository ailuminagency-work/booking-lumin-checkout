import {describe,it,expect} from 'vitest';
import {CalendarCheck,CalendarSchedule,SaveOwnerCalendar} from './owner-calendar';

const id='d507b3d2-ee39-4b24-87ae-b8e40cce29be';
const policy={leadTimeMinutes:15,horizonDays:7,slotIntervalMinutes:15,capacity:1,prepMinutes:15,cleanupMinutes:15,travelMinutes:0};
const schedule={scope:'service',targetId:id,windows:[],special:[],policy};
const start='2027-06-09T09:30:00-04:00';
const end='2027-06-09T17:00:00-04:00';
const block={scope:'resource',kind:'maintenance',targetId:id,start,end,label:'Maintenance'};
const request={revision:0,inventoryRevision:0,idempotencyKey:'test-calendar-change-0001',timezone:'America/Aruba',action:'block',block};

describe('availability input invariants',()=>{
  it('represents zero availability with closed days, never an invalid capacity',()=>{
    expect(CalendarSchedule.parse({...schedule,scope:'business',targetId:null,policy:null}).windows).toEqual([]);
    expect(CalendarSchedule.safeParse({...schedule,policy:{...policy,capacity:0}}).success).toBe(false);
    expect(CalendarSchedule.parse(schedule).policy?.capacity).toBe(1);
    expect(CalendarSchedule.parse({...schedule,policy:{...policy,capacity:20}}).policy?.capacity).toBe(20);
  });
  it.each([{leadTimeMinutes:10080},{slotIntervalMinutes:4},{prepMinutes:-1},{travelMinutes:10081},
    {capacity:1.5},{cleanupMinutes:-1},{horizonDays:366}])('rejects malformed policy %#',patch=>{
      expect(CalendarSchedule.safeParse({...schedule,policy:{...policy,...patch}}).success).toBe(false);
    });
  it('normalizes explicit offsets and excludes invalid scopes and empty blocks',()=>{
    expect(SaveOwnerCalendar.parse(request)).toMatchObject({block:{start:'2027-06-09T13:30:00.000Z'}});
    for(const patch of [{end:start},{start:end},{targetId:null},{kind:'closure'},{scope:'service'},{label:' '},
      {start:'2027-06-09T09:30:00'},{start:'2027-06-09T09:30:00.000001Z'}]){
      expect(SaveOwnerCalendar.safeParse({...request,block:{...block,...patch}}).success).toBe(false);
    }
  });
  it('never accepts browser-supplied occupancy or authority on a check',()=>{
    const check={serviceId:id,periods:1,quantity:1,start,resourceId:null};
    expect(CalendarCheck.safeParse(check).success).toBe(true);
    for(const patch of [{capacity:20},{remaining:1},{now:start},{end},{tenantId:id},{quantity:0},{periods:0},{role:'BUSINESS_OWNER'}]){
      expect(CalendarCheck.safeParse({...check,...patch}).success).toBe(false);
    }
  });
});
