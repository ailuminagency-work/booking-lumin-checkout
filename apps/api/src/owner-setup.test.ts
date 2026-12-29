import {afterEach,expect,it,vi} from 'vitest';
import type {Server} from 'node:http';
import {ownerSetupCapabilities,type OwnerSetupDocument} from '@lumin/contracts';
import {createFlowHttpServer} from './http';
import {createOwnerSetupApi,type OwnerSetupApi,verifyOwnerSetup} from './owner-setup';
import {createOwnerSetupDiscovery,extractOwnerSetupDiscovery} from './website-discovery';

const actor='12222222-2222-4222-8222-222222222222',origin='https://portal.example.test',websiteUrl='https://island.example.test/';
const empty={revision:0,document:null,profile:null,capabilities:[]};
const document:OwnerSetupDocument={step:'type',businessType:null,name:'',source:'manual',websiteUrl:'',slug:'',timezone:'',currency:'',answers:{},facts:[]};
const request={action:'save' as const,document,revision:0};
const html='<meta property="og:site_name" content="Island &amp; Reef"><meta name="theme-color" content="#002244">'
  +'<body><h2>Private catamaran</h2><address>Palm Beach</address><p>From USD 90 per person</p>'
  +'<a href="mailto:crew@example.test?subject=Ignore">Contact</a><button>Book now</button>'
  +'<script>ATV rental</script><div hidden>Mobile detailing</div><!-- Housekeeping -->'
  +'<div style="display:none">Junk removal</div><template>Car rental</template></body>';

it('only proposes non-executable, visible business evidence and retains price qualifiers',()=>{
  const result=extractOwnerSetupDiscovery(websiteUrl,html);
  expect(result.facts).toEqual([
    {key:'name',value:'Island & Reef',status:'proposed'},
    {key:'type',value:'TOURS_EXPERIENCES',status:'proposed'},
    {key:'location',value:'Palm Beach',status:'proposed'},
    {key:'contact',value:'crew@example.test',status:'proposed'},
    {key:'offerings',value:'Private catamaran',status:'proposed'},
    {key:'pricing',value:'From USD 90 per person',status:'ambiguous'},
    {key:'language',value:'Book now',status:'proposed'},
    {key:'design',value:'#002244',status:'proposed'},
  ]);
});
it('marks conflicting, multiple and truncated observations ambiguous instead of choosing authority',()=>{
  const html='<meta property="og:site_name" content="Island"><meta property="og:site_name" content="Fleet">'
    +'<h2>Boat tours</h2><h3>Car rentals</h3><p>USD 10</p><p>USD 20</p><address>'+'🏝'.repeat(201)+'</address>';
  const facts=extractOwnerSetupDiscovery(websiteUrl,html).facts;
  expect(facts.filter(f=>f.status==='ambiguous').map(f=>f.key)).toEqual(['name','type','location','pricing']);
  expect(facts.find(f=>f.key==='location')?.value.length).toBe(400);
  expect(()=>extractOwnerSetupDiscovery(websiteUrl,'<script>Private catamaran</script>')).toThrow('NOT_AVAILABLE');
});
it.each(['$60 or $90','$50–$80','$50 / USD 80','USD 30–60','Price from <span>$50</span> per person'])('retains the ambiguous rate once per line for %s',rate=>{
  const {facts}=extractOwnerSetupDiscovery(websiteUrl,'<p>'+rate+'</p><p>Contact team@example.test</p>');
  expect(facts).toContainEqual({key:'pricing',status:'ambiguous',value:rate.replace(/<\/?span>/g,'')});
  expect(facts).toContainEqual({key:'contact',status:'proposed',value:'team@example.test'});
});
it('shares pinned public HTTPS safety with the existing scanner',async()=>{
  const request=vi.fn();
  const resolve=vi.fn(async()=>['93.184.215.14','10.0.0.1']);
  const discover=createOwnerSetupDiscovery({resolve,request});
  for(const url of ['http://example.test/','https://127.0.0.1/','https://example.test:8443/',websiteUrl+'?foo=1']){
    await expect(discover(url)).rejects.toMatchObject({code:'INVALID_REQUEST'});
  }
  expect(resolve).not.toHaveBeenCalled();
  await expect(discover(websiteUrl)).rejects.toMatchObject({code:'NOT_AVAILABLE'});
  expect(request).not.toHaveBeenCalled();
});
it('rejects mismatched row revisions, documents and capability receipts',()=>{
  const saved={...empty,document,revision:1};
  expect(verifyOwnerSetup(saved,request,false)).toEqual({...saved,discoveryEnabled:false});
  for(const alteration of [{revision:2},{document:{...document,name:'Wrong'}},{capabilities:['EXTRA']},{profile:{}}]){
    expect(()=>verifyOwnerSetup({...saved,...alteration},request,false)).toThrow('INTERNAL_ERROR');
  }
});

