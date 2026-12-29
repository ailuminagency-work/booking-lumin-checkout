import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,render,screen,waitFor} from '@testing-library/react';
import {webcrypto} from 'node:crypto';
import {MemoryRouter} from 'react-router-dom';
import {rememberPortal,forgetPortal} from '../../../../packages/runtime-client/src/portal-resume';
import {ConnectedPortal} from './ConnectedPortal';

vi.mock('../base44-staging',async importOriginal=>({
 ...await importOriginal<typeof import('../base44-staging')>(),stagingPortal:window.location.origin
}));
const tenant='11111111-1111-4111-8111-111111111111',actor='22222222-2222-4222-8222-222222222222';
const other='33333333-3333-4333-8333-333333333333';
const config={url:'https://example.supabase.co',publishableKey:'sb_publishable_synthetic',tenantId:'',bookingApiOrigin:'https://api.example.test'};
const key='booking-lumin:portal-reload:v1';
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.unstubAllEnvs();sessionStorage.clear();});

async function openTab(scenario:string){
 vi.stubEnv('VITE_PORTAL_RESUME_STAGING','true');
 vi.stubGlobal('crypto',webcrypto);
 const calls:string[]=[],messages:unknown[]=[];
 const json=(v:unknown)=>new Response(JSON.stringify(v));
 vi.stubGlobal('fetch',vi.fn<typeof fetch>(async(input,init)=>{
  const path=new URL(String(input),window.location.origin).pathname;
  if(path==='/_portal/session'){
   const action=new Headers(init?.headers).get('X-Portal-Session')!;
   calls.push(action);return new Response((scenario==='rotated'&&action==='resume'?'cd':'ab').repeat(32));
  }
  calls.push(path);
  if(path==='/auth/v1/user')return json({id:scenario==='actor'?other:actor});
  if(path==='/rest/v1/tenant_members')return json([{tenant_id:scenario==='tenant'?other:tenant,role:scenario==='role'?'STAFF':'BUSINESS_OWNER'},
   ...(scenario==='multiple'?[{tenant_id:other,role:'BUSINESS_OWNER'}]:[])]);
  return json([]);
 }));
 const token='synthetic-only-access-token';
 await rememberPortal(token,config.url,()=>true);
 const sealed=sessionStorage.getItem(key);
 forgetPortal(false);
 let channel!:Peer;
 class Peer extends EventTarget{
  constructor(){super();channel=this;}
  onmessage?:(e:MessageEvent)=>void;
  close(){}
  postMessage(message:{resumeRequest?:string}){
   messages.push(message);
   if(message.resumeRequest)queueMicrotask(()=>this.dispatchEvent(new MessageEvent('message',{data:{
     resumeResponse:message.resumeRequest,actor,tenant,sealed}})));
  }
 }
 vi.stubGlobal('BroadcastChannel',Peer);
 render(<MemoryRouter><ConnectedPortal config={config} staging/></MemoryRouter>);
 await waitFor(()=>expect(calls).toContain('resume'));
 return {channel,calls,messages,token,sealed};
}
it('opens the same owner without rotating the key, shares only ciphertext, and obeys sign out',async()=>{
 const {channel,calls,messages,token,sealed}=await openTab('same');
 expect(await screen.findByRole('heading',{name:'Dashboard'})).toBeVisible();
 expect(calls.slice(0,4)).toEqual(['begin','resume','/auth/v1/user','/rest/v1/tenant_members']);
 expect(calls.filter(action=>action==='begin')).toHaveLength(1);
 channel.dispatchEvent(new MessageEvent('message',{data:{resumeRequest:other}}));
 expect(messages).toContainEqual({resumeResponse:other,actor,tenant,sealed});
 expect(JSON.stringify(messages)).not.toContain(token);
 expect(localStorage.getItem(key)).toBeNull();
 act(()=>channel.onmessage?.(new MessageEvent('message',{data:'changed'})));
 expect(await screen.findByRole('button',{name:'Sign in'})).toBeVisible();
 expect(sessionStorage.getItem(key)).toBeNull();
});
it.each(['rotated','actor','tenant','role','multiple'])('refuses a changed %s before displaying business records',async scenario=>{
 const {calls}=await openTab(scenario);
 expect(await screen.findByRole('button',{name:'Sign in'})).toBeVisible();
 expect(screen.queryByRole('heading',{name:'Dashboard'})).toBeNull();
 expect(sessionStorage.getItem(key)).toBeNull();
 expect(calls).not.toContain('/rest/v1/services');
});
