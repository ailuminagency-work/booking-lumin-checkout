import type {Pool} from 'pg';
import {expect,it,vi} from 'vitest';
import {productionOwner,checkOwnerSchema} from './production-owner';
import {composeAssistant} from './assistant-composition';
import {ownerAreas,CHECKOUT_ORIGIN} from './owner-areas';
import {sandboxProcessors} from './payment-processors';

const ref='p'.repeat(20), owner='https://owner.example.com', customers=['https://book.example.com'];
const env={
  BOOKING_LUMIN_ENV:'production', BOOKING_LUMIN_PRODUCTION_OWNER:'1',
  BOOKING_LUMIN_PRODUCTION_PROJECT_REF:ref, BOOKING_LUMIN_OWNER_ORIGIN:owner,
  SUPABASE_URL:'https://'+ref+'.supabase.co', SUPABASE_ANON_KEY:'sb_publishable_example_public_fixture',
  DATABASE_URL:'postgresql://postgres:fixture@db.'+ref+'.supabase.co:5432/postgres?sslmode=verify-full',
  BOOKING_LUMIN_OWNER_BOOKING_OPS:'1', BOOKING_LUMIN_OWNER_INVENTORY:'1',
  BOOKING_LUMIN_OWNER_MEDIA:'1', BOOKING_LUMIN_OWNER_CALENDAR:'1',
  BOOKING_LUMIN_OWNER_OPERATIONS:'1', BOOKING_LUMIN_OPERATING_SETTINGS:'1',
};
const read=(update:Record<string,string>={})=>productionOwner({...env,...update},[owner],customers);
const options={customerOrigins:customers,testBookingSiteIds:[]};
const withAssistant={BOOKING_LUMIN_ASSISTANT:'1',BOOKING_LUMIN_PRODUCTION_ASSISTANT:'1'};

it.each(['production','prod',''])('rejects messaging alone outside staging (%s)',environment=>{
  const settings={...env,BOOKING_LUMIN_ENV:environment,BOOKING_LUMIN_PRODUCTION_OWNER:'0',
    BOOKING_LUMIN_MESSAGING:' 1 ',RESEND_API_KEY:'synthetic-test-token',BOOKING_LUMIN_EMAIL_FROM:'test@example.test'};
  const runtime={...options,ownerOrigins:[owner],connectionString:env.DATABASE_URL,serving:()=>false,log:vi.fn()};
  expect.soft(()=>productionOwner(settings,[owner],customers)).toThrow(/^Invalid production owner configuration$/);
  expect(()=>composeAssistant(settings,runtime)).toThrow(/^Invalid production owner configuration$/);
});

it('composes the disconnected owner assistant only under a distinct production approval',async()=>{
  const production=read(withAssistant);
  expect(production?.assistant).toBe(true);
  const runtime=composeAssistant({...env,...withAssistant},{...options,ownerOrigins:[owner],production,
    connectionString:env.DATABASE_URL,serving:()=>false,log:vi.fn()});
  try{
    expect(runtime?.service).toBeDefined();
    expect(Object.keys(ownerAreas({...env,...withAssistant},{} as Pool,{...options,production})).sort())
      .toEqual(['calendar','inventory','media','operations','settings']);
  }finally{await runtime?.stop();}
});

it.each([
  ['BOOKING_LUMIN_PRODUCTION_OWNER','0'],['BOOKING_LUMIN_PRODUCTION_ASSISTANT',' 1 '],
  ['BOOKING_LUMIN_ASSISTANT','0'],['BOOKING_LUMIN_ASSISTANT','1 '],
  ['BOOKING_LUMIN_ASSISTANT_SIMULATED','1'],['BOOKING_LUMIN_MESSAGING','1'],
  ['BOOKING_LUMIN_OPERATING_SETTINGS','0'],['BOOKING_LUMIN_OWNER_INVENTORY','0'],
  ['BOOKING_LUMIN_ASSISTANT_UNITS_PER_DAY','100'],['BOOKING_LUMIN_OWNER_JOURNEY','1'],
])('refuses unreviewed %s with the production assistant',(name,value)=>{
  expect(()=>read({...withAssistant,[name]:value})).toThrow(/^Invalid production owner configuration$/);
});

it('refuses paid inference and model injection before serving any assistant routes',()=>{
  expect(()=>read({...withAssistant,ANTHROPIC_API_KEY:'private-test-sentinel',BOOKING_LUMIN_ASSISTANT_MODEL:'test-model'}))
    .toThrow(/^Invalid production owner configuration$/);
  const runtime={...options,ownerOrigins:[owner],connectionString:env.DATABASE_URL,serving:()=>false,log:vi.fn()};
  expect(()=>composeAssistant({...env,...withAssistant},runtime)).toThrow();
  expect(()=>composeAssistant({...env,...withAssistant},{...runtime,production:read(withAssistant),model:{} as never})).toThrow();
});

