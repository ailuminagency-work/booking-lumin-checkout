import type {Pool} from 'pg';
import {describe,it,expect,vi} from 'vitest';
import {toInventoryService,tourDateClosures,type SaveOwnerCalendar,type CalendarBlock} from '@lumin/contracts';
import {createOwnerCalendarApi} from './owner-calendar';

const id=(n:number)=>'32000000-0000-4000-8000-'+String(n).padStart(12,'0');
const owner=id(1),tenant=id(2),date='2031-10-05';
const inventory={tenantId:tenant,businessType:'HOUSEKEEPING',currency:'USD',
  revision:0,lastMutationId:null,lastObjectId:null,locations:[],categories:[],resources:[],services:[]};
const request:SaveOwnerCalendar={
  revision:0,inventoryRevision:0,timezone:'UTC',idempotencyKey:'calendar-attempt-001',action:'schedule',
  schedule:{scope:'business',targetId:null,windows:[{weekday:0,startMinute:540,endMinute:780}],special:[],policy:null},
};
const receipt={tenantId:tenant,timezone:'UTC',inventory,revision:1,lastMutationId:request.idempotencyKey,
  defaults:null,schedules:[request.schedule],blocks:[],date,days:1,now:'2031-10-05T09:00:00.000Z',events:[]};
function fixture(state:unknown){
  const release=vi.fn();
  const query=vi.fn(async(sql:string)=>{
    if(!sql.startsWith('select public.owner_calendar'))return {rows:[]};
    if(state instanceof Error)throw state;
    return {rows:[{state}]};
  });
  const connect=vi.fn(async()=>({query,release}));
  const api=createOwnerCalendarApi({connect} as unknown as Pool);
  return {api,query,connect,release};
}

