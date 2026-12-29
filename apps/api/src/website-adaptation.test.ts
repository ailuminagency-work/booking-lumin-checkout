import type {Pool} from 'pg';
import {describe,expect,it,vi} from 'vitest';
import type {ChangeWebsite} from '@lumin/workflow';
import {createWebsiteApi} from './website-adaptation';

const id=(n:number)=>'e93ca090-f51f-4a41-8023-'+String(n).padStart(12,'0');
const actor=id(1),tenant=id(2),serviceId=id(3),site=id(4);
const origin='https://charters.wave6.example.test',checkout='https://checkout.wave6.example.test';
function fixture(response:unknown){
  const release=vi.fn();
  const query=vi.fn(async(sql:string)=>{
    if(!sql.startsWith('select public.'))return {rows:[]};
    if(response instanceof Error)throw response;
    return {rows:[{state:response}]};
  });
  const connect=vi.fn(async()=>({query,release}));
  return {api:createWebsiteApi({connect} as unknown as Pool,checkout),query,release,connect};
}

describe('website adaptation boundaries',()=>{
  it.each(['','*','null',origin+'/','https://127.0.0.1','https://localhost',
    'https://host.local','https://*.wave6.example.test','http://host.example.test',
    'https://test@example.test',origin+'?query','#fragment'])('refuses invalid Origin %s before lookup',async source=>{
    const {api,connect}=fixture(null);
    await expect(api.session(source,site)).rejects.toMatchObject({code:'FORBIDDEN'});
    expect(connect).not.toHaveBeenCalled();
  });
  it('keeps operational data and user-assigned identity out of profile writes',async()=>{
    const {api,connect}=fixture(null);
    const base={serviceId,revision:1,idempotencyKey:id(5),action:'save'};
    const profile={origin,platform:'generic',headingFont:'Serif',bodyFont:'Inter',
      primary:'#004242',secondary:'#00aaaa',text:'#001822',surface:'#ffffff',
      radius:12,spacing:12,button:'solid',input:'outlined',card:'flat',motion:'none',
      mobile:375,tablet:768,desktop:1280,componentRefs:[]};
    for(const change of [
      {...base,profile:{...profile,price:100}},
      {...base,profile:{...profile,bookingState:'confirmed'}},
      {...base,profile:{...profile,desktop:640}},
      {...base,profile:{...profile,text:profile.surface}},
      {...base,profile:{...profile,componentRefs:['Unknown']}},
      {...base,profile,tenantId:tenant},
      {...base,profile,siteId:site},
      {...base,profile,role:'BUSINESS_OWNER'},
      {...base,action:'install',versionId:id(6)},
      {...base,action:'install',installationId:id(7),versionId:id(6),health:'HEALTHY'},
    ]){
      await expect(api.write(actor,tenant,change as ChangeWebsite)).rejects.toMatchObject({code:'INVALID_REQUEST'});
    }
    expect(connect).not.toHaveBeenCalled();
  });
  it('never issues a checkout preview on an unverified site response',async()=>{
    const {api,query,release}=fixture({tenantId:tenant,serviceId,publicationRevision:2,siteId:site,token:'private'});
    await expect(api.session(origin,site)).rejects.toMatchObject({code:'INTERNAL_ERROR'});
    expect(query).toHaveBeenCalledWith(expect.stringContaining('public.website_preview'),[site,origin,checkout,null]);
    expect(query).not.toHaveBeenCalledWith(expect.stringContaining('public.owner_journey_session'),expect.anything());
    expect(query).toHaveBeenLastCalledWith('rollback');
    expect(release).toHaveBeenCalledWith(false);
  });
  it.each([['42501','FORBIDDEN'],['40001','CONFLICT'],['08006','INTERNAL_ERROR']])(
    'bounds lookup failure %s without disclosing private details',async(code,expected)=>{
      const {api,query}=fixture(Object.assign(new Error('private failure'),{code}));
      await expect(api.session(origin,site)).rejects.toMatchObject({code:expected,message:expected});
      expect(query).toHaveBeenLastCalledWith('rollback');
    });
});
