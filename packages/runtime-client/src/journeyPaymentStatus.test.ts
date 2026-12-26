import {it,expect,vi} from 'vitest';
import {createSettingsClient} from './settings';
const tenant='aaaaaaaa-bbbb-4000-8000-000000000001';
const row={
  provider:'stripe_connect',status:'connected',health:'degraded',accountId:'acct_1234567890',
  onboardingComplete:true,chargesEnabled:true,payoutsEnabled:false,blockedReason:'payouts_disabled',
  lastObservedAt:'2026-01-01T00:00:00Z',
};
const valid={schemaVersion:1,tenantId:tenant,connections:[row]};
function harness(payload:unknown=valid,status=200){
  const actor={token:'local-test',generation:10};
  const invalidate=vi.fn();
  const get=vi.fn(async (_url:RequestInfo|URL,_init?:RequestInit)=>
    new Response(JSON.stringify({ok:true,data:payload}),{status}));
  const client=createSettingsClient('https://api.example.test',get,()=>actor,invalidate);
  return {get,invalidate,actor,read:()=>client.journeyPaymentStatus(tenant)};
}
it('requests the tenant snapshot once and strips account identifiers',async()=>{
  const h=harness();
  expect(await h.read()).toEqual([{provider:row.provider,health:'degraded',blockedReason:'payouts_disabled',
    onboardingComplete:true,lastObservedAt:row.lastObservedAt}]);
  expect(h.get).toHaveBeenCalledTimes(1);
  expect(h.get).toHaveBeenCalledWith('https://api.example.test/api/payment-connections?tenantId='+tenant,
    expect.objectContaining({method:'GET',redirect:'error',cache:'no-store',credentials:'omit',
      headers:{Authorization:'Bearer local-test'}}));
});
it.each([
  {tenantId:'aaaaaaaa-bbbb-4000-8000-000000000002'},
  {connections:[row,row]},
  {connections:[{...row,health:'chargeable'}]},
  {connections:[{...row,lastObservedAt:'unknown'}]},
  {connections:[{...row,credential:'should not be returned'}]},
  {schemaVersion:99},
])('rejects a mismatched or ambiguous snapshot %#',async patch=>{
  await expect(harness({...valid,...patch}).read()).rejects.toMatchObject({kind:'dependency'});
});
it('discards late responses after account switches',async()=>{
  const h=harness();
  const pending=h.read();
  h.actor.generation++;
  await expect(pending).rejects.toMatchObject({kind:'session'});
});
it.each([[401,'session'],[403,'forbidden'],[404,'unsupported'],[409,'stale'],[503,'dependency']] as const)(
  'handles status %s without a fallback provider',async (status,kind)=>{
    const h=harness(valid,status);
    await expect(h.read()).rejects.toMatchObject({kind});
    expect(h.invalidate).toHaveBeenCalledTimes(status===401?1:0);
  });
