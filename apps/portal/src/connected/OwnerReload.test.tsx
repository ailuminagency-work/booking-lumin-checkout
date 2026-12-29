import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {webcrypto} from 'node:crypto';
import {MemoryRouter,useLocation} from 'react-router-dom';
import {rememberPortal} from '../../../../packages/runtime-client/src/portal-resume';
import {ConnectedPortal} from './ConnectedPortal';
import {rememberProcessorJourney,rememberRouteReloadTenant} from './route-reload-hint';

vi.mock('../base44-staging',async importOriginal=>({
 ...await importOriginal<typeof import('../base44-staging')>(),stagingPortal:window.location.origin
}));
const tenant='11111111-1111-4111-8111-111111111111',user='22222222-2222-4222-8222-222222222222',second='44444444-4444-4444-8444-444444444444';
const config={url:'https://example.supabase.co',publishableKey:'sb_publishable_synthetic',tenantId:'',bookingApiOrigin:'https://api.example.test'};
const key='booking-lumin:portal-reload:v1',token='synthetic-private-session-credential';
/** What is asked after a reload, one after the other. */
const ASKED={keeper:'/_portal/session',user:'/auth/v1/user',memberships:'/rest/v1/tenant_members',profile:'/api/business-profile'};
type Step=keyof typeof ASKED;
/** The connection fails, takes too long, or an answer with this status comes back. */
type Failure='connection'|'time'|number|[number,object];

let broken:[Step,Failure]|undefined,memberships:{tenant_id:string;role:string}[],calls:string[],posted:unknown[],channel:Tab;
class Tab extends EventTarget{
 static sealed:string|null=null;
 onmessage?:(event:MessageEvent)=>void;
 constructor(){super();channel=this;}
 close(){}
 postMessage(message:string|{resumeRequest?:string}){
  posted.push(message);
  const id=typeof message==='object'&&message.resumeRequest;
  if(id&&Tab.sealed)queueMicrotask(()=>this.dispatchEvent(new MessageEvent('message',{data:{resumeResponse:id,actor:user,tenant,sealed:Tab.sealed}})));
 }
}
beforeEach(()=>{
 for(const flag of ['OWNER_SETUP','OPERATING_SETTINGS','OWNER_INVENTORY','OWNER_CALENDAR','OWNER_JOURNEY'])vi.stubEnv('VITE_'+flag+'_STAGING','true');
 vi.stubGlobal('crypto',webcrypto);vi.stubGlobal('BroadcastChannel',Tab);
 broken=undefined;calls=[];posted=[];Tab.sealed=null;memberships=[tenant,second].map(tenant_id=>({tenant_id,role:'BUSINESS_OWNER'}));
 vi.stubGlobal('fetch',vi.fn<typeof fetch>(async(input,init)=>{
  const url=new URL(String(input),window.location.origin),action=new Headers(init?.headers).get('X-Portal-Session');
  calls.push(action??url.pathname);
  const json=(value:unknown,status=200)=>new Response(status===204?null:JSON.stringify(value),{status});
  if(broken&&url.pathname===ASKED[broken[0]]&&action!=='begin'&&action!=='end'){
   const [,how]=broken;
   if(how==='connection')throw new TypeError('Failed to fetch');
   if(how==='time')throw new DOMException('The operation timed out.','TimeoutError');
   return typeof how==='number'?json({},how):json(how[1],how[0]);
  }
  if(url.pathname===ASKED.keeper)return new Response('ab'.repeat(32));
  if(url.pathname===ASKED.user)return json({id:user});
  if(url.pathname===ASKED.memberships)return json(memberships);
  if(url.pathname===ASKED.profile)return json({ok:true,data:{tenantId:url.searchParams.get('tenantId'),schemaVersion:1,templateVersion:1,businessType:'HOUSEKEEPING'}});
  return url.pathname.startsWith('/rest/v1/')?json([]):json({},503);
 }));
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.unstubAllEnvs();sessionStorage.clear();});

const Where=()=>{const {pathname,search}=useLocation();return <output data-testid="where">{pathname+search}</output>;};
/** The page after the browser has loaded it again. The owner had chosen their second business. */
async function reload(at='/embed'){
 await rememberPortal(token,config.url,()=>true);
 rememberRouteReloadTenant(second);
 calls=[];
 render(<MemoryRouter initialEntries={[at]}><ConnectedPortal config={config} staging/><Where/></MemoryRouter>);
}
const again=()=>screen.findByRole('button',{name:'Try again'});
/** Nothing of a business is on the page, and none was asked for its records. */
function nothingShown(){
 for(const name of ['Dashboard','Booking Form'])expect(screen.queryByRole('heading',{name})).toBeNull();
 expect(screen.queryByLabelText('Business')).toBeNull();
 expect(document.body.textContent).not.toMatch(/11111111|44444444/);
 expect(calls).not.toContain('/rest/v1/services');expect(calls).not.toContain('/rest/v1/bookings');
}

