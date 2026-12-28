import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {ConnectedPortal} from './ConnectedPortal';
const tenant='11111111-1111-4111-8111-111111111111',user='22222222-2222-4222-8222-222222222222',service='33333333-3333-4333-8333-333333333333';
const config={url:'https://example.supabase.co',publishableKey:'sb_publishable_synthetic',tenantId:'',bookingApiOrigin:'https://api.example.test'};
const json=(value:unknown)=>new Response(JSON.stringify(value));
const initialImportCapability=import.meta.env.VITE_BUSINESS_IMPORT_STAGING;
beforeEach(()=>{window.sessionStorage.clear();window.localStorage.clear();});
afterEach(()=>{cleanup();vi.useRealTimers();vi.unstubAllGlobals();vi.stubEnv('VITE_BUSINESS_IMPORT_STAGING',initialImportCapability);window.sessionStorage.clear();window.localStorage.clear();});
const catalog=()=>json([{id:service,tenant_id:tenant,name:'Housekeeping',currency:'USD',duration_minutes:60,base_price:12500,active:true}]);
it('removes the service status controls when the owner leaves the catalog',async()=>{
 setup('BUSINESS_OWNER',async()=>json({}));
 await login();
 fireEvent.click(screen.getByRole('link',{name:'Services'}));
 await screen.findByRole('button',{name:'Deactivate'});
 fireEvent.click(screen.getByRole('link',{name:'Booking Form'}));
 await screen.findByRole('heading',{name:'Booking Form'});
 expect(screen.queryByRole('heading',{name:'Services'})).toBeNull();
 expect(screen.queryByRole('button',{name:'Deactivate'})).toBeNull();
 fireEvent.click(screen.getByRole('link',{name:'Settings'}));
 await screen.findByRole('heading',{name:'Settings'});
 expect(screen.queryByRole('heading',{name:'Services'})).toBeNull();
});
function setup(role:string,publish:()=>Promise<Response>,readCatalog:()=>Promise<Response>=async()=>catalog()){
 const fetcher=vi.fn(async(input:RequestInfo|URL,options?:RequestInit)=>{
  const url=new URL(String(input));
  if(url.pathname==='/auth/v1/token')return json({access_token:'synthetic-owner-private-token'});
  if(url.pathname==='/auth/v1/user')return json({id:user});
  if(url.pathname==='/rest/v1/tenant_members')return json([{tenant_id:tenant,role}]);
  if(url.pathname==='/rest/v1/services')return readCatalog();
  if(url.pathname==='/rest/v1/bookings')return json([]);
  if(url.pathname==='/api/business-profile'){
   expect(role).toBe('BUSINESS_OWNER');
   expect(url.origin).toBe(config.bookingApiOrigin);
   expect(url.search).toBe('?tenantId='+tenant);
   expect(options?.method).toBe('GET');
   expect(options?.headers).toMatchObject({Authorization:'Bearer synthetic-owner-private-token'});
   return json({ok:true,data:{schemaVersion:1,tenantId:tenant,businessType:'HOUSEKEEPING',templateVersion:1}});
  }
  if(url.href.includes('/publish?'))return publish();
  throw Error('unexpected');
 });
 vi.stubGlobal('fetch',fetcher);render(<MemoryRouter initialEntries={['/embed']}><ConnectedPortal config={config} staging/></MemoryRouter>);return fetcher;
}
async function login(){fireEvent.change(screen.getByLabelText('Email'),{target:{value:'owner@example.test'}});fireEvent.change(screen.getByLabelText('Password'),{target:{value:'fixture-only'}});fireEvent.click(screen.getByText('Sign in'));await screen.findByText('Sign out');}
it('removes the signed-out owner’s assistant text across businesses without clearing other actors or service storage',async()=>{
 setup('BUSINESS_OWNER',async()=>json({}));
 await login();
 const own='lumin.assistant.draft:'+user+':',other='lumin.assistant.draft:'+service+':'+tenant;
 for(const key of [own+tenant,own+tenant+':pending',own+service,other,'unrelated'])sessionStorage.setItem(key,'private');
 fireEvent.click(screen.getByRole('button',{name:'Sign out'}));
 await screen.findByRole('heading',{name:'Sign in to your business'});
 for(const key of [own+tenant,own+tenant+':pending',own+service])expect(sessionStorage.getItem(key)).toBeNull();
 for(const key of [other,'unrelated'])expect(sessionStorage.getItem(key)).toBe('private');
});
it.each(['save','read'])('returns to sign-in after an expired pending import %s and keeps exact scope for recovery',async(boundary)=>{
 vi.stubEnv('VITE_BUSINESS_IMPORT_STAGING','true');
 const draftId='44444444-4444-4444-8444-444444444444';
 const draft={
  schemaVersion:1,websiteUrl:'https://seeded-studio.example.test/',
  candidates:[{id:'business-name',fieldKey:'business.name',kind:'business_name',value:'Synthetic Studio',
   source:{type:'website_page',url:'https://seeded-studio.example.test/about',observedAt:'2026-12-03T00:00:00.000Z',excerpt:'Synthetic Studio'},
   confidence:0.8,validation:{state:'unverified'},decision:'pending'}],
 };
 const receipt={schemaVersion:1,tenantId:tenant,draftId,status:'pending',candidateCount:1};
 const writes:string[]=[];
 let denied=false,reads=0,signIns=0;
 const fetcher=vi.fn<typeof fetch>(async(input,options)=>{
  const url=new URL(String(input));
  if(url.pathname==='/auth/v1/token')return json({access_token:'synthetic-owner-token-'+(++signIns)});
  if(url.pathname==='/auth/v1/user')return json({id:user});
  if(url.pathname==='/rest/v1/tenant_members')return json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]);
  if(url.pathname==='/rest/v1/services')return catalog();
  if(url.pathname==='/rest/v1/bookings')return json([]);
  if(url.pathname==='/api/business-import-drafts'){
   const isSave=options?.method==='POST';
   if(isSave)writes.push(String(options?.body));
   else{expect(url.searchParams.get('draftId')).toBe(draftId);reads++;}
   if(!denied&&signIns===1&&(isSave?boundary==='save':boundary==='read')){
    denied=true;
    return new Response(JSON.stringify({ok:false,code:'UNAUTHENTICATED'}),{status:401});
   }
   return json({ok:true,data:isSave?receipt:{...receipt,draft}});
  }
  throw Error('Unexpected fixture request');
 });
 vi.stubGlobal('fetch',fetcher);
 render(<MemoryRouter initialEntries={['/services']}><ConnectedPortal config={config} staging/></MemoryRouter>);
 await login();
 const region=await screen.findByRole('region',{name:'Pending website import drafts'});
 const assistantDraft='lumin.assistant.draft:'+user+':'+tenant;
 sessionStorage.setItem(assistantDraft,'unsubmitted question');
 sessionStorage.setItem(assistantDraft+':pending','private text');
 const entry=within(region).getByLabelText('Structured website draft JSON');
 await waitFor(()=>expect(entry).toBeEnabled());
 fireEvent.change(entry,{target:{value:JSON.stringify(draft)}});
 fireEvent.click(within(region).getByRole('button',{name:'Review pending website facts'}));
 fireEvent.click(within(region).getByRole('button',{name:'Save pending import draft'}));
 await screen.findByRole('heading',{name:'Sign in to your business'});
 expect(screen.getByText('Please sign in again to view your business records.')).toBeVisible();
 expect(sessionStorage.getItem(assistantDraft)).toBeNull();
 expect(sessionStorage.getItem(assistantDraft+':pending')).toBeNull();
 expect(screen.queryByRole('region',{name:'Pending website import drafts'})).toBeNull();
 expect(screen.queryByText(/Synthetic Studio/)).toBeNull();
 expect(writes).toHaveLength(1);
 expect(reads).toBe(boundary==='read'?1:0);
 await login();
 await screen.findByText(/A prior pending import attempt was recovered/);
 if(boundary==='read')fireEvent.click(screen.getByRole('button',{name:'Read saved pending draft'}));
 else fireEvent.click(screen.getByRole('button',{name:'Retry exact pending draft attempt'}));
 await screen.findByText(/Saved facts verified:/);
 expect(writes).toEqual(boundary==='read'?[writes[0]]:[writes[0],writes[0]]);
 expect(reads).toBe(boundary==='read'?2:1);
});
it('keeps Dashboard and Payments free of acknowledgments in saved-only staging even with both attention flags on',async()=>{
 vi.stubEnv('VITE_STAGING_SAVED_CONNECTIONS','true');
 vi.stubEnv('VITE_PAYMENT_ATTENTION_VISIBILITY','true');
 vi.stubEnv('VITE_PAYMENT_ATTENTION_ACKNOWLEDGMENT','true');
 for(const flag of ['OPERATING_SETTINGS','OWNER_INVENTORY','OWNER_SETUP'])vi.stubEnv('VITE_'+flag+'_STAGING','false');
 try{
  const bookingApiOrigin='https://booking-lumin-api-staging.onrender.com';
  const paymentCalls:string[]=[];
  vi.stubGlobal('fetch',async(input:RequestInfo|URL,options?:RequestInit)=>{
   const url=new URL(String(input));
   if(url.pathname.startsWith('/api/payment'))paymentCalls.push(options?.method+' '+url.pathname+url.search);
   switch(url.pathname){
    case '/auth/v1/token':return json({access_token:'synthetic-saved-only-owner'});
    case '/auth/v1/user':return json({id:user});
    case '/rest/v1/tenant_members':return json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]);
    case '/rest/v1/services':return catalog();
    case '/rest/v1/bookings':return json([]);
    case '/api/payment-connections':return json({ok:true,data:{schemaVersion:1,tenantId:tenant,connections:[]}});
    default:return new Response(null,{status:404});
   }
  });
  const expectNoAttention=()=>{
   expect(screen.queryByRole('region',{name:'Payment attention'})).toBeNull();
   expect(screen.queryByRole('button',{name:'Mark as reviewed'})).toBeNull();
  };
  render(<MemoryRouter initialEntries={['/']}><ConnectedPortal config={{...config,bookingApiOrigin}} staging/></MemoryRouter>);
  await login();
  await waitFor(()=>expect(screen.getByRole('button',{name:'Refresh dashboard'})).toBeEnabled());
  expectNoAttention();
  expect(paymentCalls).toEqual([]);
  fireEvent.click(screen.getByRole('link',{name:'Payments'}));
  await screen.findByText('No connection observations recorded.');
  expectNoAttention();
  fireEvent.click(screen.getByRole('link',{name:'Transactions'}));
  await screen.findByText(/Transaction history is unavailable/);
  expectNoAttention();
  expect(paymentCalls).toEqual(['GET /api/payment-connections?tenantId='+tenant]);
 }finally{vi.unstubAllEnvs();}
});
it('refreshes actual scheduled counts without treating unavailable or wrong-business totals as zero',async()=>{
 let countsResponse=()=>new Response('{}',{status:503});
 const fetcher=vi.fn<typeof fetch>(async(input,options)=>{
  const url=new URL(String(input));
  if(url.pathname==='/auth/v1/token')return json({access_token:'synthetic-owner-private-token'});
  if(url.pathname==='/auth/v1/user')return json({id:user});
  if(url.pathname==='/rest/v1/tenant_members')return json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]);
  if(url.pathname==='/rest/v1/services')return catalog();
  if(url.pathname==='/rest/v1/bookings')return json([]);
  if(url.pathname==='/api/bookings/dashboard-counts'){
   expect(url.search).toBe('?tenantId='+tenant);
   expect(options?.method).toBe('GET');
   expect(options?.headers).toEqual({Authorization:'Bearer synthetic-owner-private-token'});
   return countsResponse();
  }
  throw Error('Unexpected fixture request');
 });
 vi.stubGlobal('fetch',fetcher);
 render(<MemoryRouter initialEntries={['/']}><ConnectedPortal config={config} staging/></MemoryRouter>);
 await login();
 const unavailable='Scheduled booking counts could not be verified. Use Refresh to try again.';
 await screen.findByText(unavailable);
 const data={tenantId:tenant,timezone:'America/Los_Angeles',localDate:'2026-03-08',
  today:{confirmed:104,completed:1,cancelled:0},week:{confirmed:104,completed:2,cancelled:2},month:{confirmed:106,completed:3,cancelled:2}};
 countsResponse=()=>json({ok:true,data});
 fireEvent.click(screen.getByRole('button',{name:'Refresh'}));
 const table=await screen.findByRole('table',{name:/By scheduled start in America\/Los_Angeles/});
 expect(within(table).getByRole('row',{name:'Today 104 1 0'})).toBeVisible();
 expect(within(table).getByRole('row',{name:'This month 106 3 2'})).toBeVisible();
 countsResponse=()=>json({ok:true,data:{...data,tenantId:service}});
 fireEvent.click(screen.getByRole('button',{name:'Refresh'}));
 await screen.findByText(unavailable);
 expect(screen.queryByRole('table',{name:/By scheduled start/})).toBeNull();
 expect(screen.getByRole('heading',{name:'Bookings loaded'})).toBeVisible();
});
it.each(['Bookings','Home'])('refreshes connected bookings when the owner returns to %s from another portal section',async(link)=>{
 let showBooking=false;
 const reference='LMN-RETURNED-BOOKING',bookingId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 const fetcher=vi.fn<typeof fetch>(async(input)=>{
  const url=String(input);
  if(url.includes('/auth/v1/token'))return json({access_token:'synthetic-owner-private-token'});
  if(url.includes('/auth/v1/user'))return json({id:user});
  if(url.includes('/tenant_members'))return json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]);
  if(url.includes('/services?'))return catalog();
  if(url.includes('/bookings?'))return showBooking?json([{id:bookingId,tenant_id:tenant,reference,state:'confirmed',slot_start:'2026-11-20T17:00:00.000Z',created_at:'2026-11-19T02:26:54.235Z'}]):json([]);
  throw Error('unexpected');
 });
 vi.stubGlobal('fetch',fetcher);
 render(<MemoryRouter initialEntries={['/embed']}><ConnectedPortal config={config} staging/></MemoryRouter>);
 await login();
 showBooking=true;
 fireEvent.click(within(screen.getByRole('navigation',{name:'Portal sections'})).getByRole('link',{name:link}));
 await screen.findByRole('link',{name:reference});
 expect(screen.queryByText('No bookings found.')).toBeNull();
 expect(fetcher.mock.calls.filter(([url])=>String(url).includes('/bookings?')).length).toBeGreaterThanOrEqual(2);
});
async function showPublication(){
 // Await the actual lazy module before the default DOM assertion deadline.
 // Compilation speed is not the owner/token behavior this integration asserts.
 await import('./ConnectedOwnerBookingForm');
 await act(async()=>{});
 const setupButton=await screen.findByRole('button',{name:/^(Form setup|Setting up form|Back to design)$/});
 if(setupButton.getAttribute('aria-expanded')==='false')fireEvent.click(setupButton);
 await screen.findByRole('tab',{name:'Publish'});
 await act(async()=>{});
 fireEvent.click(screen.getByRole('tab',{name:'Publish'}));
 return screen.findByRole('button',{name:'Publish staging test form'});
}
async function fillReadyPublication(){
 await showPublication();
 const select=await screen.findByLabelText('Simple service');
 await screen.findByRole('option',{name:/^Housekeeping - /});
 await waitFor(()=>expect(select).toBeEnabled());
 fireEvent.change(select,{target:{value:service}});
 fireEvent.change(screen.getByLabelText('Form name'),{target:{value:'Owner test booking'}});
 expect(select).toHaveValue(service);
 expect(screen.getByLabelText('Form name')).toHaveValue('Owner test booking');
 await waitFor(()=>expect(screen.getByRole('button',{name:'Publish staging test form'})).toBeEnabled());
}
it('connects canonical /embed publication to the closure-held signed-in owner token',async()=>{
 let finishCatalog!:(response:Response)=>void;
 const fetcher=setup('BUSINESS_OWNER',async()=>json({ok:true,data:{versionId:user,installationId:service,renderSchemaVersion:3,hostedPath:'/checkout/flow/'+service}}),()=>new Promise(resolve=>finishCatalog=resolve));
 await login();const publish=await showPublication();
 expect(screen.getByLabelText('Simple service')).toBeDisabled();expect(publish).toBeDisabled();
 fireEvent.click(publish);expect(fetcher.mock.calls.some(([url])=>String(url).includes('/publish?'))).toBe(false);
 await waitFor(()=>expect(finishCatalog).toBeTypeOf('function'));finishCatalog(catalog());
 await fillReadyPublication();fireEvent.click(publish);await screen.findByText('Staging form published');const call=fetcher.mock.calls.find(([url])=>String(url).includes('/publish?'));expect(call).toBeDefined();expect(call?.[1]?.headers).toMatchObject({Authorization:'Bearer synthetic-owner-private-token'});expect(document.body.textContent).not.toContain('synthetic-owner-private-token');expect(screen.queryByText('This section is not available yet.')).toBeNull();
});
it('recovers from a replayed or mismatched Google callback without wedging the sign-in screen',async()=>{
 window.history.replaceState(null,'','/?code=stale-code&state=wrong-state');window.sessionStorage.setItem('booking-lumin-google-oauth-state','expected-state');window.sessionStorage.removeItem('booking-lumin-google-oauth-verifier');const calls=vi.fn<typeof fetch>(async()=>{throw Error('OAuth exchange must not run');});vi.stubGlobal('fetch',calls);render(<MemoryRouter initialEntries={['/']}><ConnectedPortal config={config} staging/></MemoryRouter>);await screen.findByText('Google sign-in could not be verified. Start again.');expect(screen.getByRole('button',{name:'Continue with Google'})).toBeEnabled();expect(calls).not.toHaveBeenCalled();});
