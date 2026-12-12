// @vitest-environment-options {"url":"https://site.example.test/"}
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent } from '@testing-library/react';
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
  target.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  transport.mockReset();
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
  transport.mockResolvedValueOnce(ok(make('HELD'))).mockResolvedValueOnce(failure('INVALID_CUSTOMER','email'));
  await show();
  input('Full name',customer.name);
  input('Email address',customer.email);
  await click('Review booking');
  expect(body(1).command.customer).toEqual(customer);
  expect(el('[aria-label="Email address"]').getAttribute('aria-invalid')).toBe('true');
  expect(el<HTMLInputElement>('[aria-label="Full name"]').value).toBe(customer.name);
  expect(el('[role=alert]').textContent).toContain('Email address');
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
