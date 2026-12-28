// @vitest-environment-options {"url":"https://site.example.test/"}
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { AvailableOptions, BookingFields, BookingSummary, configurationFields } from './customer-runtime-form';
import { websiteFixture } from '../../../packages/flow-ui/test/adaptedJourneyFixture';
import { mountBooking } from './journey-embed';
import type { BookingState } from '@lumin/runtime-client';

const website = websiteFixture();
const api = 'https://api.example.test';
const uuid = (n:number)=>'b47c4839-4bb1-4501-9344-'+n.toString().padStart(12,'0');
const option = {resourceId:uuid(8),resourceName:'North lane',start:'2030-01-02T13:00:00.000Z',
  end:'2030-01-02T15:00:00.000Z',remaining:1};
const quote = {id:uuid(1),currency:'USD',deposit:0,lines:[{label:'Test rate',amount:15500}],total:15500,tax:0,due:15500,
  location:'North',expiresAt:'2030-01-01T10:30:00Z',option};
const hold = {id:uuid(2),expiresAt:'2030-01-01T10:10:00Z'};
const customer = {name:'Synthetic test',email:'guest@example.test'};
const make = (phase:BookingState['phase'],extra={})=>({
  website,phase,options:[],answers:{},customer:{},quote:phase==='CONFIGURE'?null:quote,
  hold:['CONFIGURE','QUOTED'].includes(phase)?null:hold,minimumAge:null,paymentId:null,reference:null,
  now:'2030-01-01T10:00:00Z',...extra,
});
const complete = make('CONFIRMED',{customer,paymentId:uuid(3),reference:'R-TEST'});
const ok = (data:unknown)=>Response.json({ok:true,data});
const failure = (code:string,field?:string)=>Response.json({ok:false,error:{code,field}},{status:409});
const target = document.createElement('div');
const el = <T extends Element = HTMLElement>(selector:string)=>target.shadowRoot!.querySelector<T>(selector)!;
const button = (text:string)=>Array.from(target.shadowRoot!.querySelectorAll('button')).find(b=>b.textContent===text)!;
const click = async(text:string)=>act(async()=>{fireEvent.click(button(text));});
const input = (name:string,value:string)=>fireEvent.change(el('[aria-label="'+name+'"]'),{target:{value}});
const transport = vi.fn();
const body = (i:number)=>JSON.parse(transport.mock.calls[i]![1].body);
let dispose: ()=>void;
const show = async()=>act(async()=>{dispose=mountBooking(target,website.siteId);});

beforeEach(()=>{
  document.body.append(target);
  vi.stubEnv('VITE_CUSTOMER_RUNTIME_STAGING','true');
  vi.stubEnv('VITE_WEBSITE_ADAPTATION_STAGING','true');
  vi.stubEnv('VITE_RUNTIME_ENV','staging');
  vi.stubEnv('VITE_RUNTIME_MODE','supabase');
  vi.stubEnv('VITE_FLOW_API_URL',api);
  vi.stubEnv('VITE_API_ORIGIN','');
  vi.stubGlobal('fetch',transport);
});
afterEach(()=>{
  act(()=>dispose?.());
  document.querySelector('script[src="https://js.stripe.com/clover/stripe.js"]')?.remove();
  target.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  transport.mockReset();
});

it('renders the installed service photo and saved site style without sending display choices to booking',async()=>{
  transport.mockResolvedValueOnce(ok(make('CONFIGURE')));
  const cover={src:'data:image/webp;base64,QUJD',alt:'Service cover'};
  await act(async()=>{dispose=mountBooking(target,website.siteId,{calendar:'month',photos:[cover]});});
  expect(el<HTMLImageElement>('.journey-photos img').getAttribute('src')).toBe(cover.src);
  expect(el('.journey-photos img').getAttribute('alt')).toBe(cover.alt);
  expect(el('.adapted-journey').style.getPropertyValue('--site-primary')).toBe(website.profile.primary);
  expect(el('.adapted-journey').dataset.version).toBe(website.versionId);
  expect(body(0).siteId).toBe(website.siteId);
  expect(JSON.stringify(body(0))).not.toContain(cover.src);
  expect(transport).toHaveBeenCalledTimes(1);
});

it('shows pickup, return and resource instructions without changing the offered slot',()=>{
  const steps=([
    ['pickup_time','Collect at the counter'],['return_time','Drop off by closing'],
    ['resource','Pick your vehicle'],
  ] as const).map(([kind,label])=>({...website.contract.steps[0]!,kind,id:kind,label}));
  const state:BookingState={...make('CONFIGURE'),options:[option],website:{...website,
    contract:{...website.contract,steps}}};
  const choose=vi.fn();
  const view=render(<AvailableOptions state={state} select={choose}/>);
  for(const step of steps)expect(view.getByText(step.label)).toBeTruthy();
  fireEvent.click(view.getByRole('button',{name:/North lane/}));
  expect(choose).toHaveBeenCalledWith(option);
});