it('does not let an unverified OAuth error callback cancel a pending flow',async()=>{
 window.history.replaceState(null,'','/?error=access_denied&error_description=spoofed&state=wrong-state');window.sessionStorage.setItem('booking-lumin-google-oauth-state','expected-state');window.sessionStorage.setItem('booking-lumin-google-oauth-verifier','v'.repeat(64));vi.stubGlobal('fetch',vi.fn());render(<MemoryRouter initialEntries={['/']}><ConnectedPortal config={config} staging/></MemoryRouter>);await screen.findByText('Google sign-in could not be verified. Start again.');expect(window.sessionStorage.getItem('booking-lumin-google-oauth-state')).toBe('expected-state');expect(window.sessionStorage.getItem('booking-lumin-google-oauth-verifier')).toBe('v'.repeat(64));});
it('keeps staff out of publication and clears pending publication on sign-out',async()=>{
 const staff=setup('BUSINESS_STAFF',async()=>{throw Error('unexpected');});await login();await screen.findByText('Only a business owner can publish a staging paid form.');expect(staff.mock.calls.some(([url])=>String(url).includes('/publish?'))).toBe(false);cleanup();let resolve!:(response:Response)=>void;setup('BUSINESS_OWNER',()=>new Promise<Response>(r=>resolve=r));await login();await fillReadyPublication();fireEvent.click(screen.getByRole('button',{name:'Publish staging test form'}));await waitFor(()=>expect(resolve).toBeTypeOf('function'));fireEvent.click(screen.getByText('Sign out'));resolve(json({ok:true,data:{versionId:user,installationId:service,renderSchemaVersion:3,hostedPath:'/checkout/flow/'+service}}));await screen.findByText('Sign in to your business');expect(screen.queryByText('Staging form published')).toBeNull();expect(screen.queryByRole('link',{name:'Open staging booking form'})).toBeNull();
});
it('rejects a forged app-owned redirect binding even when a provider state is present',async()=>{
 window.history.replaceState(null,'','/?code=stale-code&state=provider-state&booking_lumin_google_oauth_state=wrong-state');window.sessionStorage.setItem('booking-lumin-google-oauth-state','expected-state');window.sessionStorage.setItem('booking-lumin-google-oauth-verifier','v'.repeat(64));const calls=vi.fn<typeof fetch>(async()=>{throw Error('OAuth exchange must not run');});vi.stubGlobal('fetch',calls);render(<MemoryRouter initialEntries={['/']}><ConnectedPortal config={config} staging/></MemoryRouter>);await screen.findByText('Google sign-in could not be verified. Start again.');expect(calls).not.toHaveBeenCalled();});

