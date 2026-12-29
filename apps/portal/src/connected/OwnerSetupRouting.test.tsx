import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {webcrypto} from 'node:crypto';
import {rememberPortal} from '../../../../packages/runtime-client/src/portal-resume';
import {MemoryRouter} from 'react-router-dom';
import {ConnectedPortal} from './ConnectedPortal';
import {rememberProcessorJourney,takeProcessorJourney} from './route-reload-hint';

const tenant='11111111-1111-4111-8111-111111111111',user='22222222-2222-4222-8222-222222222222';
const config={url:'https://example.supabase.co',publishableKey:'sb_publishable_synthetic',tenantId:'',bookingApiOrigin:'https://api.example.test'};
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.unstubAllEnvs();sessionStorage.clear();});
function start(kind:'uninitialized'|'initialized'|'failed'|'staff'|'no-owner'|'expired'){
  vi.stubEnv('VITE_OWNER_SETUP_STAGING','true');
  const calls:string[]=[];
  const fetcher=vi.fn<typeof fetch>(async input=>{
    const path=new URL(String(input),'https://example.test').pathname;
    calls.push(path);
    if(path==='/auth/v1/token')return json({access_token:'synthetic-private-session-credential'});
    if(path==='/auth/v1/user')return json({id:user});
    if(path==='/rest/v1/tenant_members')return json(['no-owner','expired'].includes(kind)?[]:[{tenant_id:tenant,role:kind==='staff'?'BUSINESS_STAFF':'BUSINESS_OWNER'}]);
    if(path==='/api/business-profile'){
      if(kind==='uninitialized')return json({ok:false,code:'NOT_AVAILABLE'},404);
      if(kind==='initialized')return json({ok:true,data:{tenantId:tenant,schemaVersion:1,templateVersion:1,businessType:'HOUSEKEEPING'}});
      return json({ok:false,code:'INTERNAL_ERROR'},500);
    }
    if(path==='/rest/v1/services'||path==='/rest/v1/bookings')return json([]);
    if(path==='/api/owner-setup')return kind==='expired'?json({ok:false,code:'UNAUTHENTICATED'},401):
      json({ok:true,data:{revision:0,document:null,capabilities:[],profile:null,discoveryEnabled:false}});
    return json({},503);
  });
  vi.stubGlobal('fetch',fetcher);
  render(<MemoryRouter initialEntries={['/settings']}><ConnectedPortal config={config} staging/></MemoryRouter>);
  fireEvent.change(screen.getByLabelText('Email'),{target:{value:'owner@example.test'}});
  fireEvent.change(screen.getByLabelText('Password'),{target:{value:'synthetic-only'}});
  fireEvent.click(screen.getByRole('button',{name:'Sign in'}));
  return calls;
}
it('offers legacy initialization to an unconfigured member without creating a second tenant',async()=>{
  const calls=start('uninitialized');
  const picker=await screen.findByLabelText('Existing business permanent type');
  await waitFor(()=>expect(picker).toBeEnabled());
  fireEvent.change(picker,{target:{value:'TOURS_EXPERIENCES'}});
  fireEvent.click(screen.getByRole('button',{name:'Review existing business type'}));
  expect(screen.getByRole('dialog')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Cancel initialization'}));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(calls).not.toContain('/api/owner-setup');
  expect(calls).not.toContain('/api/businesses');
});
it.each(['initialized','staff'] as const)('sends %s membership to Dashboard, never into setup',async kind=>{
  const calls=start(kind);
  expect(await screen.findByRole('heading',{name:'Dashboard'})).toBeVisible();
  expect(calls).not.toContain('/api/owner-setup');
  expect(calls.includes('/api/business-profile')).toBe(kind==='initialized');
});
it('does not confuse unavailable profile data with a missing business',async()=>{
  const calls=start('failed');
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(calls).not.toContain('/api/owner-setup');
  expect(screen.queryByRole('heading',{name:'Dashboard'})).toBeNull();
});
it('hides unavailable discovery and Framer instead of sending unsupported requests',async()=>{
  start('no-owner');
  expect(await screen.findByRole('button',{name:'Configure manually'})).toBeVisible();
  expect(screen.queryByRole('button',{name:/Framer|website/i})).toBeNull();
});
it('returns to normal sign-in after a 401 instead of keeping another user’s draft',async()=>{
  start('expired');
  expect(await screen.findByText(/Please sign in again to view/)).toBeVisible();
  expect(screen.queryByRole('button',{name:'Configure manually'})).toBeNull();
});

it('discards a delayed membership response if another tab signs out during session restoration',async()=>{
  vi.stubEnv('VITE_OWNER_SETUP_STAGING','true');
  vi.stubGlobal('crypto',webcrypto);
  let channel!:BroadcastChannel;
  vi.stubGlobal('BroadcastChannel',class {
    constructor(){channel=this as unknown as BroadcastChannel;}
    postMessage(){}
    close(){}
  });
  let complete!: (response:Response)=>void;
  const membership=new Promise<Response>(resolve=>{complete=resolve;});
  const calls:string[]=[];
  vi.stubGlobal('fetch',vi.fn<typeof fetch>(async input=>{
    const path=new URL(String(input),'https://portal.example.test').pathname;
    calls.push(path);
    if(path==='/_portal/session')return new Response('ab'.repeat(32));
    if(path==='/auth/v1/user')return json({id:user});
    if(path==='/rest/v1/tenant_members')return membership;
    if(path==='/api/business-profile')return json({ok:true,data:{tenantId:tenant,schemaVersion:1,templateVersion:1,businessType:'HOUSEKEEPING'}});
    return json([]);
  }));
  const token='synthetic-private-session-credential';
  await rememberPortal(token,config.url,()=>true);
  expect(JSON.stringify(sessionStorage)).not.toContain(token);
  render(<MemoryRouter><ConnectedPortal config={config} staging/></MemoryRouter>);
  await waitFor(()=>expect(calls).toContain('/rest/v1/tenant_members'));
  act(()=>channel.onmessage?.(new MessageEvent('message',{data:'changed'})));
  await act(async()=>{
    complete(json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]));
    await membership;
  });
  expect(calls).not.toContain('/api/business-profile');
  expect(screen.queryByRole('heading',{name:'Dashboard'})).toBeNull();
  expect(screen.getByRole('button',{name:'Sign in'})).toBeVisible();
  expect(sessionStorage.getItem('booking-lumin:portal-reload:v1')).toBeNull();
});