it('keeps hourly periods numeric and explains the custom return label to assistive technology',()=>{
  const step={...website.contract.steps[0]!,kind:'return_date' as const,inputType:'date' as const,
    id:'return_date',label:'Plan your return'};
  const state={...make('CONFIGURE'),website:{...website,contract:{...website.contract,
    periodMinutes:60,minPeriods:1,maxPeriods:8,steps:[step]}}};
  const view=render(<BookingFields state={state} fields={configurationFields(state.website.contract,{})}
    values={{}} update={()=>{}}/>);
  const input=view.getByRole('spinbutton',{name:'Rental periods'});
  const hint=view.getByText('Plan your return · 1–8 periods of 60 minutes each');
  expect(input.getAttribute('aria-describedby')).toBe(hint.id);
});

it('replaces the original hourly period count with the current assignment after an extension',()=>{
  const step={...website.contract.steps[0]!,kind:'return_date' as const,inputType:'date' as const,id:'return_date'};
  const state:BookingState={...complete,website:{...website,contract:{...website.contract,
    periodMinutes:60,steps:[step]}},answers:{periods:2}};
  const view=render(<BookingSummary state={state}/>);
  expect(view.getByText('Rental periods')).toBeTruthy();
  const currentAssignment={resourceName:option.resourceName,resourceId:option.resourceId,
    start:option.start,end:'2030-01-02T16:00:00.000Z'};
  view.rerender(<BookingSummary state={{...state,currentAssignment}}/>);
  expect(view.queryByText('Rental periods')).toBeNull();
  expect(view.container.querySelector('p')?.textContent).toContain('12:00');
  expect(view.getByTestId('quote-due').textContent).toContain('155.00');
  view.unmount();
});

it.each([
  ['JPY',12345,'JPY 12,345'],['KWD',12345,'KWD 12.345'],['CLF',12345,'CLF 1.2345'],
  ['USD',Number.MAX_SAFE_INTEGER,'USD 90,071,992,547,409.91'],
] as const)('renders %s quote minor units exactly',async(currency,amount,expected)=>{
  const config={...website,contract:{...website.contract,currency}};
  transport.mockResolvedValueOnce(ok(make('QUOTED',{website:config,quote:{...quote,currency,
    lines:[{label:'Published price',amount}],total:amount,due:amount}})));
  await show();
  for(const label of ['quote-total','quote-due'])
    expect(el('[data-testid="'+label+'"]').textContent?.replace(/\s+/g,' ')).toBe(expected);
});

it.each([['VITE_RUNTIME_ENV','production'],['VITE_CUSTOMER_RUNTIME_STAGING','false'],
  ['VITE_WEBSITE_ADAPTATION_STAGING','false'],['VITE_RUNTIME_MODE','demo']])(
  'refuses a transaction when %s is %s',async(key,value)=>{
    vi.stubEnv(key!,value!);
    await show();
    expect(transport).not.toHaveBeenCalled();
    expect(el('[role=alert]')).toBeTruthy();
  });

it('does not submit without a recoverable identity',async()=>{
  vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('blocked');});
  await show();
  expect(transport).not.toHaveBeenCalled();
  expect(el('[role=alert]').textContent).toMatch(/tab storage/i);
});

it('discards hidden answers and invalidates a stale time after configuration changes',async()=>{
  transport.mockResolvedValueOnce(ok(make('CONFIGURE'))).mockResolvedValueOnce(ok(make('CONFIGURE',{options:[option]})));
  await show();
  input('Date','2030-01-02');
  input('Service location','mobile');
  const addressHint=el('[aria-label="Service address"]').getAttribute('aria-describedby');
  expect(el('#'+addressHint).textContent).toMatch(/service area/i);
  input('Service address','1 Main St, North');
  input('Service location','shop');
  expect(el('[data-field=mobile_address]')).toBeNull();
  await click('Check availability');
  expect(body(1).command.action).toBe('availability');
  expect(body(1).command.answers.mobile_address).toBeUndefined();
  expect(el('[data-testid=booking-option]').textContent).toContain(option.resourceName);
  input('Date','2030-01-03');
  expect(el('[data-testid=booking-option]')).toBeNull();
  expect(sessionStorage.length).toBe(1);
});

