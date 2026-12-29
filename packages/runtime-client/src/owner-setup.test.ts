import {expect,it,vi} from 'vitest';
import {ownerSetupCapabilities,type OwnerSetupRequest} from '@lumin/contracts';
import {createOwnerSetupClient} from './owner-setup';

const data:OwnerSetupRequest={action:'create',revision:2,document:{
  step:'review',businessType:'TOURS_EXPERIENCES',source:'manual',websiteUrl:'',
  name:'Aruba Test',slug:'aruba-test',timezone:'America/Aruba',currency:'AWG',facts:[],
  answers:{allocation:'Both',schedule:'Mixed',maxGuests:'42',paymentPolicy:'Full payment'},
}};
const receipt={revision:3,document:data.document,capabilities:ownerSetupCapabilities('TOURS_EXPERIENCES'),discoveryEnabled:true,
  profile:{tenantId:'11111111-1111-4111-8111-111111111111',businessType:'TOURS_EXPERIENCES',schemaVersion:1,templateVersion:1}};
const ok=(payload:unknown)=>new Response(JSON.stringify({ok:true,data:payload}));
function fixture(){
  let generation=1;
  const http=vi.fn<typeof fetch>(),reset=vi.fn(()=>{generation++;});
  return {client:createOwnerSetupClient('https://owner-api.example.test',http,()=>({token:'synthetic-only',generation}),reset),http,reset};
}
it('requires an independent matching authenticated readback after explicit creation',async()=>{
  const {client,http}=fixture();
  http.mockResolvedValueOnce(ok(receipt)).mockResolvedValueOnce(ok(receipt));
  await expect(client.save(data)).resolves.toEqual(receipt);
  expect(http.mock.calls.map(c=>c[1]?.method)).toEqual(['POST','GET']);
  for(const [url,config] of http.mock.calls){
    expect(url).toBe('https://owner-api.example.test/api/owner-setup');
    expect(config).toMatchObject({redirect:'error',cache:'no-store',credentials:'omit',headers:{Authorization:'Bearer synthetic-only'}});
  }
});
it.each([{revision:4},{document:{...data.document,name:'Changed'}},{profile:null},{capabilities:[]}])('rejects mismatched readback %#',async change=>{
  const {client,http}=fixture();
  http.mockResolvedValueOnce(ok(receipt)).mockResolvedValueOnce(ok({...receipt,...change}));
  await expect(client.save(data)).rejects.toMatchObject({kind:'unknown'});
  expect(http).toHaveBeenCalledTimes(2);
});
it('treats expired readback as sign-out and never retries the creation',async()=>{
  const {client,http,reset}=fixture();
  http.mockResolvedValueOnce(ok(receipt)).mockResolvedValueOnce(new Response('',{status:401}));
  await expect(client.save(data)).rejects.toMatchObject({kind:'session'});
  expect(reset).toHaveBeenCalledOnce();
  expect(http).toHaveBeenCalledTimes(2);
});
it('does not let a late response expire a newer session',async()=>{
  const {client,http,reset}=fixture();
  http.mockImplementationOnce(async()=>{reset();return new Response('',{status:401});});
  await expect(client.read()).rejects.toMatchObject({kind:'session'});
  expect(reset).toHaveBeenCalledOnce();
});
it('bounds an interrupted save, retaining uncertainty with no automatic retry',async()=>{
  vi.useFakeTimers();
  try{
    const {client,http}=fixture();
    http.mockImplementationOnce(async(_,opts)=>new Promise((_,reject)=>{
      opts!.signal!.addEventListener('abort',()=>reject(Error('interrupted')));
    }));
    const result=expect(client.save(data)).rejects.toMatchObject({kind:'unknown'});
    await vi.advanceTimersByTimeAsync(12001);
    await result;
    expect(http).toHaveBeenCalledOnce();
  }finally{vi.useRealTimers();}
});
it('never accepts an unrelated or auto-confirmed website',async()=>{
  const {client,http}=fixture();
  const websiteUrl='https://owner.example.test/';
  const facts=[{key:'name',value:'Aruba Life',status:'proposed'}];
  http.mockResolvedValueOnce(ok({websiteUrl:'https://foreign.example.test/',facts}))
    .mockResolvedValueOnce(ok({websiteUrl,facts:[{...facts[0],status:'confirmed'}]}));
  await expect(client.discover(websiteUrl)).rejects.toMatchObject({kind:'dependency'});
  await expect(client.discover(websiteUrl)).rejects.toMatchObject({kind:'dependency'});
});
