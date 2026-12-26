import {createHash} from 'node:crypto';
import type {Pool} from 'pg';
import {describe,it,expect,vi} from 'vitest';
import type {SaveJourney} from '@lumin/workflow';
import {createOwnerJourneyApi} from './owner-journey';

const id=(n:number)=>'32000000-0000-4000-8000-'+String(n).padStart(12,'0');
const owner=id(1),tenant=id(2),service=id(3),install=id(4);
const origin='https://checkout.wave5.example.test';
const mutation:SaveJourney={serviceId:service,revision:1,calendarRevision:2,
  inventoryRevision:3,idempotencyKey:'publication-request-1',action:'publish'};
function fixture(response:unknown){
  const release=vi.fn();
  const query=vi.fn(async(sql:string)=>{
    if(!sql.startsWith('select public.'))return {rows:[]};
    if(response instanceof Error)throw response;
    return {rows:[{state:response}]};
  });
  const connect=vi.fn(async()=>({query,release}));
  const api=createOwnerJourneyApi({connect} as unknown as Pool,origin);
  return {api,query,connect,release};
}

describe('owner journey API trust boundaries',()=>{
  it.each(['*','https://localhost','https://checkout.localhost','http://checkout.example.test','https://127.0.0.1',
    origin+'/path',origin+'?mode=public','https://user:secret@checkout.example.test',
    origin+':443','https://*.example.test'])('rejects unsafe installation origins %s',value=>{
    expect(()=>createOwnerJourneyApi({} as Pool,value)).toThrow('INVALID_REQUEST');
  });
  it('refuses origin suffixes, absent credentials and noncanonical tokens before query',async()=>{
    const {api,connect}=fixture(null);
    for(const wrong of [origin+'.evil.example',origin+'/','null','']){
      await expect(api.session(wrong,install,null)).rejects.toMatchObject({code:'FORBIDDEN'});
    }
    for(const malformed of ['','a'.repeat(63),'A'.repeat(64),'!'.repeat(64)])
      await expect(api.session(origin,install,malformed)).rejects.toMatchObject({code:'INVALID_REQUEST'});
    expect(connect).not.toHaveBeenCalled();
  });
  it('strictly rejects untrusted owner bindings and publication overrides',async()=>{
    const {api,connect}=fixture(null);
    for(const data of [{...mutation,role:'BUSINESS_OWNER'},{...mutation,tenantId:tenant},
      {...mutation,inventoryRevision:-1},{...mutation,document:{}},{...mutation,contract:{paymentMode:'live'}},
      {...mutation,checkoutOrigin:'https://other.example.test'},{...mutation,action:'rollback'}])
      await expect(api.write(owner,tenant,data as SaveJourney)).rejects.toMatchObject({code:'INVALID_REQUEST'});
    expect(connect).not.toHaveBeenCalled();
  });
  it('sends only a digest and rolls back malformed session readback',async()=>{
    const token='a'.repeat(64);
    const {api,query,release}=fixture({installationId:install,contract:{},internal:{},document:{}});
    await expect(api.session(origin,install,token)).rejects.toMatchObject({code:'INTERNAL_ERROR'});
    expect(query).toHaveBeenCalledWith(expect.stringContaining('public.owner_journey_session'),
      [install,origin,createHash('sha256').update(token).digest('hex'),false]);
    expect(JSON.stringify(query.mock.calls)).not.toContain(token);
    expect(query).toHaveBeenLastCalledWith('rollback');
    expect(release).toHaveBeenCalledWith(false);
  });
  it.each([['42501','FORBIDDEN'],['40001','CONFLICT'],['P0002','NOT_AVAILABLE'],['08006','INTERNAL_ERROR']])(
    'returns a bounded response for %s',async(code,expected)=>{
      const {api,query}=fixture(Object.assign(new Error('redact this'),{code}));
      await expect(api.write(owner,tenant,mutation)).rejects.toMatchObject({code:expected,message:expected});
      expect(query).toHaveBeenLastCalledWith('rollback');
    });
});
