import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {defaultFormDesign,formDesignHash} from '@lumin/flow-ui/src/BookingCard';
import {HostedFlow} from './HostedFlow';
import {defaultAppearance} from '@lumin/flow-ui/src/v5-appearance';
import {encodeAppearance,installationFragment} from '@lumin/flow-ui/src/v5-codec';

const id='11111111-1111-4111-8111-111111111111';
const reference='LMN-'+id.replaceAll('-','').toUpperCase();
const service={id,name:'Exterior clean',durationMinutes:30,price:{amount:12500,currency:'USD'}};
const publication={name:'Reserve a visit',draftRevision:1,presentation:{accentColor:'#0e7490',layout:'compact'}};
const paid={versionId:id,renderSchemaVersion:3,submissionMode:'paid_service_request',paymentMode:'staging_mock',simulated:true,service};
const token='t'.repeat(43);
const checkout={...paid,publication};
const success=(data:unknown)=>new Response(JSON.stringify({ok:true,data}));
const receipt={schemaVersion:1,bookingId:id,paymentId:'33333333-3333-4333-8333-333333333333',
 state:'confirmed',replayed:false,provider:'staging_mock',simulated:true};
const day='2030-01-01';
const slot=new Date(day+'T10:00').toISOString();

function open(options:{
 contactFirst?:boolean;
 hash?:string;
 config?:unknown;
 lost?:boolean;
 mismatch?:boolean;
}={}){
 const design=formDesignHash({...defaultFormDesign,contactFirst:!!options.contactFirst,motion:'fade',
  button:'pill',steps:{...defaultFormDesign.steps,service:{title:1,card:'outline'}}});
 vi.stubGlobal('location',{protocol:'https:',hash:options.hash??design});
 const requests:string[]=[],payments:string[]=[],holds:string[]=[];
 const transport=vi.fn(async(url:string,init:RequestInit)=>{
  if(url.includes('/availability')){
   const start=new Date(new URL(url).searchParams.get('from')!);
   start.setHours(10);
   return success({schemaVersion:1,serviceId:id,durationMinutes:30,slots:[{
    start:start.toISOString(),end:new Date(start.getTime()+1800000).toISOString(),remainingCapacity:1,
   }]});
  }
  if(url.includes('/sessions'))return success({sessionToken:token,expiresAt:'2035-01-01T00:00:00Z',render:options.config??checkout});
  if(url.endsWith('/request')){
   requests.push(String(init.body));
   if(options.lost&&requests.length===1)throw new Error('response lost');
   return success({reference,state:'draft',confirmed:false});
  }
  if(url.endsWith('/hold')){
   holds.push(String(init.body));
   return success({schemaVersion:1,bookingId:id,holdId:id,status:'active',expiresAt:'2030-01-01T09:59:00Z'});
  }
  if(url.endsWith('/mock-payment')){
   payments.push(String(init.body));
   if(options.lost&&payments.length===1)throw new Error('response lost');
   return success(options.mismatch?{...receipt,bookingId:'22222222-2222-4222-8222-222222222222'}:receipt);
  }
  throw new Error('Unexpected operation');
 });
 vi.stubGlobal('fetch',transport);
 render(<HostedFlow installationId={id} apiUrl="https://api.example"/>);
 return {requests,holds,payments,transport};
}

const button=(name:string)=>screen.getByRole('button',{name});
const click=(name:string)=>fireEvent.click(button(name));
const enter=(label:string,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
const next=()=>click('Continue');
function contact(){
 enter('Your name','Synthetic Guest');
 enter('Email','guest@example.test');
 next();
}
async function schedule(){
 enter('Requested date',day);
 await waitFor(()=>expect(screen.getByLabelText('Available time')).toBeEnabled());
 enter('Available time',slot);
 next();
}
async function toReview(){
 await screen.findByRole('heading',{name:'Choose your experience'});
 next();
 await schedule();
 contact();
 expect(screen.getByText('Step 4 of 6')).toBeVisible();
}

afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});