it('does not accept unverified confirmation or leak a caller-authored total',async()=>{
  transport.mockResolvedValueOnce(ok(make('REVIEW',{customer})))
    .mockResolvedValueOnce(ok({...complete,paymentId:null})).mockResolvedValueOnce(ok(complete));
  await show();
  const pay = button('Pay with test provider');
  await act(async()=>{fireEvent.click(pay);fireEvent.click(pay);});
  expect(transport).toHaveBeenCalledTimes(2);
  expect(body(1).command).toEqual({action:'pay',quoteId:quote.id,idempotencyKey:expect.any(String)});
  expect(el('[role=alert]').textContent).toMatch(/do not pay again/i);
  expect(el('[data-testid=booking-reference]')).toBeNull();
  expect(button('Pay with test provider')).toBeUndefined();
  await click('Check status');
  expect(body(2).command).toEqual({action:'status'});
  expect(el('[data-testid=booking-reference]').textContent).toBe('R-TEST');
  expect(el('[data-testid=payment-id]').textContent).toBe(uuid(3));
  expect(JSON.stringify(sessionStorage)).not.toContain(customer.email);
});

const stripeReview={customer,processor:'stripe_connect',stripeAccountId:'acct_Test123456',
  stripePublicKey:['pk','test','A'.repeat(20)].join('_')};
const stripeIntent={quoteId:quote.id,intentId:'pi_Test123456',clientToken:'pi_Test123456_secret_Once',
  state:'requires_payment',livemode:false};
const stripeButton='Pay with Stripe test card';
function hostedCard(){
  const script=document.querySelector<HTMLScriptElement>('script[src="https://js.stripe.com/clover/stripe.js"]')!;
  expect(script.referrerPolicy).toBe('no-referrer');
  const handlers:Record<string,(event:unknown)=>void>={};
  const card={on:(name:string,cb:(e:unknown)=>void)=>{handlers[name]=cb;},
    mount:vi.fn(()=>handlers.ready!({})),destroy:vi.fn()};
  const confirmCardPayment=vi.fn();
  const create=vi.fn(()=>card);
  const stripe=vi.fn(()=>({elements:()=>({create}),confirmCardPayment}));
  vi.stubGlobal('Stripe',stripe);
  return {card,confirmCardPayment,stripe,create,ready:async()=>{
    await act(async()=>{fireEvent.load(script);});
    expect(button(stripeButton).disabled).toBe(true);
    act(()=>handlers.change!({complete:true}));
  }};
}

it('uses hosted card input only, suppresses double submit, and recovers a lost Stripe reply via server status',async()=>{
  transport.mockResolvedValueOnce(ok(make('REVIEW',stripeReview))).mockResolvedValueOnce(ok(stripeIntent))
    .mockResolvedValueOnce(ok(complete));
  await show();
  const host=hostedCard();
  await host.ready();
  expect(host.stripe).toHaveBeenCalledWith(stripeReview.stripePublicKey,{stripeAccount:stripeReview.stripeAccountId});
  expect(host.create).toHaveBeenCalledWith('card',expect.any(Object));
  expect(host.card.mount).toHaveBeenCalledWith(el('.stripe-hosted-card'));
  expect(el('input')).toBeNull();
  expect(button('Pay with test provider')).toBeUndefined();
  host.confirmCardPayment.mockRejectedValue(new Error('lost reply'));
  const pay=button(stripeButton);
  await act(async()=>{fireEvent.click(pay);fireEvent.click(pay);});
  expect(body(1)).toEqual({siteId:website.siteId,sessionKey:body(0).sessionKey,quoteId:quote.id});
  expect(host.confirmCardPayment).toHaveBeenCalledExactlyOnceWith(stripeIntent.clientToken,{payment_method:{card:host.card}});
  expect(body(2).command).toEqual({action:'status'});
  expect(transport).toHaveBeenCalledTimes(3);
  expect(el('[data-testid=booking-reference]').textContent).toBe(complete.reference);
  expect(host.card.destroy).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(sessionStorage)).not.toContain(stripeIntent.clientToken);
});

