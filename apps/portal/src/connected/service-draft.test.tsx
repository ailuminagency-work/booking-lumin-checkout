import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {webcrypto} from 'node:crypto';
import {MemoryRouter} from 'react-router-dom';
import type {OwnerInventory} from '@lumin/contracts';
import {ServiceDraftContext,ServiceDraftRecovery,type ServiceDraft} from './service-draft';
import {InventoryForm} from './InventoryForms';
import {ConnectedPortal} from './ConnectedPortal';

const actor='11111111-1111-4111-8111-111111111111',tenant='22222222-2222-4222-8222-222222222222';
const other='33333333-3333-4333-8333-333333333333';
const config={url:'https://example.supabase.co',publishableKey:'sb_publishable_synthetic',tenantId:'',bookingApiOrigin:'https://api.example.test'};
const catalog:OwnerInventory={tenantId:tenant,revision:0,businessType:'HOUSEKEEPING',currency:'USD',
  services:[],locations:[],resources:[],categories:[],lastObjectId:null,lastMutationId:null};
const button=(name:string)=>screen.findByRole('button',{name});
const click=async(name:string)=>fireEvent.click(await button(name));
const enter=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name),{target:{value}});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.unstubAllEnvs();vi.useRealTimers();sessionStorage.clear();localStorage.clear();});

async function fill(){
  fireEvent.click(await screen.findByRole('checkbox',{name:'Add-ons'},{timeout:10000}));
  await click('Continue to details');
  enter('Name','Boat care');
  enter('Duration (minutes)','90');
  await click('Add add-on');
  enter('Add-on name 1','Polish');
  enter('Add-on price 1','40.25');
}
async function signIn(){
  enter('Email','owner@example.test');
  enter('Password','synthetic');
  await click('Sign in');
  await button('Sign out');
}

it.each(['denied','saved before 401','different actor','sign out'])('restores only a matching owner after %s without replay',async scenario=>{
  vi.stubEnv('VITE_OWNER_INVENTORY_STAGING','true');
  vi.stubEnv('VITE_OWNER_SETUP_STAGING','false');
  let posts=0,reads=0,logins=0;
  let data=catalog;
  vi.stubGlobal('fetch',vi.fn<typeof fetch>(async(input,init)=>{
    const path=new URL(String(input)).pathname;
    if(path==='/auth/v1/token')return Response.json({access_token:'synthetic-'+(++logins)});
    if(path==='/auth/v1/user')return Response.json({id:logins>1&&scenario==='different actor'?other:actor});
    if(path==='/rest/v1/tenant_members')return Response.json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]);
    if(path==='/api/owner-inventory'){
      if(init?.method==='POST'){
        posts++;
        if(scenario==='saved before 401'){
          const request=JSON.parse(String(init.body));
          data={...data,revision:1,lastMutationId:request.idempotencyKey,lastObjectId:other,services:[{...request.service,id:other}]};
          return Response.json({ok:true,data});
        }
        return new Response(null,{status:401});
      }
      reads++;
      if(scenario==='saved before 401'&&reads===2)return new Response(null,{status:401});
      return Response.json({ok:true,data});
    }
    return Response.json([]);
  }));
  render(<MemoryRouter initialEntries={['/services/new']}><ConnectedPortal config={config} staging/></MemoryRouter>);
  await signIn();
  await fill();
  enter('Price','110.50');
  await click('Review service');
  await click(scenario==='sign out'?'Sign out':'Save service');
  await button('Sign in');
  expect(screen.queryByDisplayValue('Boat care')).toBeNull();
  expect(JSON.stringify([sessionStorage,localStorage])).not.toContain('Boat care');
  await signIn();
  if(scenario==='denied'){
    await click('Restore service draft');
    await click('Continue to details');
    expect(screen.getByLabelText('Name')).toHaveValue('Boat care');
    expect(screen.getByLabelText('Price')).toHaveValue('110.50');
    expect(screen.getByLabelText('Add-on price 1')).toHaveValue('40.25');
    await click('Review service');
    await button('Save service');
  }else if(scenario==='saved before 401'){
    expect(await screen.findByText(/catalog changed during sign-in/)).toBeVisible();
    expect(screen.queryByRole('button',{name:'Restore service draft'})).toBeNull();
    await click('Discard draft');
    await screen.findByText('Boat care');
  }else{
    await click('Continue to details');
    expect(screen.getByLabelText('Name')).toHaveValue('');
  }
  expect(posts).toBe(scenario==='sign out'?0:1);
  expect(reads).toBeGreaterThanOrEqual(2);
});