function businessSetup(memberAfterCreate:'owner'|'staff'|'missing'='owner'){
 let created=false;const business='44444444-4444-4444-8444-444444444444';
 const fetcher=vi.fn<typeof fetch>(async(input)=>{const url=String(input);if(url.includes('/auth/v1/token'))return json({access_token:'synthetic-owner-private-token'});if(url.includes('/auth/v1/user'))return json({id:user});if(url.includes('/tenant_members'))return json([{tenant_id:tenant,role:'BUSINESS_OWNER'},...(created&&memberAfterCreate!=='missing'?[{tenant_id:business,role:memberAfterCreate==='owner'?'BUSINESS_OWNER':'BUSINESS_STAFF'}]:[])]);if(url.includes('/services?'))return json([]);if(url.includes('/bookings?'))return json([]);if(url.endsWith('/api/businesses')){created=true;return json({ok:true,data:{schemaVersion:1,tenantId:business,businessType:'HOUSEKEEPING',templateVersion:1}});}throw Error('unexpected');});vi.stubGlobal('fetch',fetcher);render(<MemoryRouter initialEntries={['/settings/business-type']}><ConnectedPortal config={config} staging/></MemoryRouter>);return{fetcher,business};
}
async function createBusinessReview(){fireEvent.click(screen.getByRole('button',{name:'Create a new staging business'}));for(const [label,value] of [['New business name','Separate test business'],['New business slug','separate-test-business'],['New business timezone','UTC'],['New business currency','USD'],['Permanent business type','HOUSEKEEPING']] as const)fireEvent.change(screen.getByLabelText(label),{target:{value}});fireEvent.click(screen.getByRole('button',{name:'Review new business'}));fireEvent.click(screen.getByRole('button',{name:'Confirm create staging business'}));await screen.findByText(/Server creation receipt verified/);}
it('keeps the old business selected after creation and selects the exact new tenant only after fresh owner membership verification',async()=>{
 const {fetcher,business}=businessSetup();await login();await screen.findByRole('button',{name:'Create a new staging business'});await createBusinessReview();expect(screen.getByLabelText('Business')).toHaveValue(tenant);fireEvent.click(screen.getByRole('button',{name:'Open created business'}));await waitFor(()=>expect(screen.getByLabelText('Business')).toHaveValue(business));const reads=fetcher.mock.calls.filter(([url])=>String(url).includes('/tenant_members'));expect(reads).toHaveLength(3);expect(fetcher.mock.calls.some(([url])=>String(url).includes('/bookings?')&&String(url).includes('tenant_id=eq.'+business))).toBe(true);expect(document.body.textContent).not.toContain('synthetic-owner-private-token');
});
it.each(['staff','missing'] as const)('retains creation receipt and old context if fresh created-tenant owner membership is %s',async(role)=>{
 businessSetup(role);await login();await createBusinessReview();fireEvent.click(screen.getByRole('button',{name:'Open created business'}));await screen.findByText(/created business owner membership could not be verified/);expect(screen.getByLabelText('Business')).toHaveValue(tenant);expect(screen.getByText(/Server creation receipt verified/)).toBeTruthy();expect(screen.getByRole('button',{name:'Open created business'})).toBeEnabled();
});
it('keeps a pending creation from changing selected business and drops its late receipt after sign-out',async()=>{
 let finish!:(response:Response)=>void;const fetcher=vi.fn<typeof fetch>(async input=>{const url=String(input);if(url.includes('/auth/v1/token'))return json({access_token:'synthetic-owner-private-token'});if(url.includes('/auth/v1/user'))return json({id:user});if(url.includes('/tenant_members'))return json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]);if(url.includes('/services?')||url.includes('/bookings?'))return json([]);return new Promise(r=>finish=r);});vi.stubGlobal('fetch',fetcher);render(<MemoryRouter initialEntries={['/settings/business-type']}><ConnectedPortal config={config} staging/></MemoryRouter>);await login();fireEvent.click(screen.getByRole('button',{name:'Create a new staging business'}));for(const [label,value] of [['New business name','Separate test'],['New business slug','separate-test'],['New business timezone','UTC'],['New business currency','USD'],['Permanent business type','HOUSEKEEPING']] as const)fireEvent.change(screen.getByLabelText(label),{target:{value}});fireEvent.click(screen.getByRole('button',{name:'Review new business'}));fireEvent.click(screen.getByRole('button',{name:'Confirm create staging business'}));await waitFor(()=>expect(finish).toBeTypeOf('function'));expect(screen.getByLabelText('Business')).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'Sign out'}));finish(json({ok:true,data:{schemaVersion:1,tenantId:service,businessType:'HOUSEKEEPING',templateVersion:1}}));await screen.findByText('Sign in to your business');expect(screen.queryByText(/Server creation receipt verified/)).toBeNull();expect(screen.queryByRole('button',{name:'Open created business'})).toBeNull();
});

it('does not overwrite a newer business selection with a late created-owner membership read',async()=>{
 const next='44444444-4444-4444-8444-444444444444',business='55555555-5555-4555-8555-555555555555';let membershipReads=0,finish!:(response:Response)=>void;
 const memberships=[{tenant_id:tenant,role:'BUSINESS_OWNER'},{tenant_id:next,role:'BUSINESS_OWNER'}];const fetcher=vi.fn<typeof fetch>(async input=>{const url=String(input);if(url.includes('/auth/v1/token'))return json({access_token:'synthetic-owner-private-token'});if(url.includes('/auth/v1/user'))return json({id:user});if(url.includes('/tenant_members')){membershipReads++;return membershipReads===3?new Promise(r=>finish=r):json(memberships);}if(url.includes('/services?')||url.includes('/bookings?'))return json([]);if(url.endsWith('/api/businesses'))return json({ok:true,data:{schemaVersion:1,tenantId:business,businessType:'HOUSEKEEPING',templateVersion:1}});throw Error('unexpected');});vi.stubGlobal('fetch',fetcher);render(<MemoryRouter initialEntries={['/settings/business-type']}><ConnectedPortal config={config} staging/></MemoryRouter>);await login();await createBusinessReview();fireEvent.click(screen.getByRole('button',{name:'Open created business'}));await waitFor(()=>expect(finish).toBeTypeOf('function'));fireEvent.change(screen.getByLabelText('Business'),{target:{value:next}});await waitFor(()=>expect(screen.getByLabelText('Business')).toHaveValue(next));finish(json([...memberships,{tenant_id:business,role:'BUSINESS_OWNER'}]));await waitFor(()=>expect(membershipReads).toBe(3));expect(screen.getByLabelText('Business')).toHaveValue(next);expect(screen.getByText(/Server creation receipt verified/)).toHaveTextContent(business);
});

it('lets a freshly authenticated zero-membership account create its first business and opens it only after exact fresh owner verification',async()=>{
 const business='66666666-6666-4666-8666-666666666666';let created=false;const fetcher=vi.fn<typeof fetch>(async input=>{const url=String(input);if(url.includes('/auth/v1/token'))return json({access_token:'fresh-account-private-token'});if(url.includes('/auth/v1/user'))return json({id:user});if(url.includes('/tenant_members'))return json(created?[{tenant_id:business,role:'BUSINESS_OWNER'}]:[]);if(url.endsWith('/api/businesses')){created=true;return json({ok:true,data:{schemaVersion:1,tenantId:business,businessType:'HOUSEKEEPING',templateVersion:1}});}if(url.includes('/services?')||url.includes('/bookings?'))return json([]);throw Error('unexpected');});vi.stubGlobal('fetch',fetcher);render(<MemoryRouter initialEntries={['/embed']}><ConnectedPortal config={config} staging/></MemoryRouter>);await login();expect(screen.getByText('No business membership is assigned to this account.')).toBeTruthy();expect(screen.queryByLabelText('Business')).toBeNull();expect(screen.getByText(/verified membership lookup returned no assigned businesses/)).toBeTruthy();expect(fetcher.mock.calls.some(([url])=>String(url).includes('/bookings?'))).toBe(false);await createBusinessReview();expect(screen.queryByLabelText('Business')).toBeNull();expect(fetcher.mock.calls.some(([url])=>String(url).includes('/bookings?'))).toBe(false);fireEvent.click(screen.getByRole('button',{name:'Open created business'}));await waitFor(()=>expect(screen.getByLabelText('Business')).toHaveValue(business));expect(fetcher.mock.calls.filter(([url])=>String(url).includes('/tenant_members'))).toHaveLength(3);expect(fetcher.mock.calls.filter(([url])=>String(url).endsWith('/api/businesses'))).toHaveLength(1);expect(fetcher.mock.calls.some(([url])=>String(url).includes('/bookings?')&&String(url).includes('tenant_id=eq.'+business))).toBe(true);expect(document.body.textContent).not.toContain('fresh-account-private-token');
});
it.each(['failed','foreign','staff','worker'])('does not enter zero-membership onboarding after a %s membership result',async(kind)=>{
 const fetcher=vi.fn<typeof fetch>(async input=>{const url=String(input);if(url.includes('/auth/v1/token'))return json({access_token:'fresh-account-private-token'});if(url.includes('/auth/v1/user'))return json({id:user});if(url.includes('/tenant_members'))return kind==='failed'?new Response(JSON.stringify({error:'private'}),{status:403}):json(kind==='foreign'?[{tenant_id:tenant,role:'BUSINESS_OWNER',user_id:service}]:[{tenant_id:tenant,role:kind==='staff'?'BUSINESS_STAFF':'WORKER'}]);if(url.includes('/services?')||url.includes('/bookings?'))return json([]);throw Error('unexpected');});vi.stubGlobal('fetch',fetcher);render(<MemoryRouter initialEntries={['/embed']}><ConnectedPortal config={config} staging/></MemoryRouter>);fireEvent.change(screen.getByLabelText('Email'),{target:{value:'existing-account@example.test'}});fireEvent.change(screen.getByLabelText('Password'),{target:{value:'fixture'}});fireEvent.click(screen.getByRole('button',{name:'Sign in'}));if(kind==='failed'||kind==='foreign')await screen.findByRole('alert');else await screen.findByRole('button',{name:'Sign out'});expect(screen.queryByRole('button',{name:'Create a new staging business'})).toBeNull();expect(screen.queryByText(/verified membership lookup returned no assigned businesses/)).toBeNull();expect(fetcher.mock.calls.some(([url])=>String(url).endsWith('/api/businesses'))).toBe(false);
});
it('keeps a first-business receipt without context selection if fresh created-tenant membership is still missing',async()=>{
 let created=false;const fetcher=vi.fn<typeof fetch>(async input=>{const url=String(input);if(url.includes('/auth/v1/token'))return json({access_token:'fresh-account-private-token'});if(url.includes('/auth/v1/user'))return json({id:user});if(url.includes('/tenant_members'))return json([]);if(url.endsWith('/api/businesses')){created=true;return json({ok:true,data:{schemaVersion:1,tenantId:service,businessType:'HOUSEKEEPING',templateVersion:1}});}throw Error('unexpected');});vi.stubGlobal('fetch',fetcher);render(<MemoryRouter initialEntries={['/embed']}><ConnectedPortal config={config} staging/></MemoryRouter>);await login();await createBusinessReview();fireEvent.click(screen.getByRole('button',{name:'Open created business'}));await screen.findByText(/created business owner membership could not be verified/);expect(created).toBe(true);expect(screen.queryByLabelText('Business')).toBeNull();expect(screen.getByText(/Server creation receipt verified/)).toHaveTextContent(service);expect(screen.getByRole('button',{name:'Open created business'})).toBeEnabled();
});

