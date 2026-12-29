import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {ConnectedPortal} from './ConnectedPortal';
const first='11111111-1111-4111-8111-111111111111',second='22222222-2222-4222-8222-222222222222',user='33333333-3333-4333-8333-333333333333';
const config={url:'https://identity.example.test',publishableKey:'sb_publishable_fixture',tenantId:'',bookingApiOrigin:'https://api.example.test'};
const profile=(id:string,name:string)=>Response.json({ok:true,data:{schemaVersion:1,profile:{id,name,slug:'synthetic-business',timezone:'UTC',currency:'USD',status:'active'}}});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.unstubAllEnvs();sessionStorage.clear();localStorage.clear();});
function setup(read:(id:string)=>Promise<Response>,role='BUSINESS_OWNER'){
 vi.stubEnv('VITE_OWNER_SETUP_STAGING','true');vi.stubEnv('VITE_OPERATING_SETTINGS_STAGING','true');
 const calls:string[]=[];
 vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>{
  const url=new URL(String(input),config.url);
  if(url.pathname==='/auth/v1/token')return Response.json({access_token:'synthetic-private-credential'});
  if(url.pathname==='/auth/v1/user')return Response.json({id:user});
  if(url.pathname==='/rest/v1/tenant_members')return Response.json([first,second].map(tenant_id=>({tenant_id,role})));
  if(url.pathname==='/api/business-profile')return Response.json({ok:true,data:{schemaVersion:1,tenantId:url.searchParams.get('tenantId'),businessType:'HOUSEKEEPING',templateVersion:1}});
  if(url.pathname==='/api/profile'){const id=url.searchParams.get('tenantId')!;calls.push(id);return read(id);}
  if(url.pathname==='/rest/v1/bookings'||url.pathname==='/rest/v1/services')return Response.json([]);
  return new Response(null,{status:503});
 }));
 render(<MemoryRouter><ConnectedPortal config={config} staging/></MemoryRouter>);
 fireEvent.change(screen.getByLabelText('Email'),{target:{value:'fixture@example.test'}});
 fireEvent.change(screen.getByLabelText('Password'),{target:{value:'synthetic'}});
 fireEvent.click(screen.getByRole('button',{name:'Sign in'}));return calls;
}
const header=()=>document.querySelector('.portal-account-label strong');
it('uses the verified name only for the selected tenant and refreshes after switching back',async()=>{
 const calls=setup(async id=>profile(id,id===first?'First Studio':'Second Studio'));
 await waitFor(()=>expect(header()).toHaveTextContent('First Studio'));
 expect(screen.getByRole('option',{name:'First Studio — Owner'})).toBeVisible();
 await waitFor(()=>expect(screen.getByLabelText('Business')).toBeEnabled());
 fireEvent.change(screen.getByLabelText('Business'),{target:{value:second}});
 await waitFor(()=>expect(header()).toHaveTextContent('Second Studio'));
 expect(screen.queryByRole('option',{name:'First Studio — Owner'})).toBeNull();
 await waitFor(()=>expect(screen.getByLabelText('Business')).toBeEnabled());
 fireEvent.change(screen.getByLabelText('Business'),{target:{value:first}});
 await waitFor(()=>expect(header()).toHaveTextContent('First Studio'));
 expect(calls).toEqual([first,second,first]);
 fireEvent.click(screen.getByRole('button',{name:'Sign out'}));
 await screen.findByRole('button',{name:'Sign in'});
 expect(document.body).not.toHaveTextContent('First Studio');
});
it('rejects a late prior-tenant name and a mismatched response; keeps an honest fallback',async()=>{
 let resolve!:(r:Response)=>void;
 const calls=setup(id=>id===first?new Promise(r=>resolve=r):Promise.resolve(profile(first,'Wrong tenant name')));
 await waitFor(()=>expect(calls).toEqual([first]));
 await waitFor(()=>expect(screen.getByLabelText('Business')).toBeEnabled());
 fireEvent.change(screen.getByLabelText('Business'),{target:{value:second}});
 await waitFor(()=>expect(calls).toEqual([first,second]));
 await act(async()=>resolve(profile(first,'Late first name')));
 expect(header()).toHaveTextContent('Workspace 22222222');
 expect(document.body).not.toHaveTextContent(/Late first name|Wrong tenant name/);
});
it('does not request an owner profile for staff',async()=>{
 const calls=setup(async id=>profile(id,'Do not expose'),'BUSINESS_STAFF');
 await screen.findByRole('button',{name:'Sign out'});
 expect(header()).toHaveTextContent('Workspace 11111111');
 expect(calls).toEqual([]);
 expect(screen.getByRole('option',{name:'Workspace 11111111 — Staff'})).toBeVisible();
});