describe('owner calendar authority and reconciliation',()=>{
  const serviceId=id(3),resourceId=id(4);
  const settings={mode:'SCHEDULED_CAPACITY' as const,active:true,capacity:6,locationId:null,categoryId:null,
    turnaroundMinutes:0,detailing:null};
  const projected=toInventoryService({...settings,id:serviceId,name:'Autumn cruise',description:'',durationMinutes:2880,
    resourceId,questions:[],addons:[],price:10000,taxRateBp:0,rental:null},tenant,'USD')!;
  const raw={...receipt,inventory:{...inventory,revision:2,lastMutationId:id(6),lastObjectId:serviceId,businessType:'TOURS_EXPERIENCES',
    resources:[{id:resourceId,active:true,maintenance:false,turnaroundMinutes:0,capacity:6,locationId:null,
      categoryId:null,kind:'vessel',mode:'pooled',name:'Boat',vehicle:null}],
    services:[{resourceId,settings,service:{...projected,active:false}}]}};
  const next={start:'2031-10-06T00:00:00.000Z',end:'2031-10-12T00:00:00.000Z'};
  const change:Extract<SaveOwnerCalendar,{action:'schedule'}>={...request,revision:1,inventoryRevision:2,idempotencyKey:id(7),
    schedule:{scope:'service',targetId:serviceId,windows:[],special:[],policy:{capacity:6,leadTimeMinutes:10,
      horizonDays:30,slotIntervalMinutes:60,prepMinutes:0,cleanupMinutes:0,travelMinutes:0}},
    tourDates:{previous:null,next}};
  const limits=tourDateClosures(serviceId,next).map((b,i)=>({...b,id:id(10+i)}));
  const final={...raw,blocks:limits,revision:4,lastMutationId:change.idempotencyKey,schedules:[request.schedule,change.schedule]};
  function writes(error?:Error,existing=false){
    let blocks:CalendarBlock[]=existing?[...limits]:[];
    const query=vi.fn(async(sql:string,args?:unknown[])=>{
      if(!sql.startsWith('select public.owner_calendar'))return {rows:[]};
      const write=args?.[4]?JSON.parse(String(args[4])) as SaveOwnerCalendar:null;
      if(!write)return {rows:[{state:existing?final:raw}]};
      if(write.action==='block'&&write.revision===2&&error)throw error;
      if(write.action==='remove')blocks=blocks.filter(b=>b.id!==write.blockId);
      if(write.action==='block')blocks=[...blocks,{...write.block,id:id(write.revision+9)}];
      return {rows:[{state:{...raw,schedules:final.schedules,blocks,revision:write.revision+1,lastMutationId:write.idempotencyKey}}]};
    });
    const api=createOwnerCalendarApi({connect:async()=>({query,release:vi.fn()})} as unknown as Pool);
    return {query,api};
  }
  it('commits both package closures and the schedule in sequence and replays only the final receipt',async()=>{
    const {api,query}=writes();
    expect((await api.write(owner,tenant,change,date,1)).blocks).toEqual(limits);
    const mutations=query.mock.calls.flatMap(([,args])=>args?.[4]?[JSON.parse(String(args[4]))]:[]);
    expect(mutations).toMatchObject([{action:'block',revision:1},{action:'block',revision:2},
      {action:'schedule',revision:3,tourDates:change.tourDates,idempotencyKey:change.idempotencyKey}]);
    expect(query).toHaveBeenLastCalledWith('commit');
    const replay=fixture(final);
    await replay.api.write(owner,tenant,change,date,1);
    expect(replay.query.mock.calls.filter(([s])=>s.startsWith('select public.owner_calendar'))).toHaveLength(2);
  });
  it('replaces an exact pair atomically or clears it without changing other packages',async()=>{
    const previous:[string,string]=[limits[0]!.id,limits[1]!.id];
    const edit={...change,revision:4,idempotencyKey:id(8)};
    const later={...next,end:'2031-10-13T00:00:00.000Z'};
    const updated=await writes(undefined,true).api.write(owner,tenant,{...edit,tourDates:{previous,next:later}},date,1);
    expect(updated.revision).toBe(9);
    expect(updated.blocks.map(b=>b.start)).toContain(later.end);
    const cleared=await writes(undefined,true).api.write(owner,tenant,{...edit,tourDates:{previous,next:null}},date,1);
    expect(cleared).toMatchObject({revision:7,blocks:[]});
    await expect(writes(undefined,true).api.write(owner,tenant,{...edit,tourDates:{previous:[id(9),id(11)],next:null}},
      date,1)).rejects.toMatchObject({code:'CONFLICT'});
    await expect(writes().api.write(owner,tenant,{...change,tourDates:{previous:null,next:{...next,end:'2031-10-07T00:00:00Z'}}},
      date,1)).rejects.toMatchObject({code:'INVALID_REQUEST'});
  });
  it('rolls back a conflicting second closure and protects each bound from independent removal',async()=>{
    const {api,query}=writes(Object.assign(new Error('busy'),{code:'40001'}));
    await expect(api.write(owner,tenant,change,date,1)).rejects.toMatchObject({code:'CONFLICT'});
    expect(query).toHaveBeenLastCalledWith('rollback');
    await expect(fixture(final).api.write(owner,tenant,{action:'remove',blockId:limits[0]!.id,timezone:'UTC',
      revision:4,inventoryRevision:2,idempotencyKey:id(8)},date,1)).rejects.toMatchObject({code:'INVALID_REQUEST'});
    await expect(fixture({...final,blocks:limits.slice(1)}).api.write(owner,tenant,change,date,1)).rejects.toMatchObject({code:'CONFLICT'});
  });
  it('sends only verified scope and normalized mutations',async()=>{
    const {api,query}=fixture(receipt);
    expect(await api.write(owner,tenant,request,date,1)).toEqual(receipt);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('public.owner_calendar'),
      [owner,tenant,date,1,expect.any(String),null]);
    expect(query).toHaveBeenLastCalledWith('commit');
  });
  it('rejects unknown properties, invalid times and untrusted inventory revisions',async()=>{
    const {api,connect}=fixture(receipt);
    for(const invalid of [
      {...request,actor:owner},{...request,inventoryRevision:-1},
      {...request,schedule:{...request.schedule,windows:[{weekday:2,startMinute:12,endMinute:12}]}},
    ]){
      await expect(api.write(owner,tenant,invalid as SaveOwnerCalendar,date,1)).rejects.toMatchObject({code:'INVALID_REQUEST'});
    }
    expect(connect).not.toHaveBeenCalled();
  });
  it.each([
    {...receipt,tenantId:id(9)},
    {...receipt,timezone:'Europe/Berlin'},
    {...receipt,revision:2},
    {...receipt,lastMutationId:'other-operation-12345'},
    {...receipt,date:'2031-10-04'},
    {...receipt,days:7},
    {...receipt,inventory:{...inventory,tenantId:id(8)}},
    {...receipt,schedules:[{...request.schedule,windows:[]}]},
  ])('rolls back on conflicting authoritative readback %#',async state=>{
    const {api,query,release}=fixture(state);
    await expect(api.write(owner,tenant,request,date,1)).rejects.toMatchObject({code:'INTERNAL_ERROR'});
    expect(query).toHaveBeenLastCalledWith('rollback');
    expect(release).toHaveBeenCalledOnce();
  });
  it('does not issue a second mutation after an unknown response',async()=>{
    const {api,query,connect}=fixture(new Error('synthetic-sensitive-provider-detail'));
    await expect(api.write(owner,tenant,request,date,1)).rejects.toThrow('INTERNAL_ERROR');
    expect(connect).toHaveBeenCalledOnce();
    expect(query).toHaveBeenLastCalledWith('rollback');
  });
});
