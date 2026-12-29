import {afterEach,expect,it,vi} from 'vitest';
import type {Server} from 'node:http';
import {createFlowHttpServer} from './http';
import {sandboxProcessors} from './payment-processors';
import {previewDetails,sampleProcessors,sampleTransport,testOwner,testTenant} from '../../portal/qa/previewDetails';

let server:Server|undefined;
afterEach(async()=>{
  if(!server)return;
  server.closeAllConnections();
  await new Promise<void>(r=>server!.close(()=>r()));
  server=undefined;
});
const revision=Date.now()-5000;
const q='?tenantId='+testTenant+'&revision='+revision;
const origin='https://portal.example.test';

async function start(processors?:ReturnType<typeof sampleProcessors>){
  server=createFlowHttpServer({
    repository:{call:async()=>{throw Error('unexpected');}},
    ...(processors?{paymentProcessors:processors}:{}),
    ownerOrigins:[origin],customerOrigins:[],
    authenticateOwner:async token=>token==='offline-owner-test'?testOwner:null,
  });
  await new Promise<void>(r=>server!.listen(0,'127.0.0.1',()=>r()));
  const url='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api/payment-test-details';
  return (query=q,method='GET',token='offline-owner-test')=>fetch(url+query,{
    headers:{origin,authorization:'Bearer '+token},method,
  });
}

it('uses the staging flag, test key, return allowlist and registered Stripe connection together',()=>{
  const env={BOOKING_LUMIN_ENV:'staging',BOOKING_LUMIN_PROCESSOR_RETURN_ORIGIN:origin,
    BOOKING_LUMIN_CONNECT_COUNTRY:'US',BOOKING_LUMIN_CONNECT_TEST_KEY:'sk_'+'test_'+'offlinefixtureonly',
    BOOKING_LUMIN_STRIPE_TEST_DETAILS:'1'};
  expect(sandboxProcessors({...env,BOOKING_LUMIN_ENV:'production'},[origin])).toBeUndefined();
  expect(sandboxProcessors(env,[])?.gateways.testInsights).toBeUndefined();
  expect(sandboxProcessors({...env,BOOKING_LUMIN_STRIPE_TEST_DETAILS:''},[origin])?.gateways.testInsights).toBeUndefined();
  expect(sandboxProcessors({...env,BOOKING_LUMIN_CONNECT_TEST_KEY:'invalid'},[origin])?.gateways.testInsights).toBeUndefined();
  expect(sandboxProcessors(env,[origin])?.gateways.testInsights).toBeTypeOf('function');
});
it('rejects unconfigured service',async()=>expect((await (await start())()).status).toBe(422));
it('uses the actual API, stored binding and account verification before the three test reads',async()=>{
  const transport=vi.fn(sampleTransport);
  const run=await start(sampleProcessors(revision,transport));
  const res=await run();
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toContain('no-store');
  const result=await res.json();
  expect(result.data).toMatchObject({tenantId:testTenant,mode:'SANDBOX',revision,provider:'stripe',
    methods:{card:true,applePay:true,googlePay:false},domains:[{host:'payments.example.test',enabled:true}],
    payouts:[{amountMinor:32750,currency:'USD',arrival:'2026-01-01'}]});
  expect(transport).toHaveBeenCalledTimes(4);
  expect(JSON.stringify(result)).not.toMatch(/acct_|authorization|sk_test_|bank_account/i);
  expect((await previewDetails()).data.mode).toBe('SANDBOX');
});
it('excludes missing owner, staff, wrong tenant, client account override, stale revision and writes',async()=>{
  const transport=vi.fn(sampleTransport);
  const run=await start(sampleProcessors(revision,transport));
  expect((await run(q,'GET','wrong-owner-token')).status).toBe(401);
  expect((await run(q.replace(testTenant,testOwner))).status).toBe(403);
  expect((await run(q+'&account=abc')).status).toBe(400);
  expect((await run(q+'&tenantId='+testTenant)).status).toBe(400);
  expect((await run(q.replace(String(revision),String(revision-1)))).status).toBe(409);
  expect((await run(q,'POST')).ok).toBe(false);
  expect(transport).not.toHaveBeenCalled();
});
it('blocks a non-owner before resolving the account',async()=>{
  const transport=vi.fn(sampleTransport);
  const run=await start(sampleProcessors(revision,transport,()=>false));
  expect((await run()).status).toBe(403);expect(transport).not.toHaveBeenCalled();
});
it('rechecks owner binding after provider reads',async()=>{
  let owner=true;
  const run=await start(sampleProcessors(revision,async (...args)=>{owner=false;return sampleTransport(...args)},()=>owner));
  expect((await run()).status).toBe(403);
});
it('refuses to disclose partial observations when the test provider is unavailable',async()=>{
  const run=await start(sampleProcessors(revision,async (url,init)=>{
    if(String(url).includes('/payouts'))throw Error('sensitive details');
    return sampleTransport(url,init);
  }));
  const res=await run();expect(res.ok).toBe(false);expect(await res.text()).not.toMatch(/sensitive|payments.example|account_id/);
});
it('blocks a stale stored binding before any probe',async()=>{
  const transport=vi.fn(sampleTransport),stale=revision-3600000;
  const run=await start(sampleProcessors(stale,transport));
  expect((await run(q.replace(String(revision),String(stale)))).status).toBe(409);
  expect(transport).not.toHaveBeenCalled();
});
