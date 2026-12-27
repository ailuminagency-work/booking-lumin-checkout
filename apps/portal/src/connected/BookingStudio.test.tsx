import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {createRuntimeClient,PaidSimpleDraftError,type ServiceRow} from '@lumin/runtime-client';
import {defaultFormDesign,formDesignHash,readFormDesign} from '@lumin/flow-ui/src/BookingCard';
import {PaidSimplePublisher} from './PaidSimplePublisher';
import {GuidedInstall,StepDesign,useBookingStyle} from './BookingStudio';
import {RAILWAY_STAGING_CHECKOUT_ORIGIN as origin} from './stagingCheckoutOrigin';

const tenant='11111111-1111-4111-8111-111111111111',flowId='22222222-2222-4222-8222-222222222222',serviceId='33333333-3333-4333-8333-333333333333';
const service:ServiceRow={id:serviceId,tenant_id:tenant,name:'Sailing',currency:'USD',duration_minutes:60,base_price:12500,active:true};
const receipt={versionId:flowId,installationId:serviceId,renderSchemaVersion:3,hostedPath:'/checkout/flow/'+serviceId};
const json=(value:unknown)=>new Response(JSON.stringify(value));
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});
const tab=(name:string)=>fireEvent.click(screen.getByRole('tab',{name}));
const button=(name:string)=>screen.getByRole('button',{name});
const pick=(group:string,name:string)=>fireEvent.click(within(screen.getByRole('group',{name:group})).getByRole('button',{name}));
it('previews all six stages with the service, order and styling, without sending a booking',async()=>{
 const fetch=vi.fn<typeof globalThis.fetch>(async(input)=>String(input).includes('token')?json({access_token:'synthetic'}):json({id:flowId}));
 const client=createRuntimeClient({url:'https://example.supabase.co',publishableKey:'sb_publishable_synthetic',tenantId:tenant,bookingApiOrigin:'https://api.example.test'},fetch);
 await client.signIn('owner@example.test','fixture');
 render(<PaidSimplePublisher guided client={client} tenantId={tenant} role="BUSINESS_OWNER" services={[service]} staging/>);
 fireEvent.change(screen.getByLabelText('Draft simple service'),{target:{value:serviceId}});
 fireEvent.change(screen.getByLabelText('Draft name'),{target:{value:'Private trip'}});
 tab('Design');
 pick('Card style','Outline');
 fireEvent.click(button('Apply this card style to every step'));
 pick('Transition','Fade');pick('Progress','Dots');pick('First after service','Contact');
 fireEvent.change(screen.getByLabelText('Heading for service'),{target:{value:'2'}});
 const panel=()=>within(screen.getByRole('complementary',{name:'Guided form preview'}));
 expect(panel().getByText(/What you.re booking/)).toBeVisible();
 expect(button('Save step design')).toBeDisabled();
 tab('Preview');
 expect(panel().getByText(/125/)).toBeVisible();
 for(const [action,title] of [['Continue','Your details'],['Continue','Date & time'],['Continue','Review your request'],
 ['Preview hold','Review your request'],['Preview payment','Test payment'],['Preview confirmation','Booking confirmed']] as const){
  const navigation=panel().getByRole('button',{name:action});
  navigation.focus();
  fireEvent.click(navigation);
  const h=panel().getByRole('heading',{name:title});
  if(action!=='Preview hold')expect(h).toHaveFocus();
  expect(h.closest('article')).toHaveAttribute('data-card','outline');
  expect(h.closest('.bl-panel')).toHaveAttribute('data-motion','fade');
 }
 fireEvent.click(button('Start over'));
 expect(panel().getByText('Step 1 of 6')).toBeVisible();
 expect(fetch).toHaveBeenCalledTimes(2);
});