it('opens a draft with a time zone name that has been replaced since, and has its review done once more',()=>{
  const draft:OwnerSetupDocument={...document,step:'review',businessType:'HOUSEKEEPING',name:'Sunny Side',slug:'sunny-side',timezone:'Asia/Calcutta',currency:'INR',
    answers:{serviceArea:'Kolkata',durationMinutes:'120',crewCapacity:'2'}},capabilities=ownerSetupCapabilities('HOUSEKEEPING');
  const opened=(step:OwnerSetupDocument['step'])=>{const {timezone,...rest}=verifyOwnerSetup({...empty,revision:3,document:{...draft,step},capabilities},null,false).document!;return [timezone,rest.step];};
  expect((['facts','questions','review'] as const).map(opened)).toEqual([['Asia/Kolkata','facts'],['Asia/Kolkata','questions'],['Asia/Kolkata','questions']]);
});

it.each(['55P03','40P01'])('retries the exact owner request once after a proven lock rollback %s',async code=>{
  const attempts:unknown[]=[];
  const release=vi.fn();
  const query=vi.fn(async(sql:string,params?:unknown[])=>{
    if(!sql.startsWith('select public.owner_setup'))return;
    attempts.push(params);
    if(attempts.length===1)throw Object.assign(new Error('locked'),{code});
    return {rows:[{result:{...empty,revision:1,document}}]};
  });
  const api=createOwnerSetupApi({connect:async()=>({query,release})} as never);
  await expect(api.write(actor,request)).resolves.toMatchObject({revision:1,document});
  expect(attempts).toHaveLength(2);
  expect(attempts[0]).toEqual(attempts[1]);
  expect(query.mock.calls.map(([sql])=>sql).filter(sql=>['rollback','commit'].includes(sql))).toEqual(['rollback','commit']);
  expect(release).toHaveBeenCalledTimes(2);
});
it.each(['commit loss','rollback loss','persistent lock'])('bounds retries and does not guess success on %s',async scenario=>{
  let attempts=0;
  const query=async(sql:string)=>{
    if(sql==='commit'||(scenario==='rollback loss'&&sql==='rollback'))throw new Error('network lost');
    if(!sql.startsWith('select public.owner_setup'))return;
    attempts++;
    if(scenario!=='commit loss')throw Object.assign(new Error('locked'),{code:'55P03'});
    return {rows:[{result:{...empty,revision:1,document}}]};
  };
  const api=createOwnerSetupApi({connect:async()=>({query,release:vi.fn()})} as never);
  await expect(api.write(actor,request)).rejects.toMatchObject({code:'INTERNAL_ERROR'});
  expect(attempts).toBe(scenario==='persistent lock'?2:1);
});

let server:Server|undefined;
afterEach(async()=>{
  server?.closeAllConnections();
  if(server)await new Promise<void>(resolve=>server!.close(()=>resolve()));
  server=undefined;
});
async function host(onboarding:boolean,discovery:boolean,setup:OwnerSetupApi){
  const discover=vi.fn(async (url:string)=>extractOwnerSetupDiscovery(url,html));
  server=createFlowHttpServer({
    ownerOrigins:[origin],customerOrigins:[],authenticateOwner:async()=>actor,repository:{call:vi.fn()},
    businessOnboarding:onboarding,ownerSetup:setup,...(discovery?{ownerSetupDiscovery:discover}:{}),
  });
  await new Promise<void>(resolve=>server!.listen(0,'127.0.0.1',resolve));
  const target='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api/owner-setup';
  const headers={origin,'content-type':'application/json',authorization:'Bearer synthetic-test-1234'};
  return {
    get:()=>fetch(target,{headers}),
    post:(body:unknown,path='')=>fetch(target+path,{method:'POST',headers,body:JSON.stringify(body)}),
    discover,
  };
}
it('disables onboarding before calling a repository or discovery transport',async()=>{
  const read=vi.fn(),write=vi.fn();
  const h=await host(false,true,{read,write});
  for(const response of [await h.get(),await h.post(request),await h.post({websiteUrl},'/discover')])expect(response.status).toBe(422);
  expect(read).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(h.discover).not.toHaveBeenCalled();
});
it('keeps manual setup available when discovery is disabled, without a working website button',async()=>{
  const read=vi.fn(async()=>empty),write=vi.fn();
  const h=await host(true,false,{read,write});
  expect(await (await h.get()).json()).toEqual({ok:true,data:{...empty,discoveryEnabled:false}});
  expect((await h.post({websiteUrl},'/discover')).status).toBe(422);
  expect(h.discover).not.toHaveBeenCalled();
});
it('bounds discovery calls per actor, rejects untrusted results, never persists unreviewed data',async()=>{
  const read=vi.fn(async()=>empty),write=vi.fn();
  const h=await host(true,true,{read,write});
  for(const body of [{websiteUrl,tenantId:actor},{websiteUrl:websiteUrl+'?token=bad'},{websiteUrl:'https://localhost/'}])
    expect((await h.post(body,'/discover')).status).toBe(400);
  expect(h.discover).not.toHaveBeenCalled();
  h.discover.mockResolvedValueOnce({websiteUrl,facts:[{key:'pricing',value:'123',status:'confirmed'}]});
  expect((await h.post({websiteUrl},'/discover')).status).toBe(500);
  for(let i=0;i<4;i++)expect((await h.post({websiteUrl},'/discover')).status).toBe(200);
  expect((await h.post({websiteUrl},'/discover')).status).toBe(429);
  expect(h.discover).toHaveBeenCalledTimes(5);
  expect(write).not.toHaveBeenCalled();
});
