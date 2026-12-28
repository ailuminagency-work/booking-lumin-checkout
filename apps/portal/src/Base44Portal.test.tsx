// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://3001-6b1e189bff55cdda4a50c128--b-35f3487-44ec3e2f64c39556.imported.base44-preview.app/"}
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import {App} from './App';
import {isBase44Staging} from './base44-staging';

const key='booking-lumin:editor:auto-detailing:v1';
beforeEach(()=>{
  vi.stubGlobal('self',{}); // Embedded preview, not a top-level navigation.
  // The Base44 editor has no deployment environment. Do not inherit the
  // shared test setup's Railway Checkout value.
  vi.stubEnv('VITE_CHECKOUT_ORIGIN',undefined);
  for(const name of ['VITE_RUNTIME_ENV','VITE_RUNTIME_MODE'])vi.stubEnv(name,'');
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

it('restricts the staging profile to the two verified preview servers',()=>{
  const portal=window.location.origin;
  expect(isBase44Staging(portal)).toBe(true);
  expect(isBase44Staging(portal.replace('3001-', '3000-'))).toBe(true);
  for(const other of [portal.replace('3001-', '3002-'),portal.replace('https:', 'http:'),portal+':8000',portal+'.example.test']) {
    expect(isBase44Staging(other)).toBe(false);
  }
});

it.each([['/','/'],['/portal-preview/payments?service=stale#draft','/'],
  ['/booking-journey?service=stale','/booking-journey'],['/settings/payments','/settings/payments'],
  ['/services','/services'],['/bookings','/bookings'],['/services/new','/services'],
  ['/services/old-draft?service=stale','/services'],['/services/resources','/services/resources'],
  ['/media?code=stale','/media'],['/settings/availability#private','/calendar/availability'],
  ['/?code=stale&state=stale#access_token=old','/'],['/settings?_preview_token=expired','/settings'],['/settings/%2F%2Fevil.test?redirect_to=x','/']
])('opens only the corresponding pilot destination for %s',async(path,destination)=>{
  window.history.replaceState(null,'',path);
  render(<App/>);
  const open=screen.getByRole('link',{name:/Open business portal/});
  expect(open).toHaveAttribute('href','https://booking-lumin-portal-staging.netlify.app'+destination);
  expect(open).toHaveAttribute('rel','noopener noreferrer');
  expect(open).toHaveAttribute('target','_blank');
  expect(screen.queryByLabelText('Email')).toBeNull();
  expect(screen.queryByLabelText('Password')).toBeNull();
  expect(screen.queryByText(/Google|old-browser-only-draft/i)).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it.each(['','https://untrusted.invalid','https://booking-lumin-checkout-staging-staging.up.railway.app/'])('keeps an explicit invalid Checkout origin closed in preview (%s)',async value=>{
  vi.resetModules();
  vi.stubEnv('VITE_CHECKOUT_ORIGIN',value);
  const {configuredStagingCheckoutOrigin}=await import('./connected/stagingCheckoutOrigin');
  expect(configuredStagingCheckoutOrigin).toBe('');
});

it('does not activate the editor profile outside development',async()=>{
  vi.stubEnv('DEV',false);
  vi.resetModules();
  expect((await import('./connected/stagingCheckoutOrigin')).configuredStagingCheckoutOrigin).toBe('');
  render(<App/>);
  expect(screen.getByRole('alert')).toHaveTextContent('Connected configuration is missing');
  expect(fetch).not.toHaveBeenCalled();
});