it('keeps the new style through a lost save reply and same-draft recovery',async()=>{
 let generated='';
 const client=createRuntimeClient({url:'https://example.supabase.co',publishableKey:'sb_publishable_synthetic',tenantId:tenant,bookingApiOrigin:'https://api.example.test'},async (input,init)=>{
   const path=new URL(String(input)).pathname;
   if(path.includes('token'))return json({access_token:'synthetic'});
   if(path.includes('/auth/'))return json({id:flowId});
   if(path.endsWith('/booking_form_design'))return json({tenantId:tenant,flowId:generated,draftRevision:1,revision:0,design:null});
   if(path.endsWith('/draft')&&init?.method==='POST'){
     generated=path.split('/').at(-2)!;
     throw Error('lost reply');
   }
   if(path.endsWith('/'+generated+'/draft'))return json({ok:true,data:{flowId:generated,revision:1,serviceId,name:'Private trip',presentation:{accentColor:'#4f46e5',layout:'stacked'}}});
   throw Error('Unexpected request');
 });
 await client.signIn('owner@example.test','fixture');
 render(<PaidSimplePublisher guided client={client} tenantId={tenant} role="BUSINESS_OWNER" services={[service]} staging/>);
 fireEvent.change(screen.getByLabelText('Draft simple service'),{target:{value:serviceId}});
 fireEvent.change(screen.getByLabelText('Draft name'),{target:{value:'Private trip'}});
 tab('Design');
 pick('Card style','Plain');
 fireEvent.click(button('Save draft'));
 await screen.findByText(/Draft writes are locked/);
 expect(button('Save step design')).toBeDisabled();
 expect(button('Plain')).toHaveAttribute('aria-pressed','true');
 fireEvent.click(button('Load draft'));
 await screen.findByText(/Current draft revision 1 loaded/);
 await waitFor(()=>expect(button('Save step design')).toBeEnabled());
 expect(button('Plain')).toHaveAttribute('aria-pressed','true');
 expect(screen.getByText('Unsaved step design')).toBeVisible();
});

it.each([true,false])('keeps unsaved design only when creating, never on opening another draft (creating=%s)',async creating=>{
 const client={formDesign:vi.fn(async()=>({revision:0,design:null}))};
 function Harness({id,revision}:{id:string;revision?:number}){
  const studio=useBookingStyle({client,tenantId:tenant,flowId:id,revision,creating:!!id&&creating});
  return <StepDesign studio={studio} blocked={false}/>;
 }
 const app=render(<Harness id=""/>);
 pick('Card style','Plain');
 app.rerender(<Harness id={flowId}/>);
 app.rerender(<Harness id={flowId} revision={1}/>);
 await screen.findByText(creating?'Unsaved step design':'Default design');
 expect(button(creating?'Plain':'Elevated')).toHaveAttribute('aria-pressed','true');
 expect(button('Save step design').hasAttribute('disabled')).toBe(!creating);
 expect(client.formDesign).toHaveBeenCalledTimes(1);
});

it('only offers a guided embed for the matching verified revision and installation',async()=>{
 const client=createRuntimeClient({url:'https://example.supabase.co',publishableKey:'sb_publishable_synthetic',tenantId:tenant,bookingApiOrigin:'https://api.example.test'},async input=>{
   const path=new URL(String(input)).pathname;
   if(path.includes('token'))return json({access_token:'synthetic'});
   if(path.includes('/auth/'))return json({id:flowId});
   if(path.endsWith('/booking_form_design'))return json({tenantId:tenant,flowId,draftRevision:3,revision:1,design:formDesignHash({...defaultFormDesign,motion:'fade'})});
   if(path.endsWith('/publish-draft'))return json({ok:true,data:{flowId,draftRevision:3,publication:receipt}});
   if(path.endsWith('/draft'))return json({ok:true,data:{flowId,revision:3,serviceId,name:'Private trip',presentation:{accentColor:'#0f766e',layout:'compact'}}});
   throw Error('Unexpected request');
 });
 await client.signIn('owner@example.test','fixture');
 render(<PaidSimplePublisher guided client={client} tenantId={tenant} role="BUSINESS_OWNER" services={[service]} staging/>);
 fireEvent.change(screen.getByLabelText('Draft ID'),{target:{value:flowId}});
 fireEvent.click(button('Load draft'));
 await screen.findByText(/Current draft revision 3 loaded/);
 tab('Design');
 await screen.findByText('Saved step design · v1');
 tab('Install & Health');
 expect(screen.queryByRole('link',{name:/Open guided/})).toBeNull();
 tab('Publish');
 fireEvent.click(button('Publish saved draft'));
 await screen.findByText('Staging form published');
 tab('Install & Health');
 const link=screen.getByRole('link',{name:/Open guided/}).getAttribute('href')!;
 expect(link).toBe(origin+receipt.hostedPath+formDesignHash({...defaultFormDesign,motion:'fade'}));
 tab('Build');
 fireEvent.change(screen.getByLabelText('Draft name'),{target:{value:'New trip'}});
 tab('Install & Health');
 expect(screen.queryByRole('link',{name:/Open guided/})).toBeNull();
});