it.each(['complete','timeout','stale'])('resumes the existing Stripe challenge without a new card and rechecks status · %s',async scenario=>{
  vi.useFakeTimers();
  transport.mockResolvedValueOnce(ok(make('REVIEW',{...stripeReview,stripeStarted:true,stripeAuthentication:true})))
    .mockResolvedValueOnce(ok({...stripeIntent,state:scenario==='stale'?'requires_payment':'requires_action'}))
    .mockResolvedValueOnce(ok(scenario==='complete'?complete:make('UNKNOWN',{customer})));
  await show();
  const host=hostedCard();
  expect(button('Resume authentication').disabled).toBe(true);
  await act(async()=>{fireEvent.load(document.querySelector('script[src="https://js.stripe.com/clover/stripe.js"]')!);});
  expect(host.create).not.toHaveBeenCalled();
  expect(host.confirmCardPayment).not.toHaveBeenCalled();
  expect(button('Change selection')).toBeUndefined();
  expect(button(stripeButton)).toBeUndefined();
  expect(el('.stripe-hosted-card')).toBeNull();
  if(scenario==='timeout')host.confirmCardPayment.mockReturnValue(new Promise(()=>{}));
  const resume=button('Resume authentication');
  await act(async()=>{fireEvent.click(resume);fireEvent.click(resume);});
  if(scenario==='timeout'){
    expect(transport).toHaveBeenCalledTimes(2);
    await act(async()=>{await vi.advanceTimersByTimeAsync(120001);});
  }
  if(scenario==='stale')expect(host.confirmCardPayment).not.toHaveBeenCalled();
  else expect(host.confirmCardPayment).toHaveBeenCalledExactlyOnceWith(stripeIntent.clientToken);
  expect(body(1)).toEqual({siteId:website.siteId,sessionKey:body(0).sessionKey,quoteId:quote.id});
  expect(body(2).command).toEqual({action:'status'});
  expect(transport).toHaveBeenCalledTimes(3);
  if(scenario==='complete')expect(el('[data-testid=booking-reference]').textContent).toBe(complete.reference);
  else expect(el('[data-phase=UNKNOWN]')).toBeTruthy();
  expect(button('Resume authentication')).toBeUndefined();
  expect(button(stripeButton)).toBeUndefined();
});

it('never confirms from a successful Stripe.js result or abandons an outstanding payment',async()=>{
  transport.mockResolvedValueOnce(ok(make('REVIEW',{...stripeReview,stripeStarted:true})))
    .mockResolvedValueOnce(ok(stripeIntent)).mockResolvedValueOnce(ok(make('UNKNOWN',{customer})));
  await show();
  expect(button('Change selection')).toBeUndefined();
  const host=hostedCard();
  await host.ready();
  host.confirmCardPayment.mockResolvedValue({paymentIntent:{status:'succeeded'}});
  await click(stripeButton);
  expect(host.confirmCardPayment).toHaveBeenCalledTimes(1);
  expect(el('[data-phase=UNKNOWN]')).toBeTruthy();
  expect(button('Check status')).toBeTruthy();
  expect(button(stripeButton)).toBeUndefined();
  expect(el('[data-testid=booking-reference]')).toBeNull();
});

it('blocks an invalid intent, checks status without charging, and refuses a simulator downgrade',async()=>{
  transport.mockResolvedValueOnce(ok(make('REVIEW',stripeReview))).mockResolvedValueOnce(ok({...stripeIntent,livemode:true}))
    .mockResolvedValueOnce(ok(make('REVIEW',{customer})));
  await show();
  const host=hostedCard();
  await host.ready();
  await click(stripeButton);
  expect(host.confirmCardPayment).not.toHaveBeenCalled();
  expect(body(2).command).toEqual({action:'status'});
  expect(button('Pay with test provider')).toBeUndefined();
  expect(button('Check status')).toBeTruthy();
});

it('keeps a recoverable state when the Stripe SDK is unavailable and rechecks before opening it again',async()=>{
  transport.mockResolvedValueOnce(ok(make('REVIEW',stripeReview))).mockResolvedValueOnce(ok(make('REVIEW',stripeReview)));
  await show();
  await act(async()=>{fireEvent.error(document.querySelector('script[src="https://js.stripe.com/clover/stripe.js"]')!);});
  expect(el('[role=alert]').textContent).toContain('Stripe could not load');
  await click('Check status');
  expect(body(1).command).toEqual({action:'status'});
  const host=hostedCard();
  await host.ready();
  expect(button(stripeButton).disabled).toBe(false);
});

const paypal={customer,processor:'paypal_sandbox'};
it.each([
  make('REVIEW',paypal),make('REVIEW',stripeReview),make('CONFIGURE',{website:{...website,versionId:uuid(30)}}),
])('refuses another provider or another version on the simulation-only test website %#',async state=>{
  transport.mockResolvedValueOnce(ok(state));
  await act(async()=>{dispose=mountBooking(target,website.siteId,undefined,website.versionId);});
  expect(target.shadowRoot!.textContent).toContain('Booking status unavailable');
  expect(el('[data-phase]')).toBeNull();
  expect(transport).toHaveBeenCalledTimes(1);
  expect(body(0).command.action).toBe('status');
});
const approvalUrl='https://www.sandbox.paypal.com/checkoutnow?token=ABCDEFGHIJKLMNOPQ';