it('locks business selection and catalog actions during uncertain new-business offer creation without releasing publication authority',async()=>{
 const created='44444444-4444-4444-8444-444444444444';let hasCreated=false;
 const fetcher=vi.fn(async(input:RequestInfo|URL)=>{const path=String(input);if(path.includes('/token?'))return json({access_token:'private-owner-offer'});if(path.endsWith('/user'))return json({id:user});if(path.includes('/tenant_members'))return json([{tenant_id:tenant,role:'BUSINESS_OWNER'},...(hasCreated?[{tenant_id:created,role:'BUSINESS_OWNER'}]:[])]);if(path.includes('/services?')||path.includes('/bookings?'))return json([]);if(path.endsWith('/api/businesses')){hasCreated=true;return json({ok:true,data:{schemaVersion:1,tenantId:created,businessType:'HOUSEKEEPING',templateVersion:1}});}if(path.includes('/business-profile?'))return json({ok:true,data:{schemaVersion:1,tenantId:created,businessType:'HOUSEKEEPING',templateVersion:1}});if(path.includes('/api/profile?'))return json({ok:true,data:{schemaVersion:1,profile:{id:created,name:'New housekeeping',slug:'new-housekeeping',timezone:'UTC',currency:'USD',status:'active'}}});if(path.includes('/simple-offers'))throw Error('lost');throw Error('unexpected');});vi.stubGlobal('fetch',fetcher);render(<MemoryRouter initialEntries={['/settings/business-type']}><ConnectedPortal config={config} staging/></MemoryRouter>);await login();fireEvent.click(screen.getByRole('button',{name:'Create a new staging business'}));for(const [label,value] of [['New business name','New housekeeping'],['New business slug','new-housekeeping'],['New business timezone','UTC'],['New business currency','USD'],['Permanent business type','HOUSEKEEPING']] as const)fireEvent.change(screen.getByLabelText(label),{target:{value}});fireEvent.click(screen.getByRole('button',{name:'Review new business'}));fireEvent.click(screen.getByRole('button',{name:'Confirm create staging business'}));await screen.findByRole('button',{name:'Open created business'});expect(screen.queryByRole('button',{name:'Verify owner and offer currency'})).toBeNull();fireEvent.click(screen.getByRole('button',{name:'Open created business'}));await screen.findByRole('button',{name:'Verify owner and offer currency'});fireEvent.click(screen.getByRole('button',{name:'Verify owner and offer currency'}));await screen.findByLabelText('Offer name');for(const [label,value] of [['Offer name','Standard clean'],['Offer price in minor units','12500'],['Offer duration in minutes','60']] as const)fireEvent.change(screen.getByLabelText(label),{target:{value}});fireEvent.click(screen.getByRole('button',{name:'Review housekeeping offer price'}));fireEvent.click(screen.getByRole('button',{name:'Confirm create housekeeping offer'}));await screen.findByRole('button',{name:'Retry this same housekeeping offer'});expect(screen.getByLabelText('Business')).toBeDisabled();expect(fetcher.mock.calls.filter(call=>String(call[0]).includes('/simple-offers'))).toHaveLength(1);expect(screen.queryByText(/Server offer receipt verified/)).toBeNull();expect(document.body.textContent).not.toContain('private-owner-offer');fireEvent.click(screen.getByRole('button',{name:'Sign out'}));await login();expect(screen.getByLabelText('Business')).toHaveValue(created);expect(screen.getByLabelText('Business')).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'Check current business type'}));await screen.findByRole('button',{name:'Retry this same housekeeping offer'});expect(screen.queryByLabelText('Offer name')).toBeNull();expect(fetcher.mock.calls.filter(call=>String(call[0]).includes('/simple-offers'))).toHaveLength(1);
});

it('connects verified offer scheduling and restores an uncertain same-actor setup after login without unlocking selection or writing again',async()=>{
 const fetcher=vi.fn(async(input:RequestInfo|URL)=>{const path=String(input);if(path.includes('/token?'))return json({access_token:'private-scheduling-portal'});if(path.endsWith('/user'))return json({id:user});if(path.includes('/tenant_members'))return json([{tenant_id:tenant,role:'BUSINESS_OWNER'},{tenant_id:user,role:'BUSINESS_OWNER'}]);if(path.includes('/services?')||path.includes('/bookings?'))return json([]);if(path.includes('/business-profile?'))return json({ok:true,data:{schemaVersion:1,tenantId:tenant,businessType:'HOUSEKEEPING',templateVersion:1}});if(path.includes('/api/profile?'))return json({ok:true,data:{schemaVersion:1,profile:{id:tenant,name:'Persisted housekeeping',slug:'persisted-housekeeping',timezone:'UTC',currency:'USD',status:'active'}}});if(path.includes('/scheduling?'))throw Error('lost');if(path.includes('/simple-offers?'))return json({ok:true,data:{schemaVersion:1,tenantId:tenant,service:{id:service,name:'Standard clean',description:'',archetype:'simple',price:{amount:12500,currency:'USD'},durationMinutes:60}}});throw Error('unexpected');});vi.stubGlobal('fetch',fetcher);render(<MemoryRouter initialEntries={['/settings/business-type']}><ConnectedPortal config={config} staging/></MemoryRouter>);await login();fireEvent.click(screen.getByRole('button',{name:'Check current business type'}));await screen.findByRole('button',{name:'Verify owner and offer currency'});fireEvent.click(screen.getByRole('button',{name:'Verify owner and offer currency'}));await screen.findByLabelText('Offer name');for(const [label,value] of [['Offer name','Standard clean'],['Offer price in minor units','12500'],['Offer duration in minutes','60']] as const)fireEvent.change(screen.getByLabelText(label),{target:{value}});fireEvent.click(screen.getByRole('checkbox',{name:'I have no unresolved earlier offer creation attempt'}));fireEvent.click(screen.getByRole('button',{name:'Review housekeeping offer price'}));fireEvent.click(screen.getByRole('button',{name:'Confirm create housekeeping offer'}));await screen.findByRole('button',{name:'Verify scheduling owner and timezone'});fireEvent.click(screen.getByRole('button',{name:'Verify scheduling owner and timezone'}));await screen.findByLabelText('Common start time');fireEvent.click(screen.getByRole('checkbox',{name:'Monday'}));for(const [label,value] of [['Common start time','09:00'],['Common end time','17:00'],['Lead time in minutes','60'],['Booking horizon in days','14'],['Slot interval in minutes','30']] as const)fireEvent.change(screen.getByLabelText(label),{target:{value}});fireEvent.click(screen.getByRole('button',{name:'Review offer scheduling'}));fireEvent.click(screen.getByRole('button',{name:'Confirm configure offer scheduling'}));await screen.findByRole('button',{name:'Retry this same scheduling setup'});expect(screen.getByLabelText('Business')).toBeDisabled();expect(fetcher.mock.calls.filter(call=>String(call[0]).includes('/scheduling?'))).toHaveLength(1);fireEvent.click(screen.getByRole('button',{name:'Sign out'}));await login();expect(screen.getByLabelText('Business')).toHaveValue(tenant);expect(screen.getByLabelText('Business')).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'Check current business type'}));await screen.findByRole('button',{name:'Retry this same scheduling setup'});expect(screen.queryByLabelText('Common start time')).toBeNull();expect(screen.queryByLabelText('Offer name')).toBeNull();expect(fetcher.mock.calls.filter(call=>String(call[0]).includes('/scheduling?'))).toHaveLength(1);expect(document.body.textContent).not.toContain('private-scheduling-portal');
});

it('connected detailing setup exposes rates only after fresh initialized Auto detailing owner context, with no housekeeping price controls',async()=>{
 const calls=vi.fn<typeof fetch>(async(input)=>{const url=String(input);if(url.includes('/token?'))return json({access_token:'private-detail-connected'});if(url.endsWith('/user'))return json({id:user});if(url.includes('/tenant_members?'))return json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]);if(url.includes('/services?')||url.includes('/bookings?'))return json([]);if(url.includes('/business-profile?'))return json({ok:true,data:{schemaVersion:1,tenantId:tenant,businessType:'AUTO_DETAILING',templateVersion:1}});if(url.includes('/api/profile?'))return json({ok:true,data:{schemaVersion:1,profile:{id:tenant,name:'Detailing',slug:'detailing',timezone:'America/Los_Angeles',currency:'USD',status:'active'}}});throw Error('unexpected writer');});vi.stubGlobal('fetch',calls);render(<MemoryRouter initialEntries={['/services']}><ConnectedPortal config={config} staging/></MemoryRouter>);await login();expect(screen.queryByLabelText('Package 1 amount in minor units')).toBeNull();fireEvent.click(screen.getByRole('button',{name:'Check detailing catalog eligibility'}));await screen.findByLabelText('Package 1 amount in minor units');fireEvent.click(screen.getByRole('link',{name:'Settings'}));fireEvent.click(screen.getByRole('link',{name:'BUSINESS TYPE & TEMPLATE'}));fireEvent.click(screen.getByRole('button',{name:'Check current business type'}));await screen.findByText('Current business type: Auto detailing. Permanent type; template contract version 1.');expect(screen.queryByLabelText('Offer price in minor units')).toBeNull();expect(screen.queryByRole('button',{name:'Review housekeeping offer price'})).toBeNull();expect(calls.mock.calls.filter(call=>String(call[0]).includes('/detailing-offers'))).toHaveLength(0);fireEvent.click(screen.getByRole('button',{name:'Sign out'}));expect(screen.queryByLabelText('Package 1 amount in minor units')).toBeNull();expect(document.body.textContent).not.toContain('private-detail-connected');
});
it('connected staff does not mount detailing authoring or perform business profile reads',async()=>{const calls=setup('BUSINESS_STAFF',async()=>{throw Error('unexpected writer');});await login();expect(screen.queryByRole('button',{name:'Check detailing catalog eligibility'})).toBeNull();expect(screen.queryByLabelText('Package 1 amount in minor units')).toBeNull();expect(calls.mock.calls.some(call=>String(call[0]).includes('/business-profile?')||String(call[0]).includes('/detailing-offers'))).toBe(false);});

