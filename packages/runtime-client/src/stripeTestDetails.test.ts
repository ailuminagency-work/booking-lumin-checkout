import {expect,it,vi} from 'vitest';
import {createSettingsClient} from './settings';

const tenant='aaaaaaaa-bbbb-4000-8000-000000000001';
const revision=Date.now()-5000;
function fixture(changes:Record<string,unknown>={},status=200){
  const actor={token:'fixture',generation:1};
  const data={tenantId:tenant,provider:'stripe',mode:'SANDBOX',revision,observedAt:new Date().toISOString(),
    methods:null,domains:[],payouts:[],moreDomains:false,morePayouts:false,...changes};
  const transport=vi.fn(async(_url:RequestInfo|URL,_init?:RequestInit)=>Response.json({ok:true,data},{status}));
  const invalidate=vi.fn();
  const client=createSettingsClient('https://api.example.test',transport,()=>actor,invalidate);
  return {actor,transport,client,data,invalidate};
}

it('reads a matching Stripe test snapshot only on demand, once without cookies or redirects',async()=>{
  const {client,transport,data}=fixture();
  expect(transport).not.toHaveBeenCalled();
  await expect(client.stripeTestDetails(tenant.toUpperCase(),revision)).resolves.toEqual(data);
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport).toHaveBeenCalledWith('https://api.example.test/api/payment-test-details?tenantId='+tenant+'&revision='+revision,
    expect.objectContaining({method:'GET',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'}));
});
it('rejects changed scope, extra data, stale revisions and out-of-window Stripe observations',async()=>{
  for(const changes of [
    {tenantId:'bbbbbbbb-bbbb-4000-8000-000000000002'},{provider:'paypal'},{mode:'LIVE'},
    {revision:revision+1},{accountId:'unexpected'},{observedAt:'yesterday'},
    {observedAt:new Date(Date.now()-61000).toISOString()},{observedAt:new Date(Date.now()+65000).toISOString()},
  ]){
    const {client,transport}=fixture(changes);
    await expect(client.stripeTestDetails(tenant,revision)).rejects.toThrow();
    expect(transport).toHaveBeenCalledTimes(1);
  }
});
it('rejects an invalid tenant or revision before transport and a changed session before display',async()=>{
  const {client,transport,actor}=fixture();
  for(const rev of [0,-1,2.1,Infinity,Number.MAX_SAFE_INTEGER+1])
    await expect(client.stripeTestDetails(tenant,rev)).rejects.toMatchObject({kind:'invalid'});
  await expect(client.stripeTestDetails(tenant+'&other=1',revision)).rejects.toMatchObject({kind:'invalid'});
  expect(transport).not.toHaveBeenCalled();
  const read=client.stripeTestDetails(tenant,revision);
  actor.generation++;
  await expect(read).rejects.toMatchObject({kind:'session'});
});
it('does not repeat an inconclusive, unauthorized or unsupported request',async()=>{
  for(const [code,kind] of [[401,'session'],[403,'forbidden'],[409,'stale'],[422,'unsupported'],[503,'dependency']] as const){
    const {client,transport,invalidate}=fixture({},code);
    await expect(client.stripeTestDetails(tenant,revision)).rejects.toMatchObject({kind});
    expect(transport).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledTimes(code===401?1:0);
  }
});