it('opens a verified PayPal approval separately and captures only on a second explicit click',async()=>{
  transport.mockResolvedValueOnce(ok(make('REVIEW',paypal)))
    .mockResolvedValueOnce(ok(make('ACTION_REQUIRED',{...paypal,approvalUrl})))
    .mockResolvedValueOnce(ok(make('REVIEW',{...paypal,captureReady:true})))
    .mockRejectedValueOnce(new Error('capture response lost'))
    .mockResolvedValueOnce(ok(complete));
  await show();
  expect(button('Pay with test provider')).toBeUndefined();
  const start=button('Pay with PayPal sandbox');
  await act(async()=>{fireEvent.click(start);fireEvent.click(start);});
  expect(transport).toHaveBeenCalledTimes(2);
  expect(body(1).command).toEqual({action:'pay',quoteId:quote.id,idempotencyKey:expect.any(String),testInstrument:'paypal_sandbox'});
  const link=el<HTMLAnchorElement>('a');
  expect([link.href,link.target,link.rel]).toEqual([approvalUrl,'_blank','noopener noreferrer']);
  expect(JSON.stringify(sessionStorage)).not.toContain(approvalUrl);
  expect(button('Change selection')).toBeTruthy();
  await click('Check status');
  expect(el('a')).toBeNull();
  expect(transport).toHaveBeenCalledTimes(3);
  expect(body(2).command).toEqual({action:'status'});
  expect(button('Change selection')).toBeTruthy();
  expect(button('Pay with PayPal sandbox')).toBeUndefined();
  await click('Confirm PayPal payment');
  expect(body(3).command).toEqual({action:'pay',quoteId:quote.id,idempotencyKey:expect.any(String),testInstrument:'paypal_capture'});
  expect(body(3).command.idempotencyKey).not.toEqual(body(1).command.idempotencyKey);
  expect(button('Confirm PayPal payment')).toBeUndefined();
  expect(el('[role=alert]').textContent).toMatch(/do not pay again/i);
  await show();
  expect(body(4).command).toEqual({action:'status'});
  expect(body(4).sessionKey).toBe(body(1).sessionKey);
  expect(el('[data-testid=booking-reference]').textContent).toBe('R-TEST');
});

const beforeCapture = [make('ACTION_REQUIRED',{...paypal,approvalUrl}),make('REVIEW',{...paypal,captureReady:true})];
it.each(beforeCapture)('releases the selection through the server before PayPal capture from $phase',async next=>{
  transport.mockResolvedValueOnce(ok(make('REVIEW',paypal))).mockResolvedValueOnce(ok(next))
    .mockResolvedValueOnce(ok(make('CONFIGURE')));
  await show();
  await click('Pay with PayPal sandbox');
  await click('Change selection');
  expect(body(2).command).toEqual({action:'restart',quoteId:quote.id,idempotencyKey:expect.any(String)});
  expect(el('[data-phase=CONFIGURE]')).toBeTruthy();
  expect(el('a')).toBeNull();
  expect(transport).toHaveBeenCalledTimes(3);
});

it.each(beforeCapture)('refuses a stale release from $phase after another widget starts capture',async next=>{
  transport.mockResolvedValueOnce(ok(next));
  await show();
  sessionStorage.setItem('booking-lumin:transaction:v1:'+api+':'+website.siteId+':pay:'+quote.id+':capture',uuid(8)+':paypal_capture');
  await click('Change selection');
  expect(transport).toHaveBeenCalledTimes(1);
  expect(el('[role=alert]').textContent).toMatch(/do not pay again/i);
  expect(button('Check status')).toBeTruthy();
  expect(button('Change selection')).toBeUndefined();
});

it.each([false,true])('reuses only a matching PayPal operation after a fresh read, capture=%s',async capture=>{
  const review=make('REVIEW',{...paypal,...(capture?{captureReady:true}:{})});
  const pay=capture?'Confirm PayPal payment':'Pay with PayPal sandbox';
  transport.mockResolvedValueOnce(ok(review)).mockRejectedValueOnce(new Error('outage'))
    .mockResolvedValueOnce(ok(review)).mockResolvedValueOnce(ok(make('PROCESSING',paypal)));
  await show();
  await click(pay);
  await show();
  expect(button('Change selection')).toBeUndefined();
  expect(body(2).command.action).toBe('status');
  await click(pay);
  expect(body(3)).toEqual(body(1));
  expect(button(pay)).toBeUndefined();
  expect(button('Check status')).toBeTruthy();
});

it.each([
  {approvalUrl:approvalUrl+'&other=1'}, {approvalUrl:approvalUrl+'#fragment'},
  {approvalUrl:approvalUrl+'\n'}, {approvalUrl:approvalUrl.replace('www.sandbox.','')},
  {approvalUrl:'https://other.example.test'}, {approvalUrl,processor:undefined},
  {approvalUrl,phase:'REVIEW'}, {captureReady:true}, {captureReady:true,phase:'REVIEW',processor:undefined},
])('rejects invalid PayPal states before offering a link or payment %#',async extra=>{
  transport.mockResolvedValueOnce(ok(make('ACTION_REQUIRED',{...paypal,...extra})));
  await show();
  expect(el('a')).toBeNull();
  expect(button('Pay with test provider')).toBeUndefined();
  expect(button('Confirm PayPal payment')).toBeUndefined();
  expect(button('Check status')).toBeTruthy();
});