it('connected Settings business deep link reads real closure-held owner context and never mounts demo editing inputs',async()=>{
 const calls=vi.fn<typeof fetch>(async(input,options)=>{const url=String(input);if(url.includes('/token?'))return json({access_token:'private-settings-owner'});if(url.endsWith('/user'))return json({id:user});if(url.includes('/tenant_members?'))return json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]);if(url.includes('/services?')||url.includes('/bookings?'))return json([]);if(url.includes('/business-profile?')){expect(new URL(url).searchParams.get('tenantId')).toBe(tenant);expect(options?.headers).toMatchObject({Authorization:'Bearer private-settings-owner'});return json({ok:true,data:{schemaVersion:1,tenantId:tenant,businessType:'AUTO_DETAILING',templateVersion:1}});}if(url.includes('/api/profile?')){expect(options?.headers).toMatchObject({Authorization:'Bearer private-settings-owner'});return json({ok:true,data:{schemaVersion:1,profile:{id:tenant,name:'Server settings business',slug:'server-settings-business',timezone:'America/Los_Angeles',currency:'USD',status:'active'}}});}throw Error('unexpected writer');});vi.stubGlobal('fetch',calls);render(<MemoryRouter initialEntries={['/settings/business']}><ConnectedPortal config={config} staging/></MemoryRouter>);await login();expect(screen.getByRole('heading',{name:'Settings',level:1})).toBeTruthy();expect(calls.mock.calls.some(call=>String(call[0]).includes('/api/profile?'))).toBe(false);expect(calls.mock.calls.filter(call=>String(call[0]).includes('/business-profile?'))).toHaveLength(1);fireEvent.click(screen.getByRole('button',{name:'Refresh verified business settings'}));await screen.findByText('Server settings business');expect(screen.getByText('USD')).toBeTruthy();expect(screen.getByText(/Verified permanent business type: Auto detailing/)).toBeTruthy();expect(screen.queryByLabelText('Business name')).toBeNull();expect(screen.queryByLabelText('Timezone (IANA)')).toBeNull();expect(document.body.textContent).not.toContain('private-settings-owner');expect(calls.mock.calls.some(call=>call[1]?.method==='PATCH')).toBe(false);fireEvent.click(screen.getByRole('link',{name:'BUSINESS TYPE & TEMPLATE'}));expect(screen.getByText('Unapplied template description')).toBeTruthy();expect(screen.getAllByRole('heading',{name:'Business setup'})).toHaveLength(1);expect(document.getElementById('connected-business-setup')).toBeTruthy();
});
it('signout during connected Settings read suppresses late prior-business metadata and ends its private capability',async()=>{
 let finish!:(value:Response)=>void;const calls=vi.fn<typeof fetch>(async(input)=>{const url=String(input);if(url.includes('/token?'))return json({access_token:'private-late-settings'});if(url.endsWith('/user'))return json({id:user});if(url.includes('/tenant_members?'))return json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]);if(url.includes('/services?')||url.includes('/bookings?'))return json([]);if(url.includes('/business-profile?'))return json({ok:true,data:{schemaVersion:1,tenantId:tenant,businessType:'HOUSEKEEPING',templateVersion:1}});if(url.includes('/api/profile?'))return new Promise(resolve=>finish=resolve);throw Error('unexpected');});vi.stubGlobal('fetch',calls);render(<MemoryRouter initialEntries={['/settings/business']}><ConnectedPortal config={config} staging/></MemoryRouter>);await login();fireEvent.click(screen.getByRole('button',{name:'Refresh verified business settings'}));await waitFor(()=>expect(finish).toBeTypeOf('function'));fireEvent.click(screen.getByRole('button',{name:'Sign out'}));await act(async()=>{finish(json({ok:true,data:{schemaVersion:1,profile:{id:tenant,name:'Private prior business',slug:'prior-business',timezone:'America/Los_Angeles',currency:'USD',status:'active'}}}));});expect(screen.queryByText('Private prior business')).toBeNull();expect(screen.queryByRole('heading',{name:'Settings',level:1})).toBeNull();expect(screen.getByLabelText('Email')).toHaveValue('');expect(document.body.textContent).not.toContain('private-late-settings');
});

function ownerDailyFixture(path:string,create?:(body:RequestInit|undefined)=>Promise<Response>){const calls=vi.fn<typeof fetch>(async(input,options)=>{const url=String(input);if(url.includes('/token?'))return json({access_token:'private-route-owner'});if(url.endsWith('/user'))return json({id:user});if(url.includes('/tenant_members'))return json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]);if(url.includes('/services?')||url.includes('/bookings?'))return json([]);if(url.includes('/business-profile?'))return json({ok:true,data:{schemaVersion:1,tenantId:tenant,businessType:'HOUSEKEEPING',templateVersion:1}});if(url.endsWith('/api/businesses')&&create)return create(options);throw Error('unexpected request');});vi.stubGlobal('fetch',calls);render(<MemoryRouter initialEntries={[path]}><ConnectedPortal config={config} staging/></MemoryRouter>);return calls;}
async function prepareRoutedBusiness(){fireEvent.click(screen.getByRole('button',{name:'Create a new staging business'}));for(const [label,value] of [['New business name','Reviewed test business'],['New business slug','reviewed-test-business'],['New business timezone','UTC'],['New business currency','USD'],['Permanent business type','HOUSEKEEPING']] as const)fireEvent.change(screen.getByLabelText(label),{target:{value}});fireEvent.click(screen.getByRole('button',{name:'Review new business'}));fireEvent.click(screen.getByRole('button',{name:'Confirm create staging business'}));}
it.each(['/','/bookings','/embed','/settings/business'])('established housekeeping at %s has no global setup writer or setup anchor',async(path)=>{const calls=ownerDailyFixture(path);await login();await act(async()=>{});expect(screen.queryByRole('heading',{name:'Business setup'})).toBeNull();expect(screen.queryByRole('button',{name:'Create a new staging business'})).toBeNull();expect(screen.queryByRole('button',{name:'Check current business type'})).toBeNull();expect(document.getElementById('connected-business-setup')).toBeNull();const posts=calls.mock.calls.filter(([url,options])=>options?.method==='POST'&&!String(url).includes('/token?'));
 for(const [url,options] of posts){
   expect(path).toBe('/embed');
   expect(new URL(String(url)).pathname).toBe('/rest/v1/rpc/booking_appearance');
   expect(JSON.parse(String(options?.body))).toEqual({p_tenant:tenant,p_expected_revision:null,p_design:null,p_name:null,p_mutation:null});
 }});
it.each(['/settings/business-type','/settings/business-type/','/settings/business-type//'])('explicit normalized setup route %s mounts one panel with a real anchor and no automatic creation',async(path)=>{const calls=ownerDailyFixture(path);await login();expect(screen.getAllByRole('heading',{name:'Business setup'})).toHaveLength(1);expect(document.getElementById('connected-business-setup')).toBeTruthy();expect(screen.getByRole('region',{name:'Connected settings'})).toContainElement(screen.getByRole('region',{name:'Business onboarding'}));expect(screen.getByRole('link',{name:'Go to existing business setup controls'})).toHaveAttribute('href','#connected-business-setup');expect(screen.getByRole('button',{name:'Create a new staging business'})).toBeEnabled();expect(calls.mock.calls.some(([url])=>String(url).endsWith('/api/businesses'))).toBe(false);});
it('uncertain business creation navigates with only a neutral recovery link and retains the same reviewed attempt',async()=>{const calls=ownerDailyFixture('/settings/business-type',()=>Promise.reject(Error('PRIVATE_UNKNOWN_DELIVERY')));await login();await prepareRoutedBusiness();await screen.findByRole('button',{name:'Retry this same business creation'});const original=String(calls.mock.calls.find(([url])=>String(url).endsWith('/api/businesses'))![1]!.body);fireEvent.click(screen.getByRole('link',{name:'Bookings'}));expect(screen.queryByRole('heading',{name:'Business setup'})).toBeNull();expect(screen.queryByRole('button',{name:'Retry this same business creation'})).toBeNull();expect(screen.queryByRole('button',{name:'Create a new staging business'})).toBeNull();expect(screen.getByLabelText('Business')).toBeDisabled();expect(screen.getByRole('link',{name:'Review retained business setup'})).toHaveAttribute('href','/settings/business-type#connected-business-setup');expect(document.body.textContent).not.toContain('Reviewed test business');expect(document.body.textContent).not.toContain('PRIVATE_UNKNOWN_DELIVERY');fireEvent.click(screen.getByRole('link',{name:'Review retained business setup'}));await screen.findByRole('button',{name:'Retry this same business creation'});expect(screen.getByText(/Attempt details:/)).toHaveTextContent('Reviewed test business');expect(screen.queryByLabelText('New business name')).toBeNull();expect(calls.mock.calls.filter(([url])=>String(url).endsWith('/api/businesses'))).toHaveLength(1);expect(String(calls.mock.calls.find(([url])=>String(url).endsWith('/api/businesses'))![1]!.body)).toBe(original);fireEvent.click(screen.getByRole('link',{name:'Booking Form'}));expect(screen.queryByRole('heading',{name:'Business setup'})).toBeNull();fireEvent.click(screen.getByRole('button',{name:'Sign out'}));expect(screen.queryByRole('link',{name:'Review retained business setup'})).toBeNull();expect(screen.queryByText(/Attempt details:/)).toBeNull();expect(calls.mock.calls.filter(([url])=>String(url).endsWith('/api/businesses'))).toHaveLength(1);});
it('pending creation survives leaving setup and settles locally without an automatic retry or replacement writer',async()=>{let finish!:(response:Response)=>void;const calls=ownerDailyFixture('/settings/business-type',()=>new Promise(resolve=>finish=resolve));await login();await prepareRoutedBusiness();await waitFor(()=>expect(finish).toBeTypeOf('function'));fireEvent.click(within(screen.getByRole('navigation',{name:'Portal sections'})).getByRole('link',{name:'Home'}));expect(screen.getByLabelText('Business')).toBeDisabled();expect(screen.queryByRole('button',{name:'Create a new staging business'})).toBeNull();expect(screen.queryByRole('button',{name:"Check this session's business creation state"})).toBeNull();await act(async()=>finish(json({ok:true,data:{schemaVersion:1,tenantId:service,businessType:'HOUSEKEEPING',templateVersion:1}})));fireEvent.click(screen.getByRole('link',{name:'Review retained business setup'}));await screen.findByRole('button',{name:'Open created business'});expect(screen.queryByRole('button',{name:'Create a new staging business'})).toBeNull();expect(calls.mock.calls.filter(([url])=>String(url).endsWith('/api/businesses'))).toHaveLength(1);});

it.each(['HOUSEKEEPING','AUTO_DETAILING'] as const)('opens the existing staging business setup from Availability for %s without writing settings',async(businessType)=>{
 const fetcher=vi.fn<typeof fetch>(async input=>{
  const url=String(input);
  if(url.includes('/auth/v1/token'))return json({access_token:'synthetic-settings-owner-token'});
  if(url.includes('/auth/v1/user'))return json({id:user});
  if(url.includes('/tenant_members'))return json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]);
  if(url.includes('/services?'))return catalog();
  if(url.includes('/bookings?'))return json([]);
  if(url.includes('/business-profile?'))return json({ok:true,data:{schemaVersion:1,tenantId:tenant,businessType,templateVersion:1}});
  throw Error('Unexpected request');
 });
 vi.stubGlobal('fetch',fetcher);
 render(<MemoryRouter initialEntries={['/settings']}><ConnectedPortal config={config} staging/></MemoryRouter>);
 await login();

 fireEvent.click(screen.getByRole('link',{name:'AVAILABILITY'}));
 expect(screen.getByRole('heading',{name:'AVAILABILITY'})).toBeTruthy();
 expect(screen.getByText('Verify your business type in Business setup to see the available options.')).toBeTruthy();
 expect(screen.queryByText(/configure scheduling for a new Housekeeping offer/)).toBeNull();
 const setup=screen.getByRole('link',{name:'Open staging business setup'});
 expect(setup).toHaveAttribute('href','/settings/business-type#connected-business-setup');
 fireEvent.click(setup);

 expect(screen.getByRole('heading',{name:'BUSINESS TYPE & TEMPLATE'})).toBeTruthy();
 expect(screen.getAllByRole('heading',{name:'Business setup'})).toHaveLength(1);
 const setupAnchor=document.getElementById('connected-business-setup');
 expect(setupAnchor).toBeTruthy();
 expect(setupAnchor).toHaveFocus();
 expect(fetcher.mock.calls.filter(([,options])=>options?.method&&options.method!=='GET')).toHaveLength(1);
});