it('verifies design before copying, preserves pinned links and blocks conflicting edits',async()=>{
 let design:string|null=null;
 const store=vi.fn(async(_tenant:string,_flow:string,_rev:number,write?:{revision:number;design:string})=>{
   if(write)design=write.design;
   return {revision:design?1:0,design};
 });
 const client={formDesign:store};
 function Harness({revision,url=origin+receipt.hostedPath}:{revision:number;url?:string}){
  const studio=useBookingStyle({client,tenantId:tenant,flowId,revision});
  return <><StepDesign studio={studio} blocked={false}/><GuidedInstall studio={studio} url={url}/></>;
 }
 const app=render(<Harness revision={1}/>);
 await screen.findByText('Default design');
 pick('Card style','Plain');
 expect(screen.queryByRole('link')).toBeNull();
 fireEvent.click(button('Save step design'));
 await screen.findByText('Saved step design · v1');
 const link=screen.getByRole('link').getAttribute('href')!;
 expect(readFormDesign(new URL(link).hash)?.steps.service.card).toBe('plain');
 expect(link).toBe(origin+receipt.hostedPath+design);
 expect((screen.getByDisplayValue(/<iframe/) as HTMLTextAreaElement).value).toContain(link);
 pick('Card style','Outline');
 design=formDesignHash(defaultFormDesign);
 app.rerender(<Harness revision={2}/>);
 await screen.findByRole('alert');
 expect(screen.queryByRole('link')).toBeNull();
 fireEvent.click(button('Reload design'));
 await screen.findByText('Saved step design · v1');
 expect(screen.getByRole('link').getAttribute('href')).not.toBe(link);
 app.rerender(<Harness revision={2} url="https://unapproved.example.test/checkout/flow/fake"/>);
 expect(screen.queryByRole('link')).toBeNull();
});

it.each(['rejected','not_sent'] as const)('preserves step edits on a failed first save (%s) and enables safe retry',async delivery=>{
 const client=createRuntimeClient({url:'https://example.supabase.co',publishableKey:'sb_publishable_synthetic',tenantId:tenant,bookingApiOrigin:'https://api.example.test'},async input=>String(input).includes('token')?json({access_token:'synthetic'}):json({id:flowId}));
 await client.signIn('owner@example.test','fixture');
 let rejectSave!:(e:unknown)=>void;
 vi.spyOn(client,'savePaidSimpleDraft').mockImplementation(()=>new Promise((_,reject)=>{rejectSave=reject;}));
 const design=vi.spyOn(client,'formDesign');
 render(<PaidSimplePublisher guided client={client} tenantId={tenant} role="BUSINESS_OWNER" services={[service]} staging/>);
 fireEvent.change(screen.getByLabelText('Draft simple service'),{target:{value:serviceId}});
 fireEvent.change(screen.getByLabelText('Draft name'),{target:{value:'Private trip'}});
 tab('Design');
 pick('Card style','Outline');
 fireEvent.click(button('Save draft'));
 await screen.findByText('Saving draft...');
 rejectSave(new PaidSimpleDraftError(delivery,'Save did not complete.'));
 await screen.findByText('Save did not complete.');
 expect(button('Outline')).toHaveAttribute('aria-pressed','true');
 expect(button('Save draft')).toBeEnabled();
 expect(button('Save step design')).toBeDisabled();
 expect(design).not.toHaveBeenCalled();
});