it('refuses a payment response that drops the PayPal selection to a test card',async()=>{
  transport.mockResolvedValueOnce(ok(make('REVIEW',paypal))).mockResolvedValueOnce(ok(make('REVIEW',{customer})));
  await show();
  await click('Pay with PayPal sandbox');
  expect(button('Pay with test provider')).toBeUndefined();
  expect(el('[role=alert]').textContent).toMatch(/do not pay again/i);
});

it.each([make('REVIEW',{customer}),make('REVIEW',paypal),make('ACTION_REQUIRED',{...paypal,approvalUrl})])('never falls back to another payment after a capture attempt %#',async next=>{
  transport.mockResolvedValueOnce(ok(make('REVIEW',{...paypal,captureReady:true})))
    .mockRejectedValueOnce(new Error('capture response lost')).mockResolvedValueOnce(ok(next));
  await show();
  await click('Confirm PayPal payment');
  await show();
  expect(el('a')).toBeNull();
  expect(el('[role=alert]').textContent).toMatch(/do not pay again/i);
  expect(target.shadowRoot!.querySelectorAll('button')).toHaveLength(1);
  expect(button('Check status')).toBeTruthy();
  expect(transport).toHaveBeenCalledTimes(3);
});

it('expires the PayPal approval link against the earlier authoritative deadline',async()=>{
  vi.useFakeTimers();
  transport.mockResolvedValueOnce(ok(make('ACTION_REQUIRED',{...paypal,approvalUrl,hold:{...hold,expiresAt:'2030-01-01T10:00:05Z'}})));
  await show();
  expect(el('a')).toBeTruthy();
  await act(async()=>{await vi.advanceTimersByTimeAsync(5100);});
  expect(el('a')).toBeNull();
  expect(button('Check status')).toBeTruthy();
});

it('restores the same session and reuses a payment key after a request never reached the server',async()=>{
  transport.mockResolvedValueOnce(ok(make('REVIEW',{customer}))).mockRejectedValueOnce(new Error('lost'))
    .mockResolvedValueOnce(ok(make('REVIEW',{customer}))).mockResolvedValueOnce(ok(complete));
  await show();
  await click('Pay with test provider');
  expect(el('[role=alert]')).toBeTruthy();
  await show();
  expect(body(2).command).toEqual({action:'status'});
  await click('Pay with test provider');
  expect(body(3)).toEqual(body(1));
  expect(el('h2').textContent).toBe('Booking confirmed');
});

it.each(['check','reload'] as const)('preserves a declined instrument and its exact request on %s after a lost payment',async recovery=>{
  transport.mockResolvedValueOnce(ok(make('REVIEW',{customer}))).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(ok(make('REVIEW',{customer}))).mockResolvedValueOnce(ok(make('FAILED',{customer})));
  await show();
  fireEvent.click(el('[aria-label="Declined test card"]'));
  await click('Pay with test provider');
  expect(body(1).command.testInstrument).toBe('declined_test_card');
  expect(button('Pay with test provider')).toBeUndefined();
  if(recovery==='check')await click('Check status');
  else await show();
  expect(body(2).command).toEqual({action:'status'});
  expect(transport).toHaveBeenCalledTimes(3);
  expect(el('input[type=radio]')).toBeNull();
  expect(el('[role=status]').textContent).toContain('Declined test card');
  await click('Pay with test provider');
  expect(body(3)).toEqual(body(1));
  expect(button('Start again')).toBeTruthy();
  expect(el('[data-testid=booking-reference]')).toBeNull();
});

it('rechecks an attempt changed in another widget instead of paying from a stale review',async()=>{
  transport.mockResolvedValueOnce(ok(make('REVIEW',{customer}))).mockResolvedValueOnce(ok(complete));
  await show();
  sessionStorage.setItem('booking-lumin:transaction:v1:'+api+':'+website.siteId+':pay:'+quote.id,uuid(7)+':decline');
  await click('Pay with test provider');
  expect(transport).toHaveBeenCalledTimes(1);
  expect(el('[data-issue="BOOKING_CONFLICT"]')).toBeTruthy();
  expect(button('Pay with test provider')).toBeUndefined();
  await click('Check status');
  expect(body(1).command).toEqual({action:'status'});
  expect(el('[data-testid=booking-reference]').textContent).toBe('R-TEST');
});

