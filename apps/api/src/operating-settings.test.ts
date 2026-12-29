import {expect,it,vi} from 'vitest';
import {type SaveOperatingSettings} from '@lumin/contracts';
import {createOperatingSettingsApi} from './operating-settings';

const tenantId='23000000-0000-4000-8000-000000000001',actor='23000000-0000-4000-8000-000000000002';
const defaults:SaveOperatingSettings={action:'defaults',revision:1,idempotencyKey:'settings-defaults-attempt-1',
  defaults:{leadTimeMinutes:30,horizonDays:21,slotIntervalMinutes:15}};
const state={tenantId,revision:2,status:'active',businessType:'TOURS_EXPERIENCES',name:'One',slug:'one',currency:'USD',locale:'en-US',
  email:'',phone:'',websiteUrl:'',setupSource:'manual',setupWebsiteUrl:'',timezone:'UTC',timezoneLocked:false,
  lastMutationId:defaults.idempotencyKey,lastLocationId:null,defaults:defaults.defaults,locations:[]};

function fixture(result:unknown,failure?:string){
  const query=vi.fn(async(sql:string,params?:unknown[])=>{
    if(sql==='commit'&&failure==='commit')throw new Error('lost response');
    if(!sql.startsWith('select public.operating_settings'))return;
    if(failure&&failure!=='commit')throw Object.assign(new Error('private'),{code:failure});
    return {rows:[{result}]};
  });
  const release=vi.fn(),connect=vi.fn(async()=>({query,release}));
  return {api:createOperatingSettingsApi({connect} as never),query,release,connect};
}
it('binds identity outside the request and compares actual stored values before commit',async()=>{
  const h=fixture(state);
  expect(await h.api.write(actor,tenantId,defaults)).toEqual(state);
  expect(h.query.mock.calls.find(([sql])=>sql.startsWith('select '))?.[1]).toEqual([actor,tenantId,JSON.stringify(defaults)]);
  expect(h.query).toHaveBeenLastCalledWith('commit');
  expect(h.release).toHaveBeenCalledWith(false);
});
it.each([{tenantId:actor},{defaults:null},{revision:3},{lastMutationId:defaults.idempotencyKey+'x'},{credential:'private'},{status:'inactive'}])
('rejects a foreign, malformed or stale SQL receipt %j',async change=>{
  const h=fixture({...state,...change});
  await expect(h.api.write(actor,tenantId,defaults)).rejects.toMatchObject({code:'INTERNAL_ERROR'});
  expect(h.query).toHaveBeenLastCalledWith('rollback');
});
it('rejects a widened request before opening any transaction',async()=>{
  const h=fixture(state);
  await expect(h.api.write(actor,tenantId,{...defaults,tenantId} as SaveOperatingSettings)).rejects.toMatchObject({code:'INVALID_REQUEST'});
  expect(h.connect).not.toHaveBeenCalled();
});
it.each([['42501','FORBIDDEN'],['P0002','NOT_AVAILABLE'],['40001','CONFLICT'],['22023','INVALID_REQUEST'],['commit','INTERNAL_ERROR']])
('redacts database failure %s and never retries an unknown commit',async(code,expected)=>{
  const h=fixture(state,code);
  await expect(h.api.write(actor,tenantId,defaults)).rejects.toMatchObject({code:expected,message:expected});
  expect(h.connect).toHaveBeenCalledTimes(1);
  expect(h.query).toHaveBeenLastCalledWith('rollback');
});
