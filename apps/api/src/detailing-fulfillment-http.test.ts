import {afterEach, expect, it, vi} from 'vitest';
import type {Server} from 'node:http';
import {createFlowHttpServer} from './http';
import {detailingFulfillmentCustomerEnabled, type DetailingFulfillmentCustomerApi} from './detailing-fulfillment-http';
import {DetailingFulfillmentTestPaymentError} from './detailing-fulfillment-test-payment';

const installation = '14000000-0000-4000-8000-000000000001';
const origin = 'https://checkout.example.test';
const owner = 'https://portal.example.test';
const token = 'detailing-v2.'+'A'.repeat(43);
const env = {BOOKING_LUMIN_ENV:'staging',BOOKING_LUMIN_DETAILING_FULFILLMENT:'1',
  BOOKING_LUMIN_DETAILING_PUBLICATION:'1',BOOKING_LUMIN_FAKE_PAYMENTS:'1'};
const installPath = '/api/detailing-fulfillment-installations/'+installation+'/sessions';
const payPath = '/api/detailing-fulfillment-flow-sessions/mock-payment';
const draft = {schemaVersion:2,idempotencyKey:'detailing-route-test-key',
  selection:{packageId:'basic',vehicleId:'suv',locationId:'shop',addonIds:[]},
  customer:{name:'Synthetic Customer',email:'customer@example.test'},requestedStart:'2035-01-03T10:00:00.000Z'};
let server: Server | undefined;
afterEach(async()=>{
  server?.closeAllConnections();
  if(server)await new Promise<void>(done=>server!.close(()=>done()));
  server=undefined;
});

async function start(api?: DetailingFulfillmentCustomerApi) {
  const instance=createFlowHttpServer({ownerOrigins:[owner],customerOrigins:[origin],repository:{call:vi.fn()},detailingFulfillmentCustomer:api});
  server=instance;
  await new Promise<void>(done=>instance.listen(0,'127.0.0.1',done));
  const base='http://127.0.0.1:'+(instance.address() as {port:number}).port;
  return (path:string, body:unknown, from=origin, credential=token)=>fetch(base+path,{
    method:'POST',headers:{Origin:from,Authorization:'Bearer '+credential,'Content-Type':'application/json'},body:JSON.stringify(body),
  });
}

it('requires explicit staged Detailing publication, fulfillment and mock-payment flags',()=>{
  expect(detailingFulfillmentCustomerEnabled(env)).toBe(true);
  expect(detailingFulfillmentCustomerEnabled({})).toBe(false);
  for(const flag of Object.keys(env)){
    expect(detailingFulfillmentCustomerEnabled({...env,[flag]:undefined})).toBe(false);
  }
  expect(detailingFulfillmentCustomerEnabled({...env,BOOKING_LUMIN_ENV:'production'})).toBe(false);
});

it('keeps the customer route default-closed and requires the exact allowlisted customer origin', async()=>{
  const request=await start();
  const response=await request(installPath,{});
  expect(response.status).toBe(422);
  expect(response.headers.get('access-control-allow-origin')).toBe(origin);
  expect(await response.json()).toEqual({ok:false,code:'UNSUPPORTED_CONFIG'});
  expect((await request(installPath,{},owner)).status).toBe(403);
});

it('rejects legacy credentials and client money without dispatch, preserves canonical uncertainty',async()=>{
  const mockPayment=vi.fn(async()=>{throw new DetailingFulfillmentTestPaymentError('INTERNAL_ERROR','unverified');});
  const request=await start({mockPayment} as unknown as DetailingFulfillmentCustomerApi);
  expect((await request(payPath,draft,origin,'A'.repeat(43))).status).toBe(401);
  expect((await request(payPath,{...draft,total:{amount:1,currency:'USD'}})).status).toBe(400);
  expect(mockPayment).not.toHaveBeenCalled();
  const response=await request(payPath,draft);
  expect(response.status).toBe(500);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({ok:false,code:'INTERNAL_ERROR',delivery:'unverified'});
  expect(mockPayment).toHaveBeenCalledWith(token,origin,draft);
});
