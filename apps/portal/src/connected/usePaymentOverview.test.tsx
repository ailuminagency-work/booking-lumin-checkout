import {act, cleanup, renderHook, waitFor} from '@testing-library/react';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {SettingsError} from '@lumin/runtime-client';
import {createSettingsClient} from '@lumin/runtime-client/src/settings';
import {usePaymentOverview, type PaymentOverviewClient} from './usePaymentOverview';

beforeEach(()=>{vi.stubEnv('VITE_PROCESSOR_DIAGNOSTICS','true');});
afterEach(()=>{cleanup();vi.useRealTimers();vi.unstubAllEnvs();});
const tenantId='11111111-1111-4111-8111-111111111111';
const secondTenant='22222222-2222-4222-8222-222222222222';
const checkedAt='2026-12-20T09:10:20.000Z';
const owner={tenantId,role:'BUSINESS_OWNER',enabled:true};
function catalog(status='CONNECTED'){
  const idle={status:'NOT_CONNECTED',revision:0,checkedAt:null,actions:[]};
  return {tenantId,mode:'SANDBOX',processors:[
    {id:'stripe',revision:Date.parse(checkedAt),checkedAt,status,actions:['refresh']},
    ...['paypal','airwallex','mercado_pago','mollie'].map(id=>({...idle,id})),
  ]};
}
function fixture(){
  const payment={provider:'payment',revision:1,status:'CONNECTED',accountLabel:'Test account · abcdef',
    checkedAt,expiresAt:null,capabilities:['Test charges','Test payouts']};
  const settings={
    paymentProcessors:vi.fn().mockResolvedValue(catalog()),
    journeyPaymentStatus:vi.fn().mockResolvedValue([{provider:'stripe_connect',health:'chargeable',
      blockedReason:null,onboardingComplete:true,lastObservedAt:checkedAt,accountId:'private-reference'}]),
    providers:vi.fn().mockResolvedValue({tenantId,mode:'TEST',connections:[payment,
      {provider:'email',accountLabel:'private-label'}],intent:null}),
    read:vi.fn().mockResolvedValue({tenantId,name:'North',currency:'USD',
      websiteUrl:'https://example.org/private-path',email:'private-email'}),
  };
  return {authContextRevision:vi.fn(()=>1),settings} satisfies PaymentOverviewClient;
}

it('uses only tenant-scoped GETs through the existing client and distinguishes missing endpoints',async()=>{
  const transport=vi.fn<typeof fetch>(async url=>{
    if(String(url).includes('/payment-processors?')){
      return new Response(JSON.stringify({ok:true,data:catalog()}),{status:200});
    }
    return new Response(null,{status:404});
  });
  const settings=createSettingsClient('https://example.test',transport,()=>({token:'synthetic',generation:1}),vi.fn());
  const client={authContextRevision:()=>1,settings};
  const {result}=renderHook(()=>usePaymentOverview({...owner,client}));
  await waitFor(()=>expect(result.current.busy).toBe(false));
  expect(transport).toHaveBeenCalledTimes(4);
  const paths=transport.mock.calls.map(([url,options])=>{
    expect(options?.method).toBe('GET');
    expect(options?.body).toBeUndefined();
    expect(new URL(String(url)).search).toBe('?tenantId='+tenantId);
    return new URL(String(url)).pathname;
  });
  expect(paths.sort()).toEqual(['/api/operating-settings','/api/payment-connections','/api/payment-processors','/api/provider-settings']);
  expect(result.current.catalog).toEqual(catalog());
  expect(result.current.errors).toEqual({connections:'unsupported',provider:'unsupported',profile:'unsupported'});
});

it('skips the simulator when the processor catalog exists and diagnostics are off, even on a failure',async()=>{
  vi.stubEnv('VITE_PROCESSOR_DIAGNOSTICS','false');
  const client=fixture();
  client.settings.paymentProcessors.mockRejectedValue(new SettingsError('dependency'));
  const {result}=renderHook(()=>usePaymentOverview({...owner,client}));
  await waitFor(()=>expect(result.current.errors.catalog).toBe('unknown'));
  expect(client.settings.providers).not.toHaveBeenCalled();
  expect(result.current.provider).toBeUndefined();
});

