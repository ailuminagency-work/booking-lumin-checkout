import {expect,it} from 'vitest';
import {readPublicRuntimeConfig} from '@lumin/runtime-client';
import {productionPortal} from './production-owner';

const portal='https://portal.example.com', ref='p'.repeat(20);
const config={
  VITE_RUNTIME_ENV:'production', VITE_RUNTIME_MODE:'supabase', VITE_PRODUCTION_OWNER:'true',
  VITE_SUPABASE_URL:'https://'+ref+'.supabase.co', VITE_PRODUCTION_PROJECT_REF:ref,
  VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_example_public_fixture',
  VITE_FLOW_API_URL:'https://api.example.com', VITE_OWNER_ORIGIN:portal,
  VITE_OPERATING_SETTINGS:'true', VITE_OWNER_INVENTORY:'true', VITE_OWNER_MEDIA:'true',
  VITE_OWNER_CALENDAR:'true', VITE_OWNER_OPERATIONS:'true',
};
function read(change: Record<string,string>={}, origin=portal){
  const env={...config,...change};
  return productionPortal(env,readPublicRuntimeConfig(env),origin);
}

it('pins the owner OAuth destination and explicitly enabled capabilities',()=>{
  expect(read()).toEqual({portal,settings:true,inventory:true,media:true,calendar:true,operations:true});
  expect(read({VITE_OWNER_INVENTORY:'1'})).toEqual({portal,settings:true,inventory:false,media:false,calendar:false,operations:false});
  expect(read({VITE_RUNTIME_ENV:'staging',VITE_PRODUCTION_OWNER:''})).toBeUndefined();
  expect(()=>read({},'https://preview.example.com')).toThrow();
});

it.each(['http://localhost','https://127.0.0.1','https://portal.localhost','https://portal.example.com/',
  'https://preview--portal.netlify.app','https://booking-lumin-portal-staging.netlify.app',
  'https://user@portal.example.com','https://portal.example.com?redirect=1','https://*.example.com'])
  ('rejects unsafe or noncanonical origin %s',origin=>{
    expect(()=>read({VITE_OWNER_ORIGIN:origin},origin)).toThrow();
  });

it('rejects mixed or incomplete deployments before login',()=>{
  for(const [key,value] of [
    ['VITE_RUNTIME_ENV','staging'],['VITE_PRODUCTION_OWNER',''],['VITE_MODE_OWNER_LOCAL_HARNESS','true'],
    ['VITE_OWNER_SETUP_STAGING','true'],['VITE_TENANT_ID','fixed'],['VITE_FLOW_API_URL',portal],
    ['VITE_FLOW_API_URL','https://booking-lumin-api-staging.onrender.com'],['VITE_FLOW_API_URL',''],
    ['VITE_PRODUCTION_PROJECT_REF','s'.repeat(20)], ['VITE_SUPABASE_PUBLISHABLE_KEY','sb_secret_synthetic'],
    ['VITE_TEST_WEBSITE_ORIGIN','https://example.com'],
  ] as const) expect(()=>read({[key]:value})).toThrow();
  const stage='hqgtjztrsizjrsidtlqt';
  expect(()=>read({VITE_PRODUCTION_PROJECT_REF:stage,VITE_SUPABASE_URL:'https://'+stage+'.supabase.co'})).toThrow();
});