it('distinguishes a failed service catalog refresh from a verified empty catalog',async()=>{
 let catalogUnavailable=true;
 const fetcher=vi.fn<typeof fetch>(async input=>{
  const url=String(input);
  if(url.includes('/auth/v1/token'))return json({access_token:'synthetic-services-owner-token'});
  if(url.includes('/auth/v1/user'))return json({id:user});
  if(url.includes('/tenant_members'))return json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]);
  if(url.includes('/bookings?'))return json([]);
  if(url.includes('/services?'))return catalogUnavailable?new Response('unavailable',{status:503}):json([]);
  throw Error('Unexpected request');
 });
 vi.stubGlobal('fetch',fetcher);
 render(<MemoryRouter initialEntries={['/services']}><ConnectedPortal config={config} staging/></MemoryRouter>);
 await login();

 await screen.findByText('The service catalog could not be verified. Refresh to try again.');
 expect(screen.queryByText('No simple services found.')).toBeNull();
 catalogUnavailable=false;
 fireEvent.click(screen.getByRole('button',{name:'Refresh'}));

 await screen.findByText('No simple services found.');
 expect(screen.queryByText(/The service catalog could not be verified/)).toBeNull();
 expect(fetcher.mock.calls.filter(([input])=>String(input).includes('/services?'))).toHaveLength(2);
});

const recoveryBooking={
 id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 tenant_id:tenant,
 reference:'LMN-VERIFIED-RECORD',
 state:'confirmed',
 slot_start:'2030-02-18T17:00:00.000Z',
 created_at:'2030-02-15T15:00:00.000Z',
};

it.each([
 {role:'BUSINESS_OWNER',operations:false,api:true},
 {role:'BUSINESS_OWNER',operations:true,api:true},
 {role:'BUSINESS_STAFF',operations:false,api:true},
 {role:'BUSINESS_OWNER',operations:false,api:false},
])('scopes earlier booking invoice access to the owner API ($role, operations=$operations, api=$api)',async({role,operations,api})=>{
 vi.stubEnv('VITE_RUNTIME_ENV','staging');
 for(const flag of ['OPERATING_SETTINGS','OWNER_INVENTORY','OWNER_CALENDAR','OWNER_OPERATIONS']){
  vi.stubEnv('VITE_'+flag+'_STAGING',String(operations));
 }
 try{
  const calls:string[]=[];
  vi.stubGlobal('fetch',async(input:RequestInfo|URL)=>{
   const url=new URL(String(input));
   calls.push(url.pathname);
   switch(url.pathname){
    case '/auth/v1/token':return json({access_token:'synthetic-invoice-owner'});
    case '/auth/v1/user':return json({id:user});
    case '/rest/v1/tenant_members':return json([{tenant_id:tenant,role}]);
    case '/rest/v1/services':return catalog();
    case '/rest/v1/bookings':return json([{...recoveryBooking,slot_end:'2030-02-18T18:00:00.000Z',
     selection:{serviceId:service},pricing:{},notes:null,address:null,customer_id:null,customer:null,
     payment_id:null,payment:null,history:[]}]);
    case '/api/owner-operations':return json({ok:true,data:{tenantId:tenant,timezone:'UTC',now:'2030-02-15T16:00:00.000Z',
     bookings:[],leads:[],customers:[],services:[],receipt:null}});
    case '/api/bookings/test-invoice':return json({ok:true,data:{tenantId:tenant,bookingId:recoveryBooking.id,status:'eligible'}});
    default:return new Response(null,{status:404});
   }
  });
  render(<MemoryRouter initialEntries={['/bookings/'+recoveryBooking.id]}>
   <ConnectedPortal config={api?config:{...config,bookingApiOrigin:undefined}} staging/>
  </MemoryRouter>);
  await login();
  await screen.findByRole('heading',{name:'Booking '+recoveryBooking.reference});
  const allowed=role==='BUSINESS_OWNER'&&api;
  if(allowed)await screen.findByRole('button',{name:'Issue test invoice'});
  else expect(screen.queryByRole('region',{name:'Booking test invoice'})).toBeNull();
  expect(calls.includes('/api/owner-operations')).toBe(operations);
  expect(calls.includes('/api/bookings/test-invoice')).toBe(allowed);
  expect(calls.includes('/api/bookings/payment-summary')).toBe(allowed);
 }finally{vi.unstubAllEnvs();}
});

function renderReadRecovery(
 path:string,
 readBookings:(url:URL)=>Promise<Response>,
 readServices:(options?:RequestInit)=>Promise<Response>,
){
 const fetcher=vi.fn<typeof fetch>(async(input,options)=>{
  const url=String(input);
  if(url.includes('/auth/v1/token'))return json({access_token:'synthetic-read-recovery-token'});
  if(url.includes('/auth/v1/user'))return json({id:user});
  if(url.includes('/tenant_members'))return json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]);
  if(url.includes('/rest/v1/bookings?'))return readBookings(new URL(url));
  if(url.includes('/rest/v1/services?'))return readServices(options);
  throw Error('Unexpected recovery fixture request');
 });
 vi.stubGlobal('fetch',fetcher);
 render(<MemoryRouter initialEntries={[path]}><ConnectedPortal config={config}/></MemoryRouter>);
 return fetcher;
}

it('keeps a verified service catalog and its authorized actions when bookings are unavailable',async()=>{
 let active=true;
 const fetcher=renderReadRecovery(
  '/services',
  async()=>new Response('unavailable',{status:503}),
  async options=>{
   if(options?.method==='PATCH'){
    active=JSON.parse(String(options.body)).active;
    return new Response(null,{status:204});
   }
   return json([{id:service,tenant_id:tenant,name:'Housekeeping',currency:'USD',duration_minutes:60,base_price:12500,active}]);
  },
 );
 await login();

 fireEvent.click(await screen.findByRole('button',{name:'Deactivate'}));
 await screen.findByRole('button',{name:'Activate'});
 expect(screen.queryByText(/service catalog could not be verified/)).toBeNull();
 const patch=fetcher.mock.calls.find(([,options])=>options?.method==='PATCH');
 expect(patch?.[1]?.body).toBe(JSON.stringify({active:false}));
 expect(String(patch?.[0])).toContain('tenant_id=eq.'+tenant);

 fireEvent.click(screen.getByRole('link',{name:'Bookings'}));
 await screen.findByText('Booking records could not be verified.');
 expect(screen.queryByText('No bookings found.')).toBeNull();
});

it('keeps verified booking records when the service catalog is unavailable',async()=>{
 renderReadRecovery('/bookings',async()=>json([recoveryBooking]),async()=>new Response('unavailable',{status:503}));
 await login();

 expect(await screen.findByRole('link',{name:recoveryBooking.reference})).toHaveAttribute('href','/bookings/'+recoveryBooking.id);
 expect(screen.queryByText('Booking records could not be verified.')).toBeNull();

 fireEvent.click(screen.getByRole('link',{name:'Services'}));
 await screen.findByText('The service catalog could not be verified. Refresh to try again.');
 expect(screen.queryByText('No simple services found.')).toBeNull();
});

it.each(['/bookings','/services'] as const)('discards even a fulfilled sibling of a late authentication failure on %s',async(path)=>{
 let refresh=false;
 let finishExpired!:(response:Response)=>void;
 let siblingReturned=false;
 const expired=()=>new Promise<Response>(resolve=>{finishExpired=resolve;});
 const arrival=async(response:Response)=>{
  siblingReturned=true;
  return response;
 };
 renderReadRecovery(
  path,
  async()=>refresh?(path==='/services'?expired():arrival(json([{...recoveryBooking,reference:'LMN-DO-NOT-DISPLAY'}]))):json([recoveryBooking]),
  async()=>refresh?(path==='/bookings'?expired():arrival(json([{id:service,tenant_id:tenant,name:'Do not display this catalog',currency:'USD',duration_minutes:60,base_price:12500,active:true}]))):catalog(),
 );
 await login();
 if(path==='/bookings')await screen.findByRole('link',{name:recoveryBooking.reference});
 else await screen.findByRole('button',{name:'Deactivate'});

 refresh=true;
 fireEvent.click(screen.getByRole('button',{name:'Refresh'}));
 await waitFor(()=>expect(finishExpired).toBeTypeOf('function'));
 expect(siblingReturned).toBe(true);
 expect(screen.queryByText(/LMN-DO-NOT-DISPLAY|Do not display this catalog/)).toBeNull();
 await act(async()=>{finishExpired(new Response('private-auth-detail',{status:401}));});

 expect(await screen.findByRole('alert')).toHaveTextContent('Please sign in again to view your business records.');
 expect(screen.getByRole('button',{name:'Sign in'})).toBeEnabled();
 expect(screen.queryByRole('button',{name:'Refresh'})).toBeNull();
 expect(screen.queryByText(/LMN-DO-NOT-DISPLAY|Do not display this catalog|private-auth-detail/)).toBeNull();
});

it('restores Refresh and verified bookings when the catalog request never returns',async()=>{
 let catalogStalled=false;
 renderReadRecovery('/bookings',async()=>json([recoveryBooking]),async()=>catalogStalled?new Promise(()=>{}):catalog());
 await login();
 await screen.findByRole('link',{name:recoveryBooking.reference});

 vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});
 catalogStalled=true;
 fireEvent.click(screen.getByRole('button',{name:'Refresh'}));
 expect(screen.getByRole('button',{name:'Refresh'})).toBeDisabled();
 await act(async()=>{await vi.advanceTimersByTimeAsync(15_000);});

 expect(screen.getByRole('button',{name:'Refresh'})).toBeEnabled();
 expect(screen.getByRole('link',{name:recoveryBooking.reference})).toBeVisible();
 fireEvent.click(screen.getByRole('link',{name:'Services'}));
 expect(screen.getByText('The service catalog could not be verified. Refresh to try again.')).toBeVisible();

 catalogStalled=false;
 await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Refresh'}));});
 expect(screen.getByRole('button',{name:'Deactivate'})).toBeEnabled();
});