it('labels legacy TEST data separately when there is no processor reader',async()=>{
  vi.stubEnv('VITE_PROCESSOR_DIAGNOSTICS','false');
  const {settings,authContextRevision}=fixture();
  const client={authContextRevision,settings:{...settings,paymentProcessors:undefined}};
  const {result}=renderHook(()=>usePaymentOverview({...owner,client}));
  await waitFor(()=>expect(result.current.errors.catalog).toBe('unsupported'));
  expect(result.current.provider?.accountLabel).toBe('Test account · abcdef');
  expect(result.current.catalog).toBeUndefined();
});

it('keeps server observation times independent of local read time and redacts extraneous data',async()=>{
  const client=fixture();
  const {result}=renderHook(()=>usePaymentOverview({...owner,client}));
  await waitFor(()=>expect(result.current.readAt).toBeDefined());
  expect(result.current.connections?.[0]?.lastObservedAt).toBe(checkedAt);
  expect(result.current.provider?.checkedAt).toBe(checkedAt);
  expect(result.current.catalog?.processors[0]?.checkedAt).toBe(checkedAt);
  expect(result.current.profile).toEqual({name:'North',currency:'USD',domain:'example.org'});
  expect(JSON.stringify(result.current)).not.toContain('private-');
  expect(result.current.errors).toEqual({});
});

it.each([{role:'BUSINESS_STAFF'},{role:undefined},{enabled:false},{tenantId:''}])(
  'does not fetch owner data when access is unavailable (%j)',overrides=>{
    const client=fixture();
    const {result}=renderHook(()=>usePaymentOverview({...owner,client,...overrides}));
    act(()=>result.current.refresh());
    expect(result.current.busy).toBe(false);
    for(const reader of Object.values(client.settings))expect(reader).not.toHaveBeenCalled();
  });

it('clears all facts and history on role loss, then reads again on access restoration',async()=>{
  const client=fixture();
  const {result,rerender}=renderHook(props=>usePaymentOverview({...props,client}),{initialProps:owner});
  await waitFor(()=>expect(result.current.catalog).toBeDefined());
  rerender({...owner,role:'BUSINESS_STAFF'});
  expect(result.current.catalog).toBeUndefined();
  expect(result.current.profile).toBeUndefined();
  client.settings.paymentProcessors.mockRejectedValue(new SettingsError('dependency'));
  rerender(owner);
  await waitFor(()=>expect(result.current.errors.catalog).toBe('unknown'));
  expect(result.current.previousCatalog).toBeUndefined();
});

it.each(['forbidden','session'] as const)('drops every observation on %s from a single endpoint',async kind=>{
  const client=fixture();
  const {result}=renderHook(()=>usePaymentOverview({...owner,client}));
  await waitFor(()=>expect(result.current.profile).toBeDefined());
  client.settings.providers.mockRejectedValue(new SettingsError(kind));
  act(()=>result.current.refresh());
  await waitFor(()=>expect(result.current.denied).toBe(true));
  expect(result.current.catalog).toBeUndefined();
  expect(result.current.previousCatalog).toBeUndefined();
  expect(result.current.connections).toBeUndefined();
  expect(result.current.profile).toBeUndefined();
});

