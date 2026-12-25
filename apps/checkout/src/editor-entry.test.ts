// @vitest-environment-options {"url":"https://test.imported.base44-preview.app/"}
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {isEditorEntry,showEditorStartup} from './editor-entry';

const hostname='test.imported.base44-preview.app';
beforeEach(()=>{
  vi.stubEnv('VITE_RUNTIME_ENV','');
  vi.stubEnv('VITE_RUNTIME_MODE','');
  vi.stubEnv('VITE_FLOW_LOCAL_HARNESS','false');
  vi.stubEnv('VITE_MODE_OWNER_LOCAL_HARNESS','false');
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();document.body.replaceChildren();});

it('keeps a recovery action if the preview import graph never links',()=>{
  vi.useFakeTimers();
  document.body.innerHTML='<div id="root"></div>';
  showEditorStartup();
  expect(document.querySelector('[role=status]')).toHaveTextContent('Opening Booking Lumin');
  vi.advanceTimersByTime(20000);
  expect(document.querySelector('button')).toHaveTextContent('Reload preview');
});

it('leaves a mounted portal alone after the recovery deadline',()=>{
  vi.useFakeTimers();
  document.body.innerHTML='<div id="root"></div>';
  showEditorStartup();
  document.getElementById('root')!.textContent='Dashboard';
  vi.advanceTimersByTime(20000);
  expect(document.body.textContent).toBe('Dashboard');
});

it.each(['/','/services','/services/new','/services/resources','/booking-journey/','/portal-preview','/portal-preview/settings','/portal-preview/payments'])('accepts disconnected editor route %s',pathname=>{
  expect(isEditorEntry({hostname,pathname})).toBe(true);
  expect(isEditorEntry({hostname:hostname+'.other.invalid',pathname})).toBe(false);
  vi.stubEnv('DEV',false);
  expect(isEditorEntry({hostname,pathname})).toBe(false);
});
it.each(['/checkout','/checkout/flow/abc','/journey/installation/abc','/flow/abc','/detailing/flow/abc','/services-other','/portal-preview-other','/book/portal-preview','/booking-journey/other'])('leaves %s to Checkout',pathname=>{
  expect(isEditorEntry({hostname,pathname})).toBe(false);
});
it.each([['VITE_RUNTIME_MODE','supabase'],['VITE_RUNTIME_ENV','production'],['VITE_FLOW_LOCAL_HARNESS','true'],['VITE_MODE_OWNER_LOCAL_HARNESS','true']])('keeps explicit %s', (key,value)=>{
  vi.stubEnv(key,value);
  expect(isEditorEntry({hostname,pathname:'/'})).toBe(false);
  expect(isEditorEntry({hostname,pathname:'/portal-preview'})).toBe(false);
});
