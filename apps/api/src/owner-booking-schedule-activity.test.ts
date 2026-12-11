import {once} from 'node:events';
import type {Pool} from 'pg';
import {afterEach,expect,it,vi} from 'vitest';
import {createFlowHttpServer} from './http';
import {createOwnerBookingScheduleActivityReader} from './owner-booking-schedule-activity';

const origin='https://owner.example.test';
const actor='82000000-0000-4000-8000-000000000001';
const tenantId='82000000-0000-4000-8000-000000000004';
const bookingId='82000000-0000-4000-8000-000000000010';
const event={revision:1,previousStart:'2026-12-11T10:00:00.000Z',newStart:'2026-12-11T12:00:00.000Z',recordedAt:'2026-12-10T12:00:00.000Z'};
const receipt={schemaVersion:1 as const,tenantId,bookingId,events:[event],hasOlderEvents:false};
const path='/api/bookings/schedule-activity?tenantId='+tenantId+'&bookingId='+bookingId;
const servers:ReturnType<typeof createFlowHttpServer>[]=[];
afterEach(async()=>{
 await Promise.all(servers.splice(0).map(server=>new Promise<void>((resolve,reject)=>{
  server.close(error=>error?reject(error):resolve());
  server.closeIdleConnections();
 })));
});

async function http(enabled=true){
 const read=vi.fn(async()=>receipt);
 const server=createFlowHttpServer({
  repository:{call:async()=>{throw Error('Unexpected RPC');}},
  ownerOrigins:[origin],customerOrigins:['https://checkout.example.test'],
  authenticateOwner:async token=>token==='synthetic-schedule-reader'?actor:null,
  ...(enabled?{ownerBookingScheduleActivity:read}:{}),
 });
 servers.push(server);
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 const request=(url=path,method='GET',requestOrigin=origin,token:string|null='synthetic-schedule-reader')=>
  fetch('http://127.0.0.1:'+(server.address() as {port:number}).port+url,
   {method,headers:{origin:requestOrigin,...(token?{authorization:'Bearer '+token}:{})}});
 return {read,request};
}

it('binds the authenticated owner and exact booking, and prevents caches from retaining the timeline',async()=>{
 const fixture=await http();
 const reply=await fixture.request();
 expect(reply.status).toBe(200);
 expect(reply.headers.get('cache-control')).toBe('no-store');
 expect(await reply.json()).toEqual({ok:true,data:receipt});
 expect(fixture.read).toHaveBeenCalledExactlyOnceWith(actor,tenantId,bookingId);
});

it('does not read when capability, method, origin, identity or query is invalid',async()=>{
 const disabled=await http(false),fixture=await http();
 expect((await disabled.request()).status).toBe(422);
 expect((await fixture.request(path,'POST')).status).toBe(400);
 expect((await fixture.request(path,'GET','https://checkout.example.test')).status).toBe(403);
 expect((await fixture.request(path,'GET',origin,null)).status).toBe(401);
 expect((await fixture.request(path+'&bookingId='+bookingId)).status).toBe(400);
 expect(fixture.read).not.toHaveBeenCalled();
});

it.each([
 {...receipt,tenantId:actor},
 {...receipt,events:[event,event]},
 {...receipt,events:[{...event,actorId:actor}]},
 {...receipt,hasOlderEvents:true},
])('does not expose invalid or out-of-scope repository data',async unsupported=>{
 const fixture=await http();
 fixture.read.mockResolvedValue(unsupported);
 const reply=await fixture.request();
 expect(reply.status).toBe(500);
 expect(await reply.json()).toEqual({ok:false,code:'INTERNAL_ERROR'});
});

function database(result:unknown=receipt,error?:string){
 const query=vi.fn(async (sql:string)=>{
  if(!sql.startsWith('select '))return {rows:[]};
  if(error)throw Object.assign(Error('private database detail'),{code:error});
  return {rows:[{result}]};
 });
 const release=vi.fn();
 return {query,release,read:createOwnerBookingScheduleActivityReader({connect:async()=>({query,release})} as unknown as Pool)};
}

it('only calls the scoped read routine and commits a validated projection',async()=>{
 const f=database();
 expect(await f.read(actor,tenantId,bookingId)).toEqual(receipt);
 expect(f.query).toHaveBeenCalledWith('select lumin.owner_booking_schedule_activity($1::uuid,$2::uuid,$3::uuid) as result',[actor,tenantId,bookingId]);
 expect(f.query).toHaveBeenLastCalledWith('commit');
 expect(f.release).toHaveBeenCalledExactlyOnceWith(false);
});

it.each([
 ['42501','FORBIDDEN'],['P0002','NOT_AVAILABLE'],['42883','UNSUPPORTED_CONFIG'],['42P01','UNSUPPORTED_CONFIG'],
])('redacts a failed private lookup and rolls it back (%s)',async(error,expected)=>{
 const f=database(receipt,error);
 await expect(f.read(actor,tenantId,bookingId)).rejects.toMatchObject({code:expected,message:expected});
 expect(f.query).toHaveBeenLastCalledWith('rollback');
 expect(f.release).toHaveBeenCalledExactlyOnceWith(false);
});
