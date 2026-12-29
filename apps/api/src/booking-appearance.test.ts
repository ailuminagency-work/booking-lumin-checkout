import type {Pool} from 'pg';
import {describe,expect,it,vi} from 'vitest';
import {defaultAppearance,encodeAppearance} from '@lumin/workflow';
import {createBookingAppearanceApi} from './booking-appearance';

const id=(n:number)=>'82000000-0000-4000-8000-'+String(n).padStart(12,'0'),OWNER=id(1),BUSINESS=id(2),OTHER=id(3),KEY=id(4),LOGO=id(5);
const design=encodeAppearance({...defaultAppearance,accent:'#0F766E'}),withLogo=encodeAppearance(defaultAppearance,LOGO);
const row=(over:object={})=>({tenantId:BUSINESS,revision:4,mutationId:KEY,design,themes:[],...over});
const said=(code:string)=>Object.assign(new Error('database'),{code});
/** What the connection is told, in order. An answer may be an error, and then the transaction is over. */
function database(...answers:(object|Error)[]){
  const told:string[]=[],release=vi.fn(),refused:{role?:Error;rollback?:Error}={};
  const query=vi.fn(async(text:string,values?:readonly unknown[])=>{
    told.push(text.includes('public.booking_appearance')?'function '+JSON.stringify(values):values?text+' '+JSON.stringify(values):text);
    if(text==='set local role authenticated'&&refused.role)throw refused.role;
    if(text==='rollback'&&refused.rollback)throw refused.rollback;
    if(!text.includes('public.booking_appearance'))return {rows:[]};
    const answer=answers.shift();
    if(answer instanceof Error)throw answer;
    return {rows:[{data:answer}]};
  });
  return {told,release,refused,api:createBookingAppearanceApi({connect:async()=>({query,release})} as unknown as Pool)};
}
const failure=(run:()=>Promise<unknown>)=>run().then(()=>'(no refusal)',error=>(error as {code?:string}).code);
const save={revision:3,design,name:null,mutationId:KEY};

describe('the saved look of the booking forms',()=>{
  it('is read through the function of the page, as the verified owner, and nothing after it speaks for the browser',async()=>{
    const {api,told,release}=database(row());
    expect(await api.read(OWNER.toUpperCase(),BUSINESS)).toEqual(row());
    expect(told).toEqual(['begin',"set local lock_timeout='3s'; set local statement_timeout='8s'",'set local role authenticated',
      "select set_config('request.jwt.claims',$1,true) "+JSON.stringify([JSON.stringify({sub:OWNER,role:'authenticated'})]),'function '+JSON.stringify([BUSINESS,null,null,null,null]),
      "select set_config('request.jwt.claims','',true)",'set local role service_role','commit']);
    expect(release).toHaveBeenCalledExactlyOnceWith(false);
  });
  it('is saved with the revision that was read and the key of the approval, and the answer is compared with it',async()=>{
    const {api,told}=database(row());
    expect(await api.write(OWNER,BUSINESS,save)).toEqual(row());
    expect(told).toContain('function '+JSON.stringify([BUSINESS,3,design,null,KEY]));
    const theme={...save,name:'Summer'};
    expect(await database(row({design:null,themes:[{name:'Summer',design}]})).api.write(OWNER,BUSINESS,theme)).toMatchObject({design:null});
    for(const [input,answer] of [[save,{revision:9}],[save,{mutationId:OTHER}],[save,{design:withLogo}],[save,{design:null}],[theme,{themes:[]}],[theme,{themes:[{name:'Summer',design:withLogo}]}]] as const)
      expect(await failure(()=>database(row(answer)).api.write(OWNER,BUSINESS,input)),JSON.stringify(answer)).toBe('INTERNAL_ERROR');
  });
  it('never asks the database to keep what the page could not open, or a theme with a private logo',async()=>{
    for(const input of [{...save,design:'#bl5-broken'},{...save,design:'body{}'},{...save,design:''},{...save,name:'Summer',design:withLogo}]){
      const {api,told}=database(row());
      expect(await failure(()=>api.write(OWNER,BUSINESS,input)),input.design).toBe('INVALID_REQUEST');
      expect(told).toEqual([]);
    }
    expect(await database(row({design:withLogo})).api.write(OWNER,BUSINESS,{...save,design:withLogo})).toMatchObject({design:withLogo});
  });
  it('takes nothing of another business and no answer it does not know',async()=>{
    for(const answer of [row({tenantId:OTHER}),row({design:'javascript:alert(1)'}),row({extra:1}),row({themes:[{name:'',design}]}),undefined as unknown as object]){
      const {api,told}=database(answer);
      expect(await failure(()=>api.read(OWNER,BUSINESS))).toBe('INTERNAL_ERROR');
      expect(told.at(-1)).toBe('rollback');
    }
    const {api,told}=database(row());
    for(const [actor,tenant] of [['someone',BUSINESS],[OWNER,"' or true"]] as const)expect(await failure(()=>api.read(actor,tenant))).toBe('INVALID_REQUEST');
    expect(told).toEqual([]);
  });
  it('says what the database refused',async()=>{
    for(const [code,meant] of [['42501','FORBIDDEN'],['40001','CONFLICT'],['22023','INVALID_REQUEST'],['42883','UNSUPPORTED_CONFIG'],['XX000','INTERNAL_ERROR']] as const){
      const {api,told,release}=database(said(code));
      expect(await failure(()=>api.write(OWNER,BUSINESS,save)),code).toBe(meant);
      expect(told.at(-1)).toBe('rollback');
      expect(release).toHaveBeenCalledExactlyOnceWith(false);
    }
  });
  it('is not switched on where the server may not act as the role of browsers, which is no refusal of the owner',async()=>{
    const {api,refused,told}=database();
    refused.role=said('42501');
    expect(await failure(()=>api.read(OWNER,BUSINESS))).toBe('UNSUPPORTED_CONFIG');
    expect(told).toEqual(['begin',expect.any(String),'set local role authenticated','rollback']);
  });
  it('waits once more for a lock, and gives a broken connection back as broken',async()=>{
    const again=database(said('55P03'),row());
    expect(await again.api.read(OWNER,BUSINESS)).toEqual(row());
    expect(await failure(()=>database(said('40P01'),said('55P03'),row()).api.read(OWNER,BUSINESS))).toBe('INTERNAL_ERROR');
    const broken=database(said('57P01'));
    broken.refused.rollback=new Error('gone');
    expect(await failure(()=>broken.api.read(OWNER,BUSINESS))).toBe('INTERNAL_ERROR');
    expect(broken.release).toHaveBeenCalledExactlyOnceWith(true);
  });
});