it('does not restore results after tenant or actor switches',async()=>{
  const client=fixture();
  const {result,rerender}=renderHook(props=>usePaymentOverview({...props,client}),{initialProps:owner});
  await waitFor(()=>expect(result.current.catalog).toBeDefined());
  let complete!:(data:unknown)=>void;
  client.settings.paymentProcessors.mockReturnValueOnce(new Promise(resolve=>{complete=resolve;}));
  act(()=>result.current.refresh());
  client.authContextRevision.mockReturnValue(2);
  client.settings.paymentProcessors.mockRejectedValue(new SettingsError('stale'));
  rerender(owner);
  await waitFor(()=>expect(result.current.errors.catalog).toBe('stale'));
  await act(async()=>complete(catalog()));
  expect(result.current.catalog).toBeUndefined();
  expect(result.current.previousCatalog).toBeUndefined();
  rerender({...owner,tenantId:secondTenant});
  expect(result.current.profile).toBeUndefined();
  await waitFor(()=>expect(result.current.denied).toBe(true));
  expect(result.current.connections).toBeUndefined();
});

it('keeps only historical context during temporary failures and never upgrades it with simulator data',async()=>{
  const client=fixture();
  const {result}=renderHook(()=>usePaymentOverview({...owner,client}));
  await waitFor(()=>expect(result.current.catalog).toBeDefined());
  client.settings.paymentProcessors.mockRejectedValueOnce(new Error('private-raw-provider-error'));
  act(()=>result.current.refresh());
  await waitFor(()=>expect(result.current.errors.catalog).toBe('unknown'));
  expect(result.current.catalog).toBeUndefined();
  expect(result.current.previousCatalog).toEqual(catalog());
  expect(result.current.provider?.status).toBe('CONNECTED');
  expect(JSON.stringify(result.current)).not.toContain('private-');
  client.settings.paymentProcessors.mockResolvedValueOnce(catalog('UNKNOWN'));
  act(()=>result.current.refresh());
  await waitFor(()=>expect(result.current.catalog?.processors[0]?.status).toBe('UNKNOWN'));
  expect(result.current.previousCatalog).toEqual(catalog());
  act(()=>result.current.refresh());
  await waitFor(()=>expect(result.current.catalog?.processors[0]?.status).toBe('CONNECTED'));
  expect(result.current.previousCatalog).toBeUndefined();
});

it('rejects handoffs and unsupported capability modes',async()=>{
  const client=fixture();
  client.settings.paymentProcessors.mockResolvedValue({...catalog(),authorizationUrl:'https://example.test/private-url'});
  client.settings.providers.mockResolvedValue({tenantId,mode:'LIVE',intent:{state:'private-intent'}});
  const {result}=renderHook(()=>usePaymentOverview({...owner,client}));
  await waitFor(()=>expect(result.current.errors).toEqual({catalog:'unknown',provider:'unknown'}));
  expect(result.current.catalog).toBeUndefined();
  expect(result.current.provider).toBeUndefined();
  expect(JSON.stringify(result.current)).not.toContain('private-');
});

it('ignores duplicate checks and late completion after cancelling and retrying',async()=>{
  const client=fixture();
  let complete!:(data:unknown)=>void;
  client.settings.paymentProcessors.mockReturnValueOnce(new Promise(resolve=>{complete=resolve;}));
  const {result}=renderHook(()=>usePaymentOverview({...owner,client}));
  act(()=>result.current.refresh());
  expect(client.settings.paymentProcessors).toHaveBeenCalledTimes(1);
  act(()=>result.current.cancel());
  expect(result.current.cancelled).toBe(true);
  expect(result.current.busy).toBe(false);
  act(()=>result.current.refresh());
  await waitFor(()=>expect(result.current.catalog).toBeDefined());
  await act(async()=>complete(catalog('UNKNOWN')));
  expect(result.current.catalog).toEqual(catalog());
  expect(result.current.cancelled).toBe(false);
});

it('expires observations without automatically retrying a provider read',async()=>{
  vi.useFakeTimers();
  const client=fixture();
  const {result}=renderHook(()=>usePaymentOverview({...owner,client}));
  await act(async()=>{});
  expect(result.current.catalog).toBeDefined();
  act(()=>vi.advanceTimersByTime(5*60_000));
  expect(result.current.errors.catalog).toBe('stale');
  expect(result.current.catalog).toBeUndefined();
  expect(client.settings.paymentProcessors).toHaveBeenCalledTimes(1);
});