it('prompts for sign-in immediately on one expired request while its sibling is permanently pending',async()=>{
 let refresh=false;
 renderReadRecovery(
  '/services',
  async()=>refresh?new Response('private-auth-detail',{status:401}):json([recoveryBooking]),
  async()=>refresh?new Promise(()=>{}):catalog(),
 );
 await login();
 await screen.findByRole('button',{name:'Deactivate'});

 refresh=true;
 fireEvent.click(screen.getByRole('button',{name:'Refresh'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('Please sign in again to view your business records.');
 expect(screen.getByRole('button',{name:'Sign in'})).toBeEnabled();
 expect(screen.queryByRole('button',{name:'Refresh'})).toBeNull();
});

it.each([200,401])('ignores timed-out data but still handles late authentication expiry (HTTP %s)',async(status)=>{
 let catalogRead=0;
 let finishOld!:(response:Response)=>void;
 renderReadRecovery(
  '/services',
  async()=>json([recoveryBooking]),
  async()=>{
   catalogRead++;
   if(catalogRead===2)return new Promise<Response>(resolve=>{finishOld=resolve;});
   return catalog();
  },
 );
 await login();
 await screen.findByRole('button',{name:'Deactivate'});

 vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});
 fireEvent.click(screen.getByRole('button',{name:'Refresh'}));
 await act(async()=>{await vi.advanceTimersByTimeAsync(15_000);});
 expect(screen.getByText('The service catalog could not be verified. Refresh to try again.')).toBeVisible();
 await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Refresh'}));});
 expect(screen.getByRole('button',{name:'Deactivate'})).toBeEnabled();

 const old=status===200
  ?json([{id:service,tenant_id:tenant,name:'Old catalog entry',currency:'USD',duration_minutes:60,base_price:12500,active:false}])
  :new Response('private-auth-detail',{status});
 await act(async()=>{finishOld(old);});
 expect(screen.queryByText(/Old catalog entry|private-auth-detail/)).toBeNull();
 if(status===401){
  expect(screen.getByRole('alert')).toHaveTextContent('Please sign in again to view your business records.');
  expect(screen.getByRole('button',{name:'Sign in'})).toBeEnabled();
 }else{
  expect(screen.getByRole('button',{name:'Deactivate'})).toBeEnabled();
 }
});

it('returns immediately to sign-in when a private booking detail read expires the owner session',async()=>{
 const fetcher=renderReadRecovery(
  '/bookings',
  async url=>url.searchParams.has('id')?new Response('private-detail-auth-error',{status:401}):json([recoveryBooking]),
  async()=>catalog(),
 );
 await login();
 const booking=await screen.findByRole('link',{name:recoveryBooking.reference});
 await act(async()=>{fireEvent.click(booking);});
 expect(fetcher.mock.calls.some(([input])=>new URL(String(input)).searchParams.has('id'))).toBe(true);
 await screen.findByRole('heading',{name:'Sign in to your business'});
 expect(screen.getByRole('alert')).toHaveTextContent('Please sign in again to view your business records.');
 expect(screen.getByRole('button',{name:'Sign in'})).toBeEnabled();
 expect(fetcher.mock.calls.filter(([input])=>new URL(String(input)).searchParams.has('id'))).toHaveLength(1);
 expect(screen.queryByRole('heading',{name:'Booking '+recoveryBooking.reference})).toBeNull();
 expect(screen.queryByText('private-detail-auth-error')).toBeNull();
});

it.each([
 {source:'service catalog',bookingsCount:'1',serviceCount:'Unavailable'},
 {source:'bookings',bookingsCount:'Unavailable',serviceCount:'1'},
])('keeps the verified Home section when the $source read fails and clears the error on Refresh',async({source,bookingsCount,serviceCount})=>{
 let outage=true;
 renderReadRecovery(
  '/',
  async()=>source==='bookings'&&outage?new Response('unavailable',{status:503}):json([recoveryBooking]),
  async()=>source==='service catalog'&&outage?new Response('unavailable',{status:503}):catalog(),
 );
 await login();
 const count=(label:string)=>screen.getByRole('heading',{name:label}).parentElement?.querySelector('strong');

 await waitFor(()=>{
  expect(count('Bookings loaded')).toHaveTextContent(bookingsCount);
  expect(count('Active services loaded')).toHaveTextContent(serviceCount);
 });
 if(source==='bookings'){
  expect(screen.getByText('Booking records could not be verified. Use Refresh to try again.')).toBeVisible();
  expect(screen.queryByRole('heading',{name:'No bookings loaded'})).toBeNull();
 }else{
  expect(screen.getByRole('link',{name:recoveryBooking.reference})).toHaveAttribute('href','/bookings/'+recoveryBooking.id);
  expect(screen.queryByText(/Booking records could not be verified/)).toBeNull();
 }
 expect(screen.getByText('Connected workspace')).toBeVisible();
 expect(screen.queryByText('Providers inactive')).toBeNull();
 expect(screen.queryByText(/payments and external providers remain inactive/)).toBeNull();

 outage=false;
 fireEvent.click(screen.getByRole('button',{name:'Refresh'}));
 expect(await screen.findByRole('link',{name:recoveryBooking.reference})).toBeVisible();
 expect(count('Bookings loaded')).toHaveTextContent('1');
 expect(count('Active services loaded')).toHaveTextContent('1');
 expect(screen.queryByText('Unavailable')).toBeNull();
});

it('filters only loaded bookings, distinguishes no matches from failed or empty reads, and can reset',async()=>{
 let result:'loaded'|'failed'|'empty'='loaded';
 const awaiting={...recoveryBooking,id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',reference:'LMN-AWAITING-PAYMENT',state:'pending_payment'};
 const requests=renderReadRecovery(
  '/bookings',
  async()=>result==='failed'?new Response('unavailable',{status:503}):json(result==='empty'?[]:[recoveryBooking,awaiting]),
  async()=>catalog(),
 );
 await login();
 await screen.findByRole('link',{name:awaiting.reference});
 const filter=screen.getByRole('combobox',{name:'Booking status'});
 expect(filter).toHaveAccessibleDescription('Filters up to 100 recent records loaded for this business.');
 expect(screen.getByRole('option',{name:'Awaiting payment'})).toHaveValue('pending_payment');
 const callsBeforeFiltering=requests.mock.calls.length;

 fireEvent.change(filter,{target:{value:'confirmed'}});
 expect(screen.getByRole('link',{name:recoveryBooking.reference})).toBeVisible();
 expect(screen.queryByRole('link',{name:awaiting.reference})).toBeNull();

 fireEvent.change(filter,{target:{value:'cancelled'}});
 expect(screen.getByText('No loaded bookings match this status.')).toBeVisible();
 expect(screen.queryByText('No bookings found.')).toBeNull();
 expect(requests.mock.calls).toHaveLength(callsBeforeFiltering);

 result='failed';
 fireEvent.click(screen.getByRole('button',{name:'Refresh'}));
 await screen.findByText('Booking records could not be verified.');
 expect(screen.queryByText('No loaded bookings match this status.')).toBeNull();
 expect(filter).toHaveValue('cancelled');
 expect(screen.getByRole('button',{name:'Reset status filter'})).toBeEnabled();

 result='empty';
 fireEvent.click(screen.getByRole('button',{name:'Refresh'}));
 await screen.findByText('No bookings found.');
 expect(screen.queryByText('No loaded bookings match this status.')).toBeNull();
 expect(filter).toHaveValue('cancelled');

 result='loaded';
 fireEvent.click(screen.getByRole('button',{name:'Refresh'}));
 await screen.findByText('No loaded bookings match this status.');
 fireEvent.click(screen.getByRole('button',{name:'Reset status filter'}));
 expect(filter).toHaveFocus();
 expect(screen.getByRole('option',{name:'All statuses',selected:true})).toBeInTheDocument();
 expect(screen.getByRole('link',{name:recoveryBooking.reference})).toBeVisible();
 expect(screen.getByRole('link',{name:awaiting.reference})).toBeVisible();
});

it('resets the status filter across business selection and sign-in sessions',async()=>{
 const secondBusiness='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
 const secondBooking={...recoveryBooking,tenant_id:secondBusiness,id:'dddddddd-dddd-4ddd-8ddd-dddddddddddd',reference:'LMN-SECOND-BUSINESS',state:'pending_payment'};
 const requests=vi.fn<typeof fetch>(async input=>{
  const url=new URL(String(input));
  if(url.pathname==='/auth/v1/token')return json({access_token:'synthetic-booking-filter-owner'});
  if(url.pathname==='/auth/v1/user')return json({id:user});
  if(url.pathname==='/rest/v1/tenant_members')return json([tenant,secondBusiness].map(tenant_id=>({tenant_id,role:'BUSINESS_OWNER'})));
  if(url.pathname==='/rest/v1/services')return json([]);
  if(url.pathname==='/rest/v1/bookings')return json([url.searchParams.get('tenant_id')==='eq.'+secondBusiness?secondBooking:recoveryBooking]);
  throw Error('Unexpected filter scope fixture request');
 });
 vi.stubGlobal('fetch',requests);
 render(<MemoryRouter initialEntries={['/bookings']}><ConnectedPortal config={config}/></MemoryRouter>);
 await login();
 await screen.findByRole('link',{name:recoveryBooking.reference});
 fireEvent.change(screen.getByRole('combobox',{name:'Booking status'}),{target:{value:'confirmed'}});

 fireEvent.change(screen.getByRole('combobox',{name:'Business'}),{target:{value:secondBusiness}});
 expect(await screen.findByRole('link',{name:secondBooking.reference})).toBeVisible();
 expect(screen.getByRole('option',{name:'All statuses',selected:true})).toBeInTheDocument();
 expect(screen.queryByRole('link',{name:recoveryBooking.reference})).toBeNull();
 fireEvent.change(screen.getByRole('combobox',{name:'Booking status'}),{target:{value:'cancelled'}});
 expect(screen.getByText('No loaded bookings match this status.')).toBeVisible();

 fireEvent.click(screen.getByRole('button',{name:'Sign out'}));
 expect(screen.queryByRole('combobox',{name:'Booking status'})).toBeNull();
 await login();
 expect(await screen.findByRole('link',{name:recoveryBooking.reference})).toBeVisible();
 expect(screen.getByRole('option',{name:'All statuses',selected:true})).toBeInTheDocument();
 expect(screen.queryByRole('link',{name:secondBooking.reference})).toBeNull();
});

function businessDatePortal({
 memberships=[{tenant_id:tenant,role:'BUSINESS_OWNER'}],
 bookings=()=>[recoveryBooking],
 profile,
}:{
 memberships?:Array<{tenant_id:string;role:string}>;
 bookings?:(businessId:string)=>typeof recoveryBooking[];
 profile:(businessId:string)=>Promise<Response>;
}){
 const requests=vi.fn<typeof fetch>(async input=>{
  const url=new URL(String(input));
  const businessId=url.searchParams.get('tenant_id')?.replace(/^eq\./,'')??'';
  if(url.pathname==='/auth/v1/token')return json({access_token:'synthetic-business-date-owner'});
  if(url.pathname==='/auth/v1/user')return json({id:user});
  if(url.pathname==='/rest/v1/tenant_members')return json(memberships);
  if(url.pathname==='/rest/v1/services')return json([]);
  if(url.pathname==='/rest/v1/bookings')return json(bookings(businessId));
  if(url.pathname==='/api/profile')return profile(url.searchParams.get('tenantId')??'');
  throw Error('Unexpected date fixture request');
 });
 vi.stubGlobal('fetch',requests);
 render(<MemoryRouter initialEntries={['/bookings']}><ConnectedPortal config={config}/></MemoryRouter>);
 return requests;
}

function verifiedBusinessTimezone(id:string,timezone:string){
 return json({ok:true,data:{schemaVersion:1,profile:{
  id,name:'Verified business',slug:'verified-business',timezone,currency:'USD',status:'active',
 }}});
}

it('filters scheduled dates in the verified business timezone across a DST change and combines with status',async()=>{
 const rows=[
  {...recoveryBooking,reference:'LMN-PREVIOUS-DAY',slot_start:'2026-03-08T07:59:00.000Z'},
  {...recoveryBooking,id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',reference:'LMN-BEFORE-CLOCK-CHANGE',slot_start:'2026-03-08T09:30:00.000Z'},
  {...recoveryBooking,id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',reference:'LMN-AFTER-CLOCK-CHANGE',state:'pending_payment',slot_start:'2026-03-08T10:30:00.000Z'},
  {...recoveryBooking,id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3',reference:'LMN-NEXT-DAY',slot_start:'2026-03-09T07:00:00.000Z'},
 ];
 const requests=businessDatePortal({
  bookings:()=>rows,
  profile:async id=>verifiedBusinessTimezone(id,'America/Los_Angeles'),
 });
 await login();
 await screen.findByRole('link',{name:'LMN-PREVIOUS-DAY'});
 expect(screen.queryByLabelText('Scheduled date')).toBeNull();
 expect(requests.mock.calls.some(([url])=>String(url).includes('/api/profile?'))).toBe(false);

 fireEvent.click(screen.getByRole('button',{name:'Filter by scheduled date'}));
 const date=await screen.findByLabelText('Scheduled date');
 expect(date).toHaveAccessibleDescription('Date filtering uses America/Los_Angeles. The table shows times in your device timezone.');
 expect(requests.mock.calls.filter(([url])=>String(url).includes('/api/profile?tenantId='+tenant))).toHaveLength(1);
 const requestsBeforeFiltering=requests.mock.calls.length;

 fireEvent.change(date,{target:{value:'2026-03-08'}});
 expect(screen.getByRole('link',{name:'LMN-BEFORE-CLOCK-CHANGE'})).toBeVisible();
 expect(screen.getByRole('link',{name:'LMN-AFTER-CLOCK-CHANGE'})).toBeVisible();
 expect(screen.queryByRole('link',{name:'LMN-PREVIOUS-DAY'})).toBeNull();
 expect(screen.queryByRole('link',{name:'LMN-NEXT-DAY'})).toBeNull();
 fireEvent.change(screen.getByRole('combobox',{name:'Booking status'}),{target:{value:'confirmed'}});
 expect(screen.getByRole('link',{name:'LMN-BEFORE-CLOCK-CHANGE'})).toBeVisible();
 expect(screen.queryByRole('link',{name:'LMN-AFTER-CLOCK-CHANGE'})).toBeNull();

 fireEvent.change(date,{target:{value:'2026-03-10'}});
 expect(screen.getByText('No loaded bookings match the selected status and date.')).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:'Reset scheduled date'}));
 expect(date).toHaveFocus();
 expect(date).toHaveValue('');
 expect(screen.getByRole('combobox',{name:'Booking status'})).toHaveValue('confirmed');
 expect(screen.getByRole('link',{name:'LMN-NEXT-DAY'})).toBeVisible();
 expect(requests.mock.calls).toHaveLength(requestsBeforeFiltering);
});

it('keeps bookings available when business timezone verification fails and retries only on request',async()=>{
 let profileCalls=0;
 businessDatePortal({profile:async id=>{
  profileCalls++;
  if(profileCalls===1)return new Response('private-error',{status:503});
  return verifiedBusinessTimezone(id,profileCalls===2?'UTC':'America/Chicago');
 }});
 await login();
 await screen.findByRole('link',{name:recoveryBooking.reference});
 fireEvent.click(screen.getByRole('button',{name:'Filter by scheduled date'}));

 expect(await screen.findByText('The business timezone could not be verified. Status filtering is still available.')).toBeVisible();
 expect(screen.queryByLabelText('Scheduled date')).toBeNull();
 expect(screen.getByRole('link',{name:recoveryBooking.reference})).toBeVisible();
 expect(screen.getByRole('combobox',{name:'Booking status'})).toBeEnabled();
 expect(screen.queryByText('private-error')).toBeNull();
 expect(profileCalls).toBe(1);

 fireEvent.click(screen.getByRole('button',{name:'Retry business timezone'}));
 const date=await screen.findByLabelText('Scheduled date');
 expect(date).toHaveAccessibleDescription('Date filtering uses UTC. The table shows times in your device timezone.');
 expect(profileCalls).toBe(2);

 fireEvent.change(date,{target:{value:'2030-02-20'}});
 expect(screen.getByText('No loaded bookings match this scheduled date.')).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:'Refresh business timezone'}));
 const refreshedDate=await screen.findByLabelText('Scheduled date');
 expect(refreshedDate).toHaveAccessibleDescription('Date filtering uses America/Chicago. The table shows times in your device timezone.');
 expect(refreshedDate).toHaveValue('');
 expect(screen.getByRole('link',{name:recoveryBooking.reference})).toBeVisible();
 expect(profileCalls).toBe(3);
});

