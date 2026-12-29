import {describe,expect,it,vi} from 'vitest';
import {OwnerCalendar,tourDateClosures,type SaveOwnerCalendar} from '@lumin/contracts';
import {createSettingsClient} from './settings';

const tenantId='2b80e3b7-de4e-4eed-9629-65a724e9604c';
const id='ceb91d8c-4408-43bf-9fcf-604b0159c427';
const key='calendar-mutation-key-001';
const inventory={tenantId,businessType:'VEHICLE_RENTAL',currency:'USD',revision:0,lastMutationId:null,
  lastObjectId:null,categories:[],services:[],resources:[],locations:[]};
const change:SaveOwnerCalendar={revision:1,inventoryRevision:0,timezone:'America/Aruba',action:'schedule',
  idempotencyKey:key,schedule:{scope:'business',targetId:null,windows:[{weekday:1,startMinute:540,endMinute:960}],special:[],policy:null}};
const state={tenantId,inventory,revision:2,lastMutationId:key,timezone:change.timezone,schedules:[change.schedule],
  date:'2027-06-10',days:1,now:'2027-06-10T10:00:00.000Z',defaults:null,blocks:[],events:[]};
const response=(data:unknown,status=200)=>new Response(JSON.stringify({ok:status===200,data}),{status});
function fixture(...answers:(Response|Error|(()=>Response))[]){
  const actor={generation:1,token:'test'};
  const invalidate=vi.fn();
  const transport=vi.fn(async(_url:RequestInfo|URL,_init?:RequestInit)=>{
    const result=answers.shift();
    if(!result||result instanceof Error)throw result??Error('Unexpected fetch');
    return typeof result==='function'?result():result;
  });
  const settings=createSettingsClient('https://api.invalid',transport,()=>({...actor}),invalidate);
  return {settings,transport,actor,invalidate};
}

describe('calendar proof and configuration reads',()=>{
  it.each([new Error('ack lost'),response(state),response({},503)])('reconciles once, never retries the write %#',async ack=>{
    const {settings,transport}=fixture(ack,response(state));
    expect(await settings.saveCalendar(tenantId,change)).toEqual(state);
    expect(transport.mock.calls.map(([,init])=>[init?.method,init?.cache])).toEqual([['POST','no-store'],['GET','no-store']]);
  });
  it.each([{revision:1},{revision:3},{lastMutationId:key+'1'},{tenantId:id},{inventory:{...inventory,tenantId:id}},
    {timezone:'UTC'},{schedules:[]},{schedules:[{...change.schedule,windows:[]}]},{days:7},{unexpected:true}])(
    'withholds save success on different authoritative state %#',async patch=>{
      const {settings}=fixture(response(state),response({...state,...patch}));
      await expect(settings.saveCalendar(tenantId,change)).rejects.toThrow();
    });
  it.each([[400,'invalid'],[401,'session'],[403,'forbidden'],[409,'stale'],[422,'unsupported']] as const)(
    'handles rejected writes %i',async (status,kind)=>{
      const {settings,transport,invalidate}=fixture(response({},status));
      await expect(settings.saveCalendar(tenantId,change)).rejects.toMatchObject({kind});
      expect(transport).toHaveBeenCalledTimes(1);
      expect(invalidate).toHaveBeenCalledTimes(status===401?1:0);
    });
  it('requires the schedule and both package date limits on a fresh read',async()=>{
    const next={start:'2027-06-11T04:00:00.000Z',end:'2027-06-15T04:00:00.000Z'};
    const schedule={scope:'service' as const,targetId:id,windows:[],special:[],policy:{capacity:4,leadTimeMinutes:0,
      horizonDays:30,slotIntervalMinutes:60,prepMinutes:0,cleanupMinutes:0,travelMinutes:0}};
    const input={...change,schedule,tourDates:{previous:null,next}};
    const blocks=tourDateClosures(id,next).map((b,i)=>({...b,id:id.slice(0,-1)+i}));
    const stored={...state,revision:4,schedules:[schedule],blocks,inventory:{...inventory,businessType:'TOURS_EXPERIENCES',services:[{
      id,name:'Island weekend',description:'',mode:'SCHEDULED_CAPACITY',active:false,durationMinutes:2880,
      resourceId:null,price:8000,capacity:4,taxRateBp:0,turnaroundMinutes:0,locationId:null,categoryId:null,
      questions:[],addons:[],detailing:null,rental:null,
    }]}};
    await expect(fixture(response(stored),response(stored)).settings.saveCalendar(tenantId,input)).resolves.toEqual(stored);
    for(const invalid of [{blocks:blocks.slice(0,1)},{revision:3},{blocks:[]}]){
      await expect(fixture(response(stored),response({...stored,...invalid})).settings.saveCalendar(tenantId,input)).rejects.toThrow();
    }
  });
  it('does not make the fresh read under another session',async()=>{
    const {settings,actor,transport}=fixture(()=>{actor.generation++;return response(state);});
    await expect(settings.saveCalendar(tenantId,change)).rejects.toMatchObject({kind:'session'});
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it('rejects wrong dates, missing scope, duplicate weekdays and zero-length windows',async()=>{
    const {settings,transport}=fixture();
    await expect(settings.calendar(tenantId,'2027-02-29')).rejects.toThrow();
    for(const patch of [{targetId:id},{scope:'service' as const},{windows:[...change.schedule.windows,...change.schedule.windows]},
      {special:[{date:state.date,startMinute:540,endMinute:540}]}]){
      await expect(settings.saveCalendar(tenantId,{...change,schedule:{...change.schedule,...patch}})).rejects.toThrow();
    }
    expect(transport).not.toHaveBeenCalled();
  });
  const query={serviceId:id,resourceId:tenantId,quantity:2,start:state.now,periods:1};
  const end='2027-06-10T11:00:00.000Z';
  const option={resourceId:tenantId,remaining:2,occupiedStart:state.now,occupiedEnd:end};
  const proof={tenantId,serviceId:id,quantity:2,start:state.now,end,options:[option],revision:2,periods:1,
    inventoryRevision:0,timezone:state.timezone};
  it('accepts a proof bound to the saved calendar',async()=>{
    const {settings}=fixture(response(proof));
    await expect(settings.checkCalendar(tenantId,query,OwnerCalendar.parse(state))).resolves.toEqual(proof);
  });
  it.each([{timezone:'UTC'},{revision:3},{inventoryRevision:1}])('requires fresh data on changed context %#',async patch=>{
    const {settings}=fixture(response({...proof,...patch}));
    await expect(settings.checkCalendar(tenantId,query,OwnerCalendar.parse(state))).rejects.toMatchObject({kind:'stale'});
  });
  it.each([{tenantId:id},{serviceId:tenantId},{start:end},{quantity:1},{periods:2},{options:[option,option]},
    {options:[{...option,resourceId:id}]},{options:[{...option,remaining:0}]},{options:[{...option,occupiedStart:end}]}])(
    'rejects unproven availability %#',async patch=>{
      const {settings}=fixture(response({...proof,...patch}));
      await expect(settings.checkCalendar(tenantId,query)).rejects.toThrow();
    });
});
