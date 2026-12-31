// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://booking-lumin-portal-staging.netlify.app/"}
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {App} from './App';
import {needsPortalHandoff,stagingPortal} from './base44-staging';

const key='booking-lumin:editor:auto-detailing:v1';
const tenant='11111111-1111-4111-8111-111111111111';
const auth='https://hqgtjztrsizjrsidtlqt.supabase.co';
const api='https://booking-lumin-api-staging.onrender.com';
const json=(value:unknown)=>new Response(JSON.stringify(value));
const signIn=()=>screen.findByRole('heading',{name:'Sign in to your business'},{timeout:10000});
beforeEach(()=>{
  vi.stubEnv('VITE_RUNTIME_ENV','staging');
  vi.stubEnv('VITE_RUNTIME_MODE','supabase');
  vi.stubEnv('VITE_SUPABASE_URL',auth);
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY','sb_publishable_synthetic');
  vi.stubEnv('VITE_API_ORIGIN',api);
  vi.stubEnv('VITE_CHECKOUT_ORIGIN','https://booking-lumin-checkout-staging-staging.up.railway.app');
  for(const name of ['VITE_MODE_OWNER_LOCAL_HARNESS','VITE_FLOW_LOCAL_HARNESS','VITE_OWNER_SETUP_STAGING',
    'VITE_OPERATING_SETTINGS_STAGING','VITE_OWNER_INVENTORY_STAGING'])vi.stubEnv(name,'false');
  localStorage.setItem(key,'old-browser-only-draft');
  vi.stubGlobal('fetch',vi.fn(()=>Promise.reject(new Error('unexpected request'))));
});
afterEach(()=>{
  cleanup();
  expect(localStorage.getItem(key)).toBe('old-browser-only-draft');
  localStorage.clear();sessionStorage.clear();window.history.replaceState(null,'','/');
  vi.unstubAllGlobals();vi.unstubAllEnvs();vi.restoreAllMocks();
});

it('uses authenticated memberships and real catalog reads, and clears data on sign-out and reload',async()=>{
  const urls:URL[]=[];
  const transport=vi.fn(async(input:RequestInfo|URL)=>{
    const url=new URL(String(input));urls.push(url);
    if(url.origin===auth){
      if(url.pathname==='/auth/v1/token')return json({access_token:'test-session'});
      if(url.pathname==='/auth/v1/user')return json({id:'22222222-2222-4222-8222-222222222222'});
      if(url.pathname==='/rest/v1/tenant_members')return json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]);
      if(url.pathname==='/rest/v1/bookings')return json([]);
      if(url.pathname==='/rest/v1/services')return json([{id:'33333333-3333-4333-8333-333333333333',
        tenant_id:tenant,name:'Member catalog service',currency:'USD',duration_minutes:60,base_price:12500,active:true}]);
    }
    if(url.origin===api&&url.pathname==='/api/business-profile')
      return json({ok:true,data:{schemaVersion:1,tenantId:tenant,businessType:'HOUSEKEEPING',templateVersion:1}});
    throw Error('Unavailable');
  });
  vi.stubGlobal('fetch',transport);
  window.history.replaceState(null,'','/services');
  const page=render(<App/>);await signIn();
  fireEvent.change(screen.getByLabelText('Email'),{target:{value:'member@example.test'}});
  fireEvent.change(screen.getByLabelText('Password'),{target:{value:'synthetic-only'}});
  fireEvent.click(screen.getByRole('button',{name:'Sign in'}));
  expect((await screen.findAllByText('Member catalog service',{}, {timeout:6000})).length).toBeGreaterThan(0);
  expect(urls.some(url=>url.pathname==='/rest/v1/services'&&url.searchParams.get('tenant_id')==='eq.'+tenant)).toBe(true);
  expect(urls.every(url=>url.origin===auth||url.origin===api)).toBe(true);
  expect(screen.getByText('Staging · Test data only')).toBeVisible();
  fireEvent.click(screen.getByRole('link',{name:'Booking Form'}));
  await screen.findByRole('heading',{name:'Booking Form'});
  await screen.findByRole('tablist',{name:'Booking Form views'},{timeout:6000});
  expect(screen.getByRole('tab',{name:'Design'})).toHaveAttribute('aria-selected','true');
  expect(await screen.findByRole('heading',{name:'Live preview'})).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Form setup'}));
  const editor=await screen.findByRole('tablist',{name:'Booking Form workspace'},{timeout:6000});
  expect(editor).toBeVisible();
  expect(screen.getByRole('tab',{name:'Build'})).toHaveAttribute('aria-selected','true');
  expect(screen.getByRole('option',{name:/Member catalog service/})).toBeInTheDocument();
  await waitFor(()=>expect(urls.some(url=>url.origin===api&&url.searchParams.get('tenantId')===tenant)).toBe(true));
  fireEvent.click(screen.getByRole('button',{name:'Sign out'}));
  await signIn();
  page.unmount();render(<App/>);await signIn();
  expect(screen.queryByText('Member catalog service')).toBeNull();
},15000);

it('keeps failed authentication on the sign-in screen and clears the password',async()=>{
  render(<App/>);await signIn();
  fireEvent.change(screen.getByLabelText('Email'),{target:{value:'member@example.test'}});
  fireEvent.change(screen.getByLabelText('Password'),{target:{value:'synthetic-only'}});
  fireEvent.click(screen.getByRole('button',{name:'Sign in'}));
  await screen.findByRole('alert');
  expect(screen.getByLabelText('Password')).toHaveValue('');
  expect(screen.getByRole('button',{name:'Sign in'})).toBeEnabled();
  expect(screen.queryByRole('navigation',{name:'Portal sections'})).toBeNull();
});

it('routes other hosted staging builds to the pilot without looping or changing production',()=>{
  const old='https://booking-lumin-portal-staging-staging.up.railway.app';
  expect(needsPortalHandoff(old,'staging')).toBe(true);
  expect(needsPortalHandoff(stagingPortal,'staging',auth)).toBe(false);
  expect(needsPortalHandoff('https://old--booking-lumin-portal-staging.netlify.app','staging',auth)).toBe(true);
  expect(needsPortalHandoff(old,'production',auth)).toBe(false);
  expect(needsPortalHandoff('https://portal.wave1.example.test','staging','https://fixture.example.test')).toBe(false);
});