it('does not carry a date or a late verified timezone into another business or sign-in session',async()=>{
 const secondBusiness='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
 const secondBooking={...recoveryBooking,tenant_id:secondBusiness,id:'dddddddd-dddd-4ddd-8ddd-dddddddddddd',reference:'LMN-CURRENT-BUSINESS-DATE'};
 let finishOld!:(response:Response)=>void;
 businessDatePortal({
  memberships:[tenant,secondBusiness].map(tenant_id=>({tenant_id,role:'BUSINESS_OWNER'})),
  bookings:id=>id===secondBusiness?[secondBooking]:[recoveryBooking],
  profile:id=>id===tenant?new Promise(resolve=>{finishOld=resolve;}):Promise.resolve(verifiedBusinessTimezone(id,'UTC')),
 });
 await login();
 await screen.findByRole('link',{name:recoveryBooking.reference});
 fireEvent.click(screen.getByRole('button',{name:'Filter by scheduled date'}));
 await waitFor(()=>expect(finishOld).toBeTypeOf('function'));
 expect(screen.getByRole('button',{name:'Filter by scheduled date'})).toBeDisabled();

 fireEvent.change(screen.getByRole('combobox',{name:'Business'}),{target:{value:secondBusiness}});
 await screen.findByRole('link',{name:secondBooking.reference});
 fireEvent.click(screen.getByRole('button',{name:'Filter by scheduled date'}));
 const date=await screen.findByLabelText('Scheduled date');
 expect(date).toHaveValue('');
 await act(async()=>{finishOld(verifiedBusinessTimezone(tenant,'America/Los_Angeles'));});
 expect(date).toHaveAccessibleDescription('Date filtering uses UTC. The table shows times in your device timezone.');
 expect(screen.queryByText(/America\/Los_Angeles/)).toBeNull();

 fireEvent.change(date,{target:{value:'2030-02-18'}});
 fireEvent.click(screen.getByRole('button',{name:'Sign out'}));
 expect(screen.queryByLabelText('Scheduled date')).toBeNull();
 await login();
 await screen.findByRole('link',{name:recoveryBooking.reference});
 expect(screen.getByRole('button',{name:'Filter by scheduled date'})).toBeEnabled();
 expect(screen.queryByLabelText('Scheduled date')).toBeNull();
});

it('does not offer business date filtering to a non-owner without verified timezone authority',async()=>{
 const profile=vi.fn(async id=>verifiedBusinessTimezone(id,'UTC'));
 businessDatePortal({memberships:[{tenant_id:tenant,role:'BUSINESS_STAFF'}],profile});
 await login();
 await screen.findByRole('link',{name:recoveryBooking.reference});
 expect(screen.getByRole('combobox',{name:'Booking status'})).toBeEnabled();
 expect(screen.queryByRole('button',{name:'Filter by scheduled date'})).toBeNull();
 expect(profile).not.toHaveBeenCalled();
});

it('returns to sign-in when the authoritative business timezone read invalidates the current session',async()=>{
 businessDatePortal({profile:async()=>new Response(JSON.stringify({ok:false,code:'UNAUTHENTICATED',message:'private-session-detail'}),{status:401})});
 await login();
 await screen.findByRole('link',{name:recoveryBooking.reference});
 fireEvent.click(screen.getByRole('button',{name:'Filter by scheduled date'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('Please sign in again to view your business records.');
 expect(screen.getByRole('button',{name:'Sign in'})).toBeEnabled();
 expect(screen.queryByRole('link',{name:recoveryBooking.reference})).toBeNull();
 expect(screen.queryByText('private-session-detail')).toBeNull();
});

it('withholds the business timezone when the selected business role changes while its profile is loading',async()=>{
 const memberships=[{tenant_id:tenant,role:'BUSINESS_OWNER'}];
 let finishProfile!:()=>void;
 const requests=businessDatePortal({
  memberships,
  profile:id=>new Promise(resolve=>{finishProfile=()=>resolve(verifiedBusinessTimezone(id,'America/Chicago'));}),
 });
 await login();
 await screen.findByRole('link',{name:recoveryBooking.reference});
 fireEvent.click(screen.getByRole('button',{name:'Filter by scheduled date'}));
 await waitFor(()=>expect(finishProfile).toBeTypeOf('function'));
 expect(requests.mock.calls.filter(([url])=>String(url).includes('/tenant_members?'))).toHaveLength(2);

 memberships[0]!.role='BUSINESS_STAFF';
 await act(async()=>{finishProfile();});

 expect(await screen.findByText('The business timezone could not be verified. Status filtering is still available.')).toBeVisible();
 expect(requests.mock.calls.filter(([url])=>String(url).includes('/tenant_members?'))).toHaveLength(3);
 expect(screen.queryByText(/America\/Chicago/)).toBeNull();
 expect(screen.queryByLabelText('Scheduled date')).toBeNull();
 expect(screen.getByRole('combobox',{name:'Booking status'})).toBeEnabled();
 expect(screen.getByRole('link',{name:recoveryBooking.reference})).toBeVisible();
});