it('keeps the existing owner operations closed without explicit production composition',()=>{
  expect(read({BOOKING_LUMIN_PRODUCTION_OWNER:'true'})).toBeUndefined();
  expect(ownerAreas(env,{} as Pool,options)).toEqual({});
  expect(read({BOOKING_LUMIN_OWNER_INVENTORY:'true'})).toEqual({
    settings:true, inventory:false, media:false, calendar:false, operations:false,
  });
});

it('reuses only reviewed owner operations, never sandbox processors or the staging checkout',()=>{
  const production=read();
  expect(production?.media).toBe(true);
  const areas=ownerAreas(env,{} as Pool,{...options,production});
  expect(Object.keys(areas).sort()).toEqual(['calendar','inventory','media','operations','settings']);
  expect(sandboxProcessors(env,[owner])).toBeUndefined();
  expect(read({DATABASE_URL:'postgres://postgres.'+ref+':fixture@aws-0-us-east-1.pooler.supabase.com/postgres?sslmode=verify-full'})).toEqual(production);
  const staging={...env,BOOKING_LUMIN_ENV:'staging',BOOKING_LUMIN_PRODUCTION_OWNER:'0',BOOKING_LUMIN_OWNER_JOURNEY:'1'};
  expect(ownerAreas(staging,{} as Pool,{...options,customerOrigins:[CHECKOUT_ORIGIN]}).journey).toBeDefined();
});

it('rejects alias, customer and staging origins in the production profile',()=>{
  expect(()=>productionOwner(env,[owner,'https://alias.example.com'],customers)).toThrow();
  expect(()=>productionOwner(env,[owner],[owner])).toThrow();
  expect(()=>productionOwner(env,[owner],[CHECKOUT_ORIGIN])).toThrow();
});

it.each([
  ['BOOKING_LUMIN_ENV','staging'], ['BOOKING_LUMIN_OWNER_BOOKING_OPS','0'],
  ['BOOKING_LUMIN_PRODUCTION_PROJECT_REF','a'.repeat(20)], ['SUPABASE_ANON_KEY','sb_secret_fixture'],
  ['DATABASE_URL','postgres://postgres:private@127.0.0.1/postgres'],
  ['DATABASE_URL',env.DATABASE_URL.replace(ref,'a'.repeat(20))],
  ['DATABASE_URL',env.DATABASE_URL+'&host=localhost'],
  ['DATABASE_URL',env.DATABASE_URL.replace('verify-full','disable')],
  ['NODE_TLS_REJECT_UNAUTHORIZED','0'], ['BOOKING_LUMIN_TEST_BOOKING_SITES','any'],
  ['BOOKING_LUMIN_FAKE_PAYMENTS','1'], ['BOOKING_LUMIN_WEBSITE_ADAPTATION','1'],
  ['BOOKING_LUMIN_MESSAGING',' 1 '], ['BOOKING_LUMIN_ASSISTANT','1'],
  ['BOOKING_LUMIN_BUSINESS_IMPORT','1'],
  ['BOOKING_LUMIN_CATALOG_AUTHORING','1'], ['BOOKING_LUMIN_BUSINESS_ONBOARDING','1'],
  ['BOOKING_LUMIN_SCHEDULING_AUTHORING','1'], ['BOOKING_LUMIN_PAID_PUBLICATION','1'],
  ['BOOKING_LUMIN_DETAILING_PUBLICATION','1'],
  ['BOOKING_LUMIN_CONFIRMATION_DELIVERY','1'], ['MEDIA_STORAGE_DIR','/unverified'],
])('withholds incompatible %s without exposing configured values',(name,value)=>{
  expect(()=>read({[name]:value})).toThrow(/^Invalid production (owner|identity) configuration$|^Production Media storage is not verified$/);
});

it('requires both the core schema witness and private Media before serving business data',async()=>{
  const query=vi.fn().mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{ready:false}]})
    .mockResolvedValueOnce({rows:[{ready:true}]});
  const pool={query} as unknown as Pool, attest=vi.fn().mockRejectedValueOnce(Error('private details'));
  await expect(checkOwnerSchema(pool,attest)).rejects.toThrow(/^Production owner schema not verified$/);
  expect(query).not.toHaveBeenCalled();
  await expect(checkOwnerSchema(pool,attest)).rejects.toThrow();
  await expect(checkOwnerSchema(pool,attest)).rejects.toThrow();
  await expect(checkOwnerSchema(pool,attest)).resolves.toBeUndefined();
});