it.each(['owner','staff','account-switch'] as const)('checks the payment return against fresh membership and actor (%s)',async scenario=>{
  for(const flag of ['OWNER_SETUP','OPERATING_SETTINGS','OWNER_INVENTORY','OWNER_CALENDAR','OWNER_JOURNEY'])
    vi.stubEnv('VITE_'+flag+'_STAGING','true');
  vi.stubGlobal('crypto',webcrypto);
  const second='44444444-4444-4444-8444-444444444444';
  const offering='55555555-5555-4555-8555-555555555555';
  vi.stubGlobal('fetch',vi.fn<typeof fetch>(async input=>{
    const url=new URL(String(input),'https://portal.example.test');
    if(url.pathname==='/_portal/session')return new Response('ab'.repeat(32));
    if(url.pathname==='/auth/v1/user')return json({id:user});
    if(url.pathname==='/rest/v1/tenant_members')return json([{tenant_id:tenant,role:'BUSINESS_OWNER'},
      {tenant_id:second,role:scenario==='staff'?'BUSINESS_STAFF':'BUSINESS_OWNER'}]);
    if(url.pathname==='/api/business-profile')
      return json({ok:true,data:{tenantId:url.searchParams.get('tenantId'),schemaVersion:1,templateVersion:1,businessType:'HOUSEKEEPING'}});
    if(url.pathname==='/rest/v1/services'||url.pathname==='/rest/v1/bookings')return json([]);
    return json({},503);
  }));
  await rememberPortal('synthetic-private-session-credential',config.url,()=>true);
  rememberProcessorJourney(scenario==='account-switch'?tenant:user,second,offering);
  render(<MemoryRouter initialEntries={['/settings/payments?success=true&service='+tenant]}><ConnectedPortal config={config} staging/></MemoryRouter>);
  await screen.findByRole('button',{name:'Sign out'});
  expect(screen.getByLabelText('Business')).toHaveValue(scenario==='owner'?second:tenant);
  const back=screen.queryByRole('link',{name:'Back to Booking Journey'});
  if(scenario==='owner')expect(back).toHaveAttribute('href','/booking-journey?service='+offering);
  else expect(back).toBeNull();
  expect(screen.queryByText('Connected')).toBeNull();
  expect(takeProcessorJourney(user)).toBeUndefined();
});

it.each([true,false])('validates a one-use secondary business reload hint against fresh membership (authorized=%s)',async authorized=>{
  vi.stubEnv('VITE_OWNER_SETUP_STAGING','true');
  vi.stubGlobal('crypto',webcrypto);
  const {rememberRouteReloadTenant,takeRouteReloadTenant}=await import('./route-reload-hint');
  const second='44444444-4444-4444-8444-444444444444';
  const profileReads:string[]=[];
  vi.stubGlobal('fetch',vi.fn<typeof fetch>(async input=>{
    const url=new URL(String(input),'https://portal.example.test');
    if(url.pathname==='/_portal/session')return new Response('ab'.repeat(32));
    if(url.pathname==='/auth/v1/user')return json({id:user});
    if(url.pathname==='/rest/v1/tenant_members')return json([tenant,...(authorized?[second]:[])].map(tenant_id=>({tenant_id,role:'BUSINESS_OWNER'})));
    if(url.pathname==='/api/business-profile'){
      const selected=url.searchParams.get('tenantId')!;
      profileReads.push(selected);
      return json({ok:true,data:{tenantId:selected,schemaVersion:1,templateVersion:1,businessType:'HOUSEKEEPING'}});
    }
    if(url.pathname==='/rest/v1/services'||url.pathname==='/rest/v1/bookings')return json([]);
    return json({},503);
  }));
  await rememberPortal('synthetic-private-session-credential',config.url,()=>true);
  expect(rememberRouteReloadTenant(second)).toBe(true);
  render(<MemoryRouter initialEntries={['/embed']}><ConnectedPortal config={config} staging/></MemoryRouter>);
  await screen.findByRole('button',{name:'Sign out'});
  expect(screen.getByLabelText('Business')).toHaveValue(authorized?second:tenant);
  expect(profileReads.length).toBeGreaterThanOrEqual(1);
  expect([...new Set(profileReads)]).toEqual([authorized?second:tenant]);
  expect(takeRouteReloadTenant()).toBeUndefined();
  if(!authorized){
    await screen.findByRole('heading',{name:/^Dashboard$/});
    expect(screen.getByText(/previously selected business could not be restored/i)).toBeVisible();
  }
});
