import type {Pool} from 'pg';
import {describe,it,expect,vi} from 'vitest';
import type {SaveOwnerCalendar} from '@lumin/contracts';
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