it.each([uuid(7),uuid(7)+':decline:standard','bad'])('does not guess an instrument from unverified retry data %s',async stored=>{
  sessionStorage.setItem('booking-lumin:transaction:v1:'+api+':'+website.siteId+':pay:'+quote.id,stored);
  transport.mockResolvedValueOnce(ok(make('REVIEW',{customer}))).mockResolvedValueOnce(ok(make('CONFIGURE')));
  await show();
  expect(button('Pay with test provider')).toBeUndefined();
  expect(el('[role=alert]').textContent).toMatch(/could not verify the original test card/);
  await click('Change selection');
  expect(body(1).command.action).toBe('restart');
  expect(el('[data-phase=CONFIGURE]')).toBeTruthy();
});

it.each(['UNKNOWN','PROCESSING','ACTION_REQUIRED'] as const)('offers only status recovery while %s',async phase=>{
  transport.mockResolvedValueOnce(ok(make(phase,{customer}))).mockResolvedValueOnce(ok(complete));
  await show();
  expect(target.shadowRoot!.querySelectorAll('button')).toHaveLength(1);
  await click('Check status');
  expect(body(1).command).toEqual({action:'status'});
  expect(el('[data-testid=booking-reference]').textContent).toBe('R-TEST');
});

it.each(['SESSION_EXPIRED','JOURNEY_UPDATED','PRICE_CHANGED'])('guides safe recovery for %s without opening another payment',async code=>{
  transport.mockResolvedValueOnce(ok(make('REVIEW',{customer}))).mockResolvedValueOnce(failure(code));
  await show();
  await click('Pay with test provider');
  expect(el('[role=alert]').textContent).toMatch(/contact the business/);
  if(code==='PRICE_CHANGED')expect(el('[role=alert]').textContent).toMatch(/latest booking link/);
  expect(button('Pay with test provider')).toBeUndefined();
  expect(button('Change selection')).toBeUndefined();
  expect(button('Check status')).toBeTruthy();
  expect(transport).toHaveBeenCalledTimes(2);
});

it('keeps customer fields after a recoverable validation error',async()=>{
  // A background embed may not get another animation frame before the guest returns.
  vi.stubGlobal('requestAnimationFrame',vi.fn());
  transport.mockResolvedValueOnce(ok(make('HELD'))).mockResolvedValueOnce(failure('INVALID_CUSTOMER','email'));
  await show();
  input('Full name',customer.name);
  input('Email address',customer.email);
  await click('Review booking');
  expect(body(1).command.customer).toEqual(customer);
  expect(el('[aria-label="Email address"]').getAttribute('aria-invalid')).toBe('true');
  expect(el<HTMLInputElement>('[aria-label="Full name"]').value).toBe(customer.name);
  expect(el('[role=alert]').textContent).toContain('Email address');
  expect(target.shadowRoot!.activeElement).toBe(el('[aria-label="Email address"]'));
  const corrected={...customer,email:'corrected@example.test'};
  transport.mockResolvedValueOnce(failure('INVALID_CUSTOMER','email')).mockResolvedValueOnce(ok(make('REVIEW',{customer:corrected})));
  button('Review booking').focus();
  await click('Review booking');
  expect(target.shadowRoot!.activeElement).toBe(el('[aria-label="Email address"]'));
  input('Email address',corrected.email);
  await click('Review booking');
  expect(body(3).command.customer).toEqual(corrected);
  expect(el('[data-phase="REVIEW"]')).toBeTruthy();
  expect(target.shadowRoot!.activeElement).toBe(el('h2'));
});

it('rejects long pasted contact details in place and submits the corrected value intact',async()=>{
  transport.mockResolvedValueOnce(ok(make('HELD'))).mockResolvedValueOnce(ok(make('REVIEW',{customer})));
  await show();
  input('Full name',customer.name);
  input('Email address',customer.email);
  const longPhone='1'.repeat(33);
  input('Phone number',longPhone);
  await click('Review booking');
  expect(transport).toHaveBeenCalledTimes(1);
  expect(el('[role=alert]').textContent).toMatch(/32 characters/);
  const phone=el<HTMLInputElement>('[aria-label="Phone number"]');
  expect(phone.hasAttribute('maxlength')).toBe(false);
  expect(phone.value).toBe(longPhone);
  expect(phone.getAttribute('aria-describedby')).toBe('runtime-problem');
  input('Phone number','+1 (202) 555-0199');
  await click('Review booking');
  expect(body(1).command.customer.phone).toBe('+1 (202) 555-0199');
});

it('keeps an unsent draft in memory only when status verifies the same hold',async()=>{
  transport.mockResolvedValueOnce(ok(make('HELD'))).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(ok(make('HELD'))).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(ok(make('HELD',{quote:{...quote,id:uuid(4)},hold:{...hold,id:uuid(5)}})));
  await show();
  input('Full name',customer.name);
  input('Email address',customer.email);
  await click('Review booking');
  await click('Check status');
  expect(body(2).command).toEqual({action:'status'});
  expect(el<HTMLInputElement>('[aria-label="Email address"]').value).toBe(customer.email);
  expect(JSON.stringify(sessionStorage)).not.toContain(customer.email);
  await click('Review booking');
  expect(body(3).command.customer).toEqual(customer);
  await click('Check status');
  expect(el<HTMLInputElement>('[aria-label="Email address"]').value).toBe('');
});