it.each([false,true])('walks the configured order, then explicitly requests, holds and pays (contact first %s)',async contactFirst=>{
 const {requests,payments,holds,transport}=open({contactFirst});
 await screen.findByRole('heading',{name:'Choose your experience'});
 expect(screen.getByRole('article')).toHaveAttribute('data-card','outline');
 expect(screen.getByRole('article')).toHaveAttribute('data-button','pill');
 expect(screen.getByRole('article')).toHaveStyle({'--bl-accent':'#0e7490'});
 expect(screen.getByText('$125.00 USD')).toBeVisible();
 expect(transport).toHaveBeenCalledTimes(1);
 expect(screen.queryByLabelText('Email')).toBeNull();
 next();
 expect(screen.getByRole('heading',{name:contactFirst?'Your details':'Date & time'})).toHaveFocus();
 if(contactFirst){contact();await schedule();}else{await schedule();contact();}
 expect(screen.getByText(/guest@example.test/)).toBeVisible();
 expect(requests).toHaveLength(0);
 click('Back');
 expect(screen.getByLabelText(contactFirst?'Available time':'Email')).toHaveValue(contactFirst?slot:'guest@example.test');
 next();
 click('Send unconfirmed request');
 await screen.findByText('Request saved');
 expect(requests).toHaveLength(1);
 expect(JSON.parse(requests[0]!)).toEqual({answers:{},customer:{name:'Synthetic Guest',email:'guest@example.test'},
  requestedStart:slot,idempotencyKey:expect.any(String)});
 expect(holds).toHaveLength(0);
 expect(screen.queryByText('Make staging test payment')).toBeNull();
 click('Reserve selected time');
 await screen.findByText('Step 5 of 6');
 expect(payments).toHaveLength(0);
 expect(screen.queryByText('Booking confirmed')).toBeNull();
 const pay=button('Make staging test payment');
 fireEvent.click(pay);
 fireEvent.click(pay);
 await screen.findByText('Test booking confirmed');
 expect(screen.getByText('Step 6 of 6')).toBeVisible();
 expect(screen.getByText(reference)).toBeVisible();
 expect(holds).toEqual(['{}']);
 expect(payments).toEqual(['{}']);
 expect(document.body.textContent).not.toContain(token);
});

it('uses a pinned V5 appearance with the original guided order, validation, retry and server receipt',async()=>{
 const legacy=formDesignHash({...defaultFormDesign,contactFirst:true});
 const hash=installationFragment({...defaultAppearance,accent:'#0f766e',calendar:'strip',checkout:'split',paymentSurface:'tint'},legacy);
 const {requests,holds,payments,transport}=open({hash,lost:true});
 await screen.findByRole('heading',{name:'Your service'});
 const root=document.querySelector<HTMLElement>('.v5-appearance')!;
 expect(root.style.getPropertyValue('--v5-accent')).toBe('#0f766e');
 expect(root.querySelector('[data-v5="shell"]')).toBeTruthy();
 expect(root.querySelector('[data-v5="phase"]')).toHaveTextContent('Service selection');
 expect(root).toHaveAttribute('data-checkout','split');
 expect(root).toHaveAttribute('data-payment-surface','tint');
 expect(root.querySelector('[data-v5="payment"]')).toBeNull();
 expect(screen.getByText('Step 1 of 6')).toBeVisible();
 expect(transport).toHaveBeenCalledTimes(1);
 // Changing the URL after the session started cannot replace its layout or state.
 vi.stubGlobal('location',{protocol:'https:',hash:''});
 next();
 expect(screen.getByRole('heading',{name:'Your details'})).toHaveFocus();
 next();expect(screen.getByLabelText('Your name')).toBeInvalid();
 contact();
 expect(root.querySelector('[data-view="strip"]')).toBeTruthy();
 expect(button('Continue')).toBeDisabled();
 enter('Requested date',day);
 await waitFor(()=>expect(screen.getByLabelText('Available time')).toBeEnabled());
 const choices=screen.getByRole('group',{name:'Time choices'});
 fireEvent.click(choices.querySelector('button')!);
 expect(screen.getByLabelText('Available time')).toHaveValue(slot);
 next();
 expect(screen.getByText('Step 4 of 6')).toBeVisible();
 click('Send unconfirmed request');
 await screen.findByText('Retry the same request');
 expect(holds).toHaveLength(0);
 click('Retry the same request');
 await screen.findByText('Reserve selected time');
 expect(requests[0]).toBe(requests[1]);
 click('Reserve selected time');
 await screen.findByText('Make staging test payment');
 expect(root.querySelector('[data-v5="checkout"] > [data-v5="summary"]')).toHaveTextContent(reference);
 expect(root.querySelector('[data-v5="checkout"] > [data-v5="payment"]')).toContainElement(button('Make staging test payment'));
 click('Make staging test payment');
 await screen.findByText('Retry the same test payment');
 expect(screen.queryByText('Test booking confirmed')).toBeNull();
 click('Retry the same test payment');
 await screen.findByRole('heading',{name:'Test booking confirmed'});
 expect(root.querySelector('[data-v5="payment"]')).toBeNull();
 expect(screen.getByText('Step 6 of 6')).toBeVisible();
 expect(payments).toEqual(['{}','{}']);
 expect(holds).toEqual(['{}']);
 expect(transport.mock.calls.every(([url])=>!url.includes('bl5-'))).toBe(true);
});