const STEPS=Object.keys(ASKED) as Step[];
it.each(STEPS.flatMap(step=>(['connection','time',429,503] as Failure[]).map(how=>[step,how] as const)))
('nobody is signed out when the %s gives no answer (%s): the owner tries again and is where they were',async(step,how)=>{
 broken=[step,how];
 await reload();
 await again();
 expect(screen.getByRole('alert')).toHaveTextContent('This has not signed you out.');
 expect(screen.queryByLabelText('Password')).toBeNull();
 nothingShown();
 expect(sessionStorage.getItem(key)).not.toBeNull();
 expect(JSON.stringify({...sessionStorage})).not.toContain(token);
 // Still nothing: it can be tried as often as it takes, and each time everything is asked again.
 calls=[];
 fireEvent.click(await again());
 await waitFor(()=>expect(calls).toEqual(['resume',...STEPS.slice(1,STEPS.indexOf(step)+1).map(name=>ASKED[name])]));
 await again();
 nothingShown();
 broken=undefined;
 fireEvent.click(await again());
 await screen.findByRole('button',{name:'Sign out'});
 expect(screen.getByLabelText('Business')).toHaveValue(second);
 expect(screen.getByTestId('where')).toHaveTextContent('/embed');
 expect(screen.queryByRole('button',{name:'Try again'})).toBeNull();
});

it.each<[string,Step,Failure]>([
 ['the browser has no session any more','keeper',204],['another site asks','keeper',403],
 ['the sign-in has expired','user',401],['the sign-in service refuses the account','user',403],
 ['the memberships are refused as expired','memberships',401],['the memberships are refused','memberships',403],
 ['the API refuses the sign-in','profile',[401,{ok:false,code:'UNAUTHENTICATED'}]],['the owner may not see the business','profile',[403,{ok:false,code:'FORBIDDEN'}]],
])('the sign-in ends when %s',async(_,step,how)=>{
 broken=[step,how];
 await reload();
 expect(await screen.findByRole('button',{name:'Sign in'})).toBeEnabled();
 expect(screen.getByRole('alert')).toHaveTextContent('Please sign in again to view your business records.');
 expect(screen.queryByRole('button',{name:'Try again'})).toBeNull();
 nothingShown();
 expect(sessionStorage.getItem(key)).toBeNull();
});
it('the sign-in ends when what the browser has kept cannot be read',async()=>{
 await rememberPortal(token,config.url,()=>true);
 sessionStorage.setItem(key,JSON.stringify([[1],[2]]));
 render(<MemoryRouter><ConnectedPortal config={config} staging/></MemoryRouter>);
 expect(await screen.findByRole('button',{name:'Sign in'})).toBeEnabled();
 expect(sessionStorage.getItem(key)).toBeNull();
});
it('the sign-in ends when it has expired by the time the connection is back',async()=>{
 broken=['profile','connection'];
 await reload();
 await again();
 broken=['user',401];
 fireEvent.click(await again());
 expect(await screen.findByRole('button',{name:'Sign in'})).toBeEnabled();
 expect(screen.getByRole('alert')).toHaveTextContent('Please sign in again to view your business records.');
 expect(sessionStorage.getItem(key)).toBeNull();
 nothingShown();
});

const words='lumin.assistant.draft:'+user+':'+second;
it('the owner can also sign out instead, here and in the other tabs, and leaves no unsent words behind',async()=>{
 broken=['memberships','connection'];
 sessionStorage.setItem(words,'An unsent question');
 await reload();
 await again();
 expect(sessionStorage.getItem(words)).toBe('An unsent question');
 fireEvent.click(screen.getByRole('button',{name:'Sign out'}));
 expect(await screen.findByRole('button',{name:'Sign in'})).toBeEnabled();
 expect(screen.queryByRole('button',{name:'Try again'})).toBeNull();
 expect([sessionStorage.getItem(key),sessionStorage.getItem(words)]).toEqual([null,null]);
 expect([calls.at(-1),posted.at(-1)]).toEqual(['end','changed']);
});
it('a sign-out or another account in another tab ends the waiting as well',async()=>{
 broken=['memberships','connection'];
 sessionStorage.setItem(words,'An unsent question');
 await reload();
 await again();
 act(()=>channel.onmessage?.(new MessageEvent('message',{data:'changed'})));
 expect(await screen.findByRole('button',{name:'Sign in'})).toBeEnabled();
 expect(screen.getByRole('alert')).toHaveTextContent('Sign-in changed in another tab.');
 expect([sessionStorage.getItem(key),sessionStorage.getItem(words)]).toEqual([null,null]);
});

it('the way back from a payment is still there after a second try',async()=>{
 const offering='55555555-5555-4555-8555-555555555555';
 broken=['profile',503];
 rememberProcessorJourney(user,second,offering);
 await reload('/settings/payments?success=true&service='+tenant);
 await again();
 broken=undefined;
 fireEvent.click(await again());
 await screen.findByRole('button',{name:'Sign out'});
 expect(screen.getByLabelText('Business')).toHaveValue(second);
 expect(screen.getByRole('link',{name:'Back to Booking Journey'})).toHaveAttribute('href','/booking-journey?service='+offering);
});

it.each([true,false])('a second tab keeps nothing of the first one without an answer, and is checked like before when it asks again (one business: %s)',async one=>{
 await rememberPortal(token,config.url,()=>true);
 Tab.sealed=sessionStorage.getItem(key);sessionStorage.clear();
 memberships=memberships.slice(0,1);
 broken=['user','connection'];
 render(<MemoryRouter><ConnectedPortal config={config} staging/></MemoryRouter>);
 await again();
 expect(sessionStorage.getItem(key)).toBeNull();
 broken=undefined;
 // Meanwhile a second business can have come: then a second tab has to sign in by itself.
 if(!one)memberships=[...memberships,{tenant_id:second,role:'BUSINESS_OWNER'}];
 fireEvent.click(await again());
 await screen.findByRole('button',{name:one?'Sign out':'Sign in'});
 expect(posted.filter(message=>typeof message==='object')).toHaveLength(2);
 if(!one){nothingShown();expect(sessionStorage.getItem(key)).toBeNull();}
});