function pending(patch:Partial<ServiceDraft>={}){
  const recovery=new ServiceDraftRecovery('origin');
  recovery.watch(actor,()=>({tenant,revision:0,id:null,currency:'USD',businessType:'HOUSEKEEPING',
    sections:{image:true,description:true,addons:false,questions:false,notes:false},fields:[['name','Boat care']],submitted:false,...patch}));
  recovery.expire();
  return recovery;
}
it('rejects malformed draft fields, revision and section flags before storing or rendering',async()=>{
  const invalid:unknown[]=[{revision:'0'},{revision:-1},{id:['x']},{sections:{image:'on'}},{fields:[['name',123]]},
    {fields:[['password','x']]},{fields:[['question','invalid option']]},{fields:[['a-kind','unsupported']]},
    {fields:[['name','ok','extra']]},{fields:[['name','x'.repeat(2001)]]},{submitted:0}];
  for(const patch of invalid)expect(await pending(patch as Partial<ServiceDraft>).reauthenticate(actor,[tenant])).toBeUndefined();
});
it('discards old or malformed handoffs without contacting the session function',async()=>{
  const fetcher=vi.fn();
  vi.stubGlobal('fetch',fetcher);
  const iv=Array(12).fill(1),cipher=Array(32).fill(2),id='a'.repeat(32);
  for(const parts of [[iv,cipher],['not-an-id',iv,cipher],[id,iv,['x',...cipher]],[id,iv,[]],[id,iv,cipher,'unexpected']]){
    sessionStorage.setItem('booking-lumin:service-draft:v1',JSON.stringify(parts));
    expect(await new ServiceDraftRecovery('origin').reauthenticate(actor,[tenant],'binding')).toBeUndefined();
    expect(sessionStorage.length).toBe(0);
  }
  expect(fetcher).not.toHaveBeenCalled();
});
it('binds each Google handoff to an independent key and cannot restore without it',async()=>{
  vi.stubGlobal('crypto',webcrypto);
  const keys=new Map<string,string>();
  vi.stubGlobal('fetch',vi.fn<typeof fetch>(async(_,init)=>{
    const headers=new Headers(init?.headers),id=headers.get('X-Portal-Draft')!;
    if(headers.get('X-Portal-Session')==='draft-begin')keys.set(id,keys.size?'cd'.repeat(32):'ab'.repeat(32));
    const key=keys.get(id);
    if(headers.get('X-Portal-Session')==='draft-consume')keys.delete(id);
    return key?new Response(key):new Response(null,{status:204});
  }));
  const key='booking-lumin:service-draft:v1';
  await pending().beforeGoogle('first');
  const first=sessionStorage.getItem(key)!;
  await pending({fields:[['name','Cabin care']]}).beforeGoogle('second');
  const second=sessionStorage.getItem(key)!;
  expect(keys.size).toBe(2);
  for(const [sealed,state,name] of [[first,'first','Boat care'],[second,'second','Cabin care']] as const){
    sessionStorage.setItem(key,sealed);
    const recovery=new ServiceDraftRecovery('origin');
    await recovery.reauthenticate(actor,[tenant],state);
    expect(recovery.take(actor,catalog,null)?.fields).toEqual([['name',name]]);
    sessionStorage.setItem(key,sealed);
    expect(await recovery.reauthenticate(actor,[tenant],state)).toBeUndefined();
  }
  expect(keys.size).toBe(0);
});
it('restores incomplete form fields and added rows only after consent and keeps validation',async()=>{
  const recovery=new ServiceDraftRecovery('origin');
  const save=vi.fn();
  const editor=()=><ServiceDraftContext.Provider value={{recovery,actor}}>
    <InventoryForm target={{action:'service'}} data={catalog} busy={false} save={save} cancel={()=>{}}/>
  </ServiceDraftContext.Provider>;
  const original=render(editor());
  await fill();
  enter('Price','12.');
  recovery.expire();original.unmount();
  await recovery.reauthenticate(actor,[tenant]);
  render(editor());
  expect(screen.queryByDisplayValue('Boat care')).toBeNull();
  await click('Restore service draft');
  await click('Continue to details');
  expect(screen.getByLabelText('Add-on name 1')).toHaveValue('Polish');
  expect(screen.getByLabelText('Price')).toHaveValue('12.');
  await click('Review service');
  expect(await screen.findByRole('alert')).toHaveTextContent('Price');
  expect(save).not.toHaveBeenCalled();
});
it('refuses different target, business, revision, logout and expired draft',async()=>{
  vi.useFakeTimers();
  const recovery=pending();
  expect(recovery.offer(actor,catalog,other)).toBeUndefined();
  expect(recovery.offer(actor,{...catalog,tenantId:other},null)).toBeUndefined();
  expect(recovery.take(actor,{...catalog,revision:1},null)).toBeUndefined();
  expect(await pending().reauthenticate(actor,[other])).toBeUndefined();
  const cleared=pending();cleared.clear();
  expect(await cleared.reauthenticate(actor,[tenant])).toBeUndefined();
  const expired=pending();vi.advanceTimersByTime(600000);
  expect(await expired.reauthenticate(actor,[tenant])).toBeUndefined();
});
it('returns from a verified Google callback to the exact edited service after re-reading owner access',async()=>{
  vi.stubGlobal('crypto',webcrypto);
  vi.stubEnv('VITE_OWNER_INVENTORY_STAGING','true');
  vi.stubEnv('VITE_OWNER_SETUP_STAGING','false');
  const item={id:other,name:'Existing service',description:'',active:true,price:1000,taxRateBp:0,
    durationMinutes:45,capacity:1,mode:'TIME_SLOT_SERVICE',turnaroundMinutes:0,locationId:null,categoryId:null,
    resourceId:null,addons:[],questions:[],rental:null,detailing:null};
  const calls:string[]=[];
  vi.stubGlobal('fetch',vi.fn<typeof fetch>(async(input,init)=>{
    const path=new URL(String(input),window.location.origin).pathname;
    calls.push(path);
    if(path==='/_portal/session')return new Response('ab'.repeat(32));
    if(path==='/auth/v1/token')return Response.json({access_token:'synthetic'});
    if(path==='/auth/v1/user')return Response.json({id:actor});
    if(path==='/rest/v1/tenant_members')return Response.json([{tenant_id:other,role:'BUSINESS_OWNER'},{tenant_id:tenant,role:'BUSINESS_OWNER'}]);
    if(path==='/api/owner-inventory'){
      expect(init?.method).toBe('GET');
      expect(new URL(String(input)).searchParams.get('tenantId')).toBe(tenant);
      return Response.json({ok:true,data:{...catalog,services:[item]}});
    }
    return Response.json([]);
  }));
  const old=new ServiceDraftRecovery(JSON.stringify([config.url,config.bookingApiOrigin]));
  old.watch(actor,()=>({tenant,revision:0,id:other,currency:'USD',businessType:'HOUSEKEEPING',
    sections:{image:false,description:true,addons:false,questions:false,notes:false},fields:[['name','Draft edit']],submitted:false}));
  old.expire();
  await old.beforeGoogle('binding');
  sessionStorage.setItem('booking-lumin-google-oauth-state','binding');
  sessionStorage.setItem('booking-lumin-google-oauth-verifier','v'.repeat(64));
  window.history.replaceState(null,'','/?code=owner-code&state=provider&booking_lumin_google_oauth_state=binding');
  render(<MemoryRouter><ConnectedPortal config={config} staging/></MemoryRouter>);
  await click('Restore service draft');
  await click('Continue to details');
  expect(screen.getByLabelText('Name')).toHaveValue('Draft edit');
  expect(screen.getByLabelText('Price')).toHaveValue('10.00');
  expect(calls.slice(0,5)).toEqual(['/_portal/session','/auth/v1/token','/auth/v1/user','/rest/v1/tenant_members','/_portal/session']);
  expect(calls.filter(path=>path==='/api/owner-inventory')).toHaveLength(1);
});
it.each(['same','user','state','authority','membership','logout','rotated'])('limits Google handoff to the bound callback and signed-in owner (%s)',async scenario=>{
  vi.stubGlobal('crypto',webcrypto);
  const calls:string[]=[];
  vi.stubGlobal('fetch',vi.fn<typeof fetch>(async(_,init)=>{
    const action=new Headers(init?.headers).get('X-Portal-Session')!;
    calls.push(action);
    expect(init?.body).toBeUndefined();
    return new Response((scenario==='rotated'&&action==='draft-consume'?'ef':'ab').repeat(32));
  }));
  const old=pending();
  await old.beforeGoogle('binding');
  expect(sessionStorage.length).toBe(1);
  expect(localStorage.length).toBe(0);
  for(const secret of ['Boat care',tenant,actor,'binding'])expect(JSON.stringify(sessionStorage)).not.toContain(secret);
  if(scenario==='logout')old.clear();
  const recovery=new ServiceDraftRecovery(scenario==='authority'?'other':'origin');
  const result=await recovery.reauthenticate(scenario==='user'?other:actor,scenario==='membership'?[]:[tenant],
    scenario==='state'?'another':'binding');
  expect(sessionStorage.length).toBe(0);
  if(scenario==='same'){
    expect(result).toEqual({tenant,path:'/services/new'});
    expect(calls).toEqual(['draft-begin','draft-consume']);
    expect(recovery.take(actor,catalog,null)?.fields).toEqual([['name','Boat care']]);
    expect(recovery.take(actor,catalog,null)).toBeUndefined();
  }else expect(result).toBeUndefined();
});