it('keeps a combined request in one view with its published questions, time and contact controls',async()=>{
 const config={versionId:id,service:{id,name:'Published offer',durationMinutes:30,
   questions:[{id:'topic',prompt:'Topic',kind:'single_choice',required:true,choices:[{id:'first',label:'First option'}]}]},
   config:{key:'request',steps:[{key:'topic',questionKey:'topic',kind:'question',required:true}]}};
 const {requests,payments,holds}=open({hash:installationFragment(defaultAppearance),config});
 await screen.findByLabelText('Topic');
 expect(document.querySelector('.v5-appearance')).toBeTruthy();
 expect(screen.getByText('Request details')).toBeVisible();
 expect(screen.queryByRole('progressbar')).toBeNull();
 expect(screen.getByLabelText('Email')).toBeVisible();
 expect(screen.getByLabelText('Requested date')).toBeVisible();
 expect(button('Send unconfirmed request')).toBeDisabled();
 enter('Topic','first');enter('Your name','Synthetic Guest');enter('Email','guest@example.test');
 enter('Requested date',day);
 await waitFor(()=>expect(screen.getByLabelText('Available time')).toBeEnabled());
 enter('Available time',slot); click('Send unconfirmed request');
 await screen.findByRole('heading',{name:'Request saved'});
 expect(JSON.parse(requests[0]!).answers).toEqual({topic:{choiceIds:['first']}});
 expect(holds).toHaveLength(0);
 expect(payments).toHaveLength(0);
 expect(screen.queryByText('Test booking confirmed')).toBeNull();
});

it.each([encodeAppearance(defaultAppearance,id),installationFragment(defaultAppearance)+'~invalid','#bl5-invalid'])(
 'ignores private or invalid appearance fragments and keeps original controls',async hash=>{
  open({hash});
  await screen.findByLabelText('Requested date');
  expect(document.querySelector('.v5-appearance')).toBeNull();
  expect(document.querySelector('img')).toBeNull();
  expect(screen.queryByText('Test booking confirmed')).toBeNull();
 });

it('keeps invalid fields and a replaced slot out of review',async()=>{
 const {requests}=open({contactFirst:true});
 await screen.findByText('Choose your experience');
 next();next();
 expect(screen.getByLabelText('Your name')).toBeInvalid();
 enter('Your name','  ');
 enter('Email','user@example.test');
 next();expect(screen.getByRole('alert')).toHaveTextContent('Enter your name');
 enter('Your name','Synthetic Guest');
 enter('Email','bad@local');
 next();expect(screen.getByRole('alert')).toHaveTextContent('valid email');
 contact();await schedule();click('Back');
 enter('Requested date','2030-01-02');
 await waitFor(()=>expect(screen.getByLabelText('Available time')).toBeEnabled());
 expect(screen.getByLabelText('Available time')).toHaveValue('');
 expect(button('Continue')).toBeDisabled();
 expect(requests).toHaveLength(0);
});