it('rechecks a restored browser history entry before showing any payment action',async()=>{
  let resolve!:(r:Response)=>void;
  transport.mockResolvedValueOnce(ok(make('REVIEW',{customer})))
    .mockReturnValueOnce(new Promise<Response>(r=>{resolve=r;}));
  await show();
  await act(async()=>{window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));});
  expect(button('Pay with test provider')).toBeUndefined();
  expect(body(1).command).toEqual({action:'status'});
  await act(async()=>{resolve(ok(complete));});
  expect(el('h2').textContent).toBe('Booking confirmed');
  expect(transport).toHaveBeenCalledTimes(2);
});

it.each(['NOT_AVAILABLE','CAPACITY_CHANGED','RESOURCE_CHANGED'])(
  'offers a new selection instead of resubmitting an unavailable hold for %s',async code=>{
    transport.mockResolvedValueOnce(ok(make('QUOTED'))).mockResolvedValueOnce(failure(code))
      .mockResolvedValueOnce(ok(make('CONFIGURE')));
    await show();
    await click('Hold selection');
    expect(button('Hold selection')).toBeUndefined();
    expect(el('[role=alert]')).toBeTruthy();
    await click('Change selection');
    expect(body(2).command).toMatchObject({action:'restart',quoteId:quote.id});
    expect(el('h2').textContent).toBe('Choose your options');
  });

it('displays progress and prevents another status request during startup recovery',async()=>{
  let resolve!:(r:Response)=>void;
  transport.mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(new Promise<Response>(r=>{resolve=r;}));
  await show();
  await click('Check status');
  expect(el('[role=status]').textContent).toMatch(/checking/i);
  expect(button('Check status')).toBeUndefined();
  await act(async()=>{resolve(ok(make('CONFIGURE')));});
  expect(el('h2').textContent).toBe('Choose your options');
});

it('counts response latency against the displayed hold time without declaring server expiry',async()=>{
  vi.useFakeTimers();
  const short={...hold,expiresAt:'2030-01-01T10:00:03Z'};
  let resolve!:(r:Response)=>void;
  transport.mockReturnValueOnce(new Promise<Response>(r=>{resolve=r;}));
  await show();
  await act(async()=>{await vi.advanceTimersByTimeAsync(4100);resolve(ok(make('REVIEW',{hold:short,customer})));});
  expect(button('Pay with test provider')).toBeUndefined();
  expect(button('Check status')).toBeTruthy();
  expect(el('h2').textContent).toBe('Review booking');
});

it('waits for authoritative expiry rather than inferring it from the browser clock',async()=>{
  vi.useFakeTimers();
  transport.mockResolvedValueOnce(ok(make('REVIEW',{customer}))).mockResolvedValueOnce(ok(make('EXPIRED')));
  await show();
  await act(async()=>{await vi.advanceTimersByTimeAsync(600001);});
  expect(button('Pay with test provider')).toBeUndefined();
  expect(el('h2').textContent).toBe('Review booking');
  await click('Check status');
  expect(el('h2').textContent).toBe('Selection expired');
  expect(button('Start again')).toBeTruthy();
});

it('uses an earlier quote deadline even when a fresh hold would otherwise last longer',async()=>{
  vi.useFakeTimers();
  const expiresAt='2030-01-01T10:01:00Z';
  transport.mockResolvedValueOnce(ok(make('REVIEW',{customer,quote:{...quote,expiresAt}})));
  await show();
  expect(el('[data-testid=hold-expiry]').getAttribute('datetime')).toBe(expiresAt);
  expect(button('Pay with test provider')).toBeTruthy();
  await act(async()=>{await vi.advanceTimersByTimeAsync(60001);});
  expect(button('Pay with test provider')).toBeUndefined();
  expect(button('Check status')).toBeTruthy();
  expect(transport).toHaveBeenCalledTimes(1);
});

it('bounds stalled reads and ignores late responses after replacement',async()=>{
  vi.useFakeTimers();
  let resolve!:(r:Response)=>void;
  transport.mockReturnValueOnce(new Promise<Response>(r=>{resolve=r;})).mockResolvedValueOnce(ok(make('CONFIGURE')));
  await show();
  await act(async()=>{await vi.advanceTimersByTimeAsync(16001);});
  expect(el('[role=alert]')).toBeTruthy();
  await show();
  await act(async()=>{resolve(ok(complete));});
  expect(el('h2').textContent).toBe('Choose your options');
});
