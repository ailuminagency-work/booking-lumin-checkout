import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {isEditorEntry} from './editor-entry';

const hostname='test.imported.base44-preview.app';
beforeEach(()=>{
  vi.stubEnv('VITE_RUNTIME_ENV','');
  vi.stubEnv('VITE_RUNTIME_MODE','');
  vi.stubEnv('VITE_FLOW_LOCAL_HARNESS','false');
  vi.stubEnv('VITE_MODE_OWNER_LOCAL_HARNESS','false');
});
afterEach(()=>vi.unstubAllEnvs());
it.each(['/','/services','/services/new','/services/resources','/booking-journey/'])('accepts disconnected editor route %s',pathname=>{
  expect(isEditorEntry({hostname,pathname})).toBe(true);
  expect(isEditorEntry({hostname:hostname+'.other.invalid',pathname})).toBe(false);
  vi.stubEnv('DEV',false);
  expect(isEditorEntry({hostname,pathname})).toBe(false);
});
it.each(['/checkout','/checkout/flow/abc','/journey/installation/abc','/flow/abc','/detailing/flow/abc','/services-other','/booking-journey/other'])('leaves %s to Checkout',pathname=>{
  expect(isEditorEntry({hostname,pathname})).toBe(false);
});
it.each([['VITE_RUNTIME_MODE','supabase'],['VITE_RUNTIME_ENV','production'],['VITE_FLOW_LOCAL_HARNESS','true'],['VITE_MODE_OWNER_LOCAL_HARNESS','true']])('keeps explicit %s', (key,value)=>{
  vi.stubEnv(key,value);
  expect(isEditorEntry({hostname,pathname:'/'})).toBe(false);
});