it('returns to the schedule if the selected start passed during review',async()=>{
 const {requests}=open();
 await toReview();
 const clock=vi.spyOn(Date,'now').mockReturnValue(Date.parse(slot)+1000);
 click('Send unconfirmed request');
 expect(screen.getByLabelText('Requested date')).toBeVisible();
 expect(screen.getByRole('alert')).toHaveTextContent('future time');
 expect(requests).toHaveLength(0);
 await screen.findByText(/No available times/);
 clock.mockRestore();
});

it('freezes retries and only shows confirmation after a verifiable response',async()=>{
 const {requests,holds,payments}=open({lost:true});
 await toReview();
 click('Send unconfirmed request');
 await screen.findByText('Retry the same request');
 expect(screen.queryByRole('button',{name:'Back'})).toBeNull();
 click('Retry the same request');
 await screen.findByText('Reserve selected time');
 expect(requests).toHaveLength(2);
 expect(requests[0]).toBe(requests[1]);
 click('Reserve selected time');
 await screen.findByText('Make staging test payment');
 click('Make staging test payment');
 await screen.findByText('Retry the same test payment');
 expect(screen.queryByText('Step 6 of 6')).toBeNull();
 click('Retry the same test payment');
 await screen.findByText('Test booking confirmed');
 expect(payments).toEqual(['{}','{}']);
 expect(holds).toEqual(['{}']);
});

it('refuses a payment receipt for a different booking',async()=>{
 open({mismatch:true});
 await toReview();
 click('Send unconfirmed request');
 await screen.findByText('Reserve selected time');
 click('Reserve selected time');
 await screen.findByText('Make staging test payment');
 click('Make staging test payment');
 await screen.findByText('Retry the same test payment');
 expect(screen.queryByText('Step 6 of 6')).toBeNull();
 expect(screen.queryByText('Test booking confirmed')).toBeNull();
});

it('cannot initiate a new payment on an expired hold',async()=>{
 const {payments}=open();
 await toReview();
 click('Send unconfirmed request');
 await screen.findByText('Reserve selected time');
 click('Reserve selected time');
 await screen.findByText('Make staging test payment');
 vi.spyOn(Date,'now').mockReturnValue(Date.parse('2030-01-01T09:59:01Z'));
 click('Make staging test payment');
 expect(button('Make staging test payment')).toBeDisabled();
 expect(screen.getByRole('status')).toHaveTextContent('expiry has passed');
 expect(payments).toHaveLength(0);
 expect(screen.queryByText('Step 6 of 6')).toBeNull();
});

it.each([formDesignHash(defaultFormDesign),installationFragment(defaultAppearance)])('preserves required fields and the published name on combined paid forms',async hash=>{
 open({hash,config:{...checkout,renderSchemaVersion:5,submissionMode:'paid_customer_field_request',
  customerFields:[{id:'custom_access',kind:'text',label:'Entry instructions',required:true,maxLength:20}]}});
 expect(await screen.findByLabelText('Entry instructions')).toBeRequired();
 expect(screen.getByRole('heading',{name:publication.name})).toBeVisible();
 if(hash.startsWith('#bl5-')){
  expect(document.querySelector('.v5p-progress')).toHaveTextContent(publication.name);
  expect(screen.queryByText('Request details')).toBeNull();
 }
 expect(screen.getByLabelText('Requested date')).toBeVisible();
 expect(screen.queryByRole('button',{name:'Continue'})).toBeNull();
});

it.each([{hash:formDesignHash(defaultFormDesign)+'&payment=confirmed'},{config:paid}])(
 'keeps the original form when the fragment or publication is missing or invalid',async options=>{
  open(options);
  await screen.findByLabelText('Requested date');
  expect(screen.getByLabelText('Your name')).toBeEnabled();
  expect(screen.queryByText('Step 1 of 6')).toBeNull();
  expect(screen.queryByText('Test booking confirmed')).toBeNull();
 });
