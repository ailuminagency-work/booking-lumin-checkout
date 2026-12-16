import {it,expect,vi} from 'vitest';
import {type ChangeWebsite, type SiteProfile,WebsiteWorkspace,WebsiteOrigin} from '@lumin/workflow';
import {createSettingsClient} from './settings';

const id=(i:number)=>'58d6090e-9654-4c42-a514-'+String(i).padStart(12,'0');
const tenantId=id(1),serviceId=id(2),origin='https://charter.example.test';
const profile:SiteProfile={origin,platform:'generic',headingFont:'Cal Sans',bodyFont:'Inter',
  primary:'#033d4a',secondary:'#012830',surface:'#faf8f0',text:'#191919',spacing:12,radius:24,button:'pill',
  input:'outlined',motion:'subtle',card:'flat',mobile:390,tablet:810,desktop:1200,componentRefs:[]};
const save:ChangeWebsite={action:'save',revision:0,serviceId,profile,idempotencyKey:id(3)};
const pin={installationId:id(4),versionId:id(5)};
const install:ChangeWebsite={action:'install',revision:1,serviceId,...pin,idempotencyKey:id(6)};
const saved={tenantId,serviceId,profile,revision:1,lastMutationId:id(3),health:'UNKNOWN',installation:null,issues:[]};
const installed={...saved,revision:2,lastMutationId:id(6),installation:{...pin,siteId:id(7),origin,compatibility:1}};

function setup(data:unknown){
  const actor={generation:1,token:'synthetic'};
  const transport=vi.fn(async(_:RequestInfo|URL,opts?:RequestInit)=>{
    if(opts?.method==='POST')throw new TypeError('lost response');
    return Response.json({ok:true,data});
  });
  return {actor,transport,client:createSettingsClient('https://api.example.test',transport,()=>actor,vi.fn())};
}
it.each([[save,saved],[install,installed]] as const)('reconciles lost responses with a fresh read',async(input,truth)=>{
  const {client,transport}=setup(truth);
  expect(await client.changeWebsite(tenantId,input)).toEqual(truth);
  expect(transport.mock.calls.map(c=>c[1]?.method)).toEqual(['POST','GET']);
});
it.each([{tenantId:id(9)},{serviceId:id(9)},{lastMutationId:id(9)},{revision:1},
  {installation:{...installed.installation,versionId:id(9)}},{installation:{...installed.installation,origin:'https://other.example.test'}},
  {health:'BROKEN'},{health:'UPDATE_REQUIRED'},{installation:null},{profile:null}])('rejects mismatched installation readback %o',async patch=>{
  const {client}=setup({...installed,...patch});
  await expect(client.changeWebsite(tenantId,install)).rejects.toMatchObject({kind:'unknown'});
});
it('rejects changed presentation or an authentication switch',async()=>{
  const {client,actor}=setup({...saved,profile:{...profile,primary:'#000000'}});
  await expect(client.changeWebsite(tenantId,save)).rejects.toMatchObject({kind:'unknown'});
  const pending=client.changeWebsite(tenantId,save);
  actor.generation++;
  await expect(pending).rejects.toMatchObject({kind:'session'});
});
it('allows another owner to read a verified installation without accepting it as their own write',async()=>{
  const other={...installed,health:'HEALTHY',lastMutationId:null};
  const {client}=setup(other);
  await expect(client.website(tenantId,serviceId)).resolves.toEqual(other);
  await expect(client.changeWebsite(tenantId,install)).rejects.toMatchObject({kind:'unknown'});
});
it('rejects implausible healthy receipts',()=>{
  for(const patch of [{revision:1},{issues:['Drift']},{profile:null},{installation:null}]){
    expect(WebsiteWorkspace.safeParse({...installed,...patch,health:'HEALTHY'}).success).toBe(false);
  }
});
it.each([origin+':0',origin+':443',origin+'/path','https://*.example.test','null','ftp://x.example.test'])(
  'requires a canonical permitted website origin',s=>expect(WebsiteOrigin.safeParse(s).success).toBe(false));


it('accepts only positive server test-booking evidence on a current verified installation',async()=>{
  const verified={...installed,health:'HEALTHY',testBookingAvailable:true};
  const {client}=setup(verified);
  expect(await client.website(tenantId,serviceId)).toEqual(verified);
  for(const patch of [{health:'UNKNOWN'},{health:'BROKEN'},{health:'UPDATE_REQUIRED'},{installation:null},
    {profile:null},{issues:['Drift']},{testBookingAvailable:false},{testBookingAvailable:'true'}]){
    expect(WebsiteWorkspace.safeParse({...verified,...patch}).success).toBe(false);
    await expect(setup({...verified,...patch}).client.website(tenantId,serviceId)).rejects.toMatchObject({kind:'dependency'});
  }
  expect((await setup(installed).client.website(tenantId,serviceId)).testBookingAvailable).toBeUndefined();
});
