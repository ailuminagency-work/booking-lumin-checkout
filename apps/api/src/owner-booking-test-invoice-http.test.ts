import {once} from 'node:events';
import {afterEach,expect,it,vi} from 'vitest';
import {createFlowHttpServer} from './http';
import type {BookingTestInvoiceView} from '@lumin/contracts';

const origin='https://owner.example.test';
const actor='82000000-0000-4000-8000-000000000001';
const tenantId='82000000-0000-4000-8000-000000000004';
const bookingId='82000000-0000-4000-8000-000000000010';
const path='/api/bookings/test-invoice?tenantId='+tenantId+'&bookingId='+bookingId;
const servers:ReturnType<typeof createFlowHttpServer>[]=[];
afterEach(async()=>{
  await Promise.all(servers.splice(0).map(server=>new Promise<void>((resolve,reject)=>{
    server.close(error=>error?reject(error):resolve());
    server.closeIdleConnections();
  })));
});
async function fixture(enabled=true){
  const inspect=vi.fn(async ():Promise<BookingTestInvoiceView>=>({status:'eligible',tenantId,bookingId}));
  const issue=vi.fn(async ():Promise<BookingTestInvoiceView>=>({status:'unavailable',tenantId,bookingId}));
  const server=createFlowHttpServer({
    ownerOrigins:[origin],customerOrigins:['https://customer.example.test'],
    authenticateOwner:async token => token==='synthetic-owner-test-invoice'?actor:null,
    repository:{call:async()=>{throw Error('Unexpected RPC');}},
    ...(enabled?{ownerBookingTestInvoice:{inspect,issue}}:{}),
  });
  servers.push(server);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const base='http://127.0.0.1:'+(server.address() as {port:number}).port;
  const request=(url=path,method='GET',body?:unknown,requestOrigin=origin,token:string|null='synthetic-owner-test-invoice')=>
    fetch(base+url,{method,redirect:'error',headers:{Origin:requestOrigin,...(token?{Authorization:'Bearer '+token}:{}),
      ...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {inspect,issue,request};
}
it('checks privately with no store and never issues on a GET',async()=>{
  const f=await fixture();
  const res=await f.request();
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(await res.json()).toEqual({ok:true,data:{status:'eligible',tenantId,bookingId}});
  expect(f.inspect).toHaveBeenCalledExactlyOnceWith(actor,tenantId,bookingId);
  expect(f.issue).not.toHaveBeenCalled();
});
it('requires empty intentional authenticated POST and never accepts client amounts',async()=>{
  const f=await fixture();
  expect((await f.request(path,'POST',{totalMinor:1})).status).toBe(400);
  expect((await f.request(path,'POST',{},'https://customer.example.test')).status).toBe(403);
  expect((await f.request(path,'POST',{},origin,null)).status).toBe(401);
  expect((await f.request(path+'&bookingId='+bookingId,'POST',{})).status).toBe(400);
  expect(f.issue).not.toHaveBeenCalled();
  const res=await f.request(path,'POST',{});
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ok:true,data:{status:'unavailable',tenantId,bookingId}});
  expect(f.issue).toHaveBeenCalledExactlyOnceWith(actor,tenantId,bookingId);
});
it('refuses disabled feature, extra query and a false tenant in a repository result',async()=>{
  const disabled=await fixture(false);
  expect((await disabled.request()).status).toBe(422);
  const f=await fixture();
  expect((await f.request(path+'&totalMinor=5')).status).toBe(400);
  f.inspect.mockResolvedValue({status:'eligible',tenantId:actor,bookingId});
  const res=await f.request();
  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({ok:false,code:'INTERNAL_ERROR'});
});
