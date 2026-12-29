// @vitest-environment-options {"url":"https://site.example.test/"}
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { BookingState as BookingStateSchema } from '@lumin/workflow';
import type { BookingState } from '@lumin/runtime-client';
import { websiteFixture } from '../../../packages/flow-ui/test/adaptedJourneyFixture';
import { PhaseTrack, bookingStage, bookingStages } from './customer-runtime';
import { mountBooking } from './journey-embed';

// Every phase the booking API can return, read from the schema so a new phase
// cannot ship without a reviewed step.
const phases = BookingStateSchema.shape.phase.options;
type Stage = typeof bookingStages[number];
// The furthest step each authoritative phase has reached. A time is only
// secured by the hold, so QUOTED and EXPIRED are still on Time; every payment
// outcome short of confirmation is still on Payment.
const reached: Record<BookingState['phase'], Stage> = {
  CONFIGURE:'Options', QUOTED:'Time', EXPIRED:'Time', HELD:'Details', REVIEW:'Payment',
  PROCESSING:'Payment', UNKNOWN:'Payment', ACTION_REQUIRED:'Payment', FAILED:'Payment',
  CONFIRMED:'Confirmed', COMPLETED:'Confirmed', CANCELLED:'Confirmed',
};

describe('phase-to-step mapping', () => {
  it('covers exactly the phases of the booking contract', () => {
    expect(Object.keys(reached).sort()).toEqual([...phases].sort());
  });

  it.each(phases)('%s shows the step it has reached and never a later one', phase => {
    expect(reached[phase]).toBeDefined();
    expect(bookingStages[bookingStage(phase)]).toBe(reached[phase]);
    // Listing the server's available times is the only thing that can move
    // a phase within its range, and only CONFIGURE to Time.
    expect(bookingStages[bookingStage(phase,true)]).toBe(phase==='CONFIGURE' ? 'Time' : reached[phase]);
  });

  it.each(phases)('%s renders one current step, with only earlier steps marked completed', phase => {
    const view = render(<PhaseTrack phase={phase}/>);
    const list = view.getByRole('list',{name:'Booking progress'});
    const items = Array.from(list.querySelectorAll('li'));
    const current = bookingStage(phase);
    expect(items).toHaveLength(bookingStages.length);
    items.forEach((item,index)=>{
      expect(item.getAttribute('aria-current')).toBe(index===current ? 'step' : null);
      expect(item.className).toBe(index<current ? 'done' : index===current ? 'current' : 'todo');
      // Done steps differ by shape (a check mark instead of the number) and by
      // text for assistive technology, not by colour alone.
      expect(!!item.querySelector('svg.phase-check')).toBe(index<current);
      expect(item.querySelector('.phase-index')?.textContent ?? null).toBe(index<current ? null : String(index+1));
      expect(item.querySelector('.visually-hidden')?.textContent ?? null).toBe(index<current ? ' (completed)' : null);
    });
    expect(items.at(-1)!.textContent).toContain(phase==='CANCELLED' ? 'Cancelled' : 'Confirmed');
    view.unmount();
  });
});

// The rendered widget, driven through a booking with schema-valid replies.
const website = websiteFixture();
const api = 'https://api.example.test';
const uuid = (n:number)=>'b47c4839-4bb1-4501-9344-'+n.toString().padStart(12,'0');
const option = {resourceId:uuid(8),resourceName:'North lane',start:'2030-01-02T13:00:00.000Z',
  end:'2030-01-02T15:00:00.000Z',remaining:1};
const quote = {id:uuid(1),currency:'USD',deposit:0,lines:[{label:'Test rate',amount:15500}],total:15500,tax:0,due:15500,
  location:'North',expiresAt:'2030-01-01T10:30:00Z',option};
const hold = {id:uuid(2),expiresAt:'2030-01-01T10:10:00Z'};
const customer = {name:'Synthetic test',email:'guest@example.test'};
const make = (phase:BookingState['phase'],extra={})=>BookingStateSchema.parse({
  website,phase,options:[],answers:{},customer:{},quote:phase==='CONFIGURE'?null:quote,
  hold:['CONFIGURE','QUOTED','EXPIRED'].includes(phase)?null:hold,minimumAge:null,paymentId:null,reference:null,
  now:'2030-01-01T10:00:00Z',...extra,
});
const ok = (data:unknown)=>Response.json({ok:true,data});
const failure = (code:string,field?:string)=>Response.json({ok:false,error:{code,...(field ? {field} : {})}},{status:409});
const target = document.createElement('div');
const shadow = ()=>target.shadowRoot!;
const el = (selector:string)=>shadow().querySelector<HTMLElement>(selector)!;
const button = (text:string)=>Array.from(shadow().querySelectorAll('button')).find(b=>b.textContent===text)!;
const click = async(element:HTMLElement)=>act(async()=>{fireEvent.click(element);});
const input = (name:string,value:string)=>fireEvent.change(el('[aria-label="'+name+'"]'),{target:{value}});
const steps = ()=>Array.from(shadow().querySelectorAll('.phase-track li')).map(li=>({
  name:li.querySelector('span:not([class])')?.textContent,
  current:li.getAttribute('aria-current')==='step', done:li.classList.contains('done'),
}));
const current = ()=>steps().filter(s=>s.current).map(s=>s.name);
const done = ()=>steps().filter(s=>s.done).map(s=>s.name);
const transport = vi.fn();
let dispose:()=>void;
const show = async()=>act(async()=>{dispose=mountBooking(target,website.siteId);});

describe('progress track in the embedded booking', () => {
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
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    sessionStorage.clear();
    transport.mockReset();
  });

  it('follows the authoritative phase from options to confirmation, with Time while times are listed', async()=>{
    transport.mockResolvedValueOnce(ok(make('CONFIGURE')))
      .mockResolvedValueOnce(ok(make('CONFIGURE',{options:[option]})))
      .mockResolvedValueOnce(ok(make('CONFIGURE',{options:[option]})))
      .mockResolvedValueOnce(ok(make('QUOTED')))
      .mockResolvedValueOnce(ok(make('HELD')))
      .mockResolvedValueOnce(ok(make('REVIEW',{customer})))
      .mockResolvedValueOnce(ok(make('CONFIRMED',{customer,paymentId:uuid(3),reference:'R-TEST'})));
    await show();
    expect(el('.phase-track').getAttribute('aria-label')).toBe('Booking progress');
    expect(current()).toEqual(['Options']);
    expect(done()).toEqual([]);
    input('Date','2030-01-02');
    input('Service location','shop');
    await click(button('Check availability'));
    expect(el('[data-testid=booking-option]')).toBeTruthy();
    expect(current()).toEqual(['Time']);
    expect(done()).toEqual(['Options']);
    // Changing an option withdraws the listed times, and with them the Time step.
    input('Date','2030-01-03');
    expect(el('[data-testid=booking-option]')).toBeNull();
    expect(current()).toEqual(['Options']);
    await click(button('Check availability'));
    expect(current()).toEqual(['Time']);
    await click(el('[data-testid=booking-option]'));
    expect(el('[data-phase]').dataset.phase).toBe('QUOTED');
    expect(current()).toEqual(['Time']);
    await click(button('Hold selection'));
    expect(current()).toEqual(['Details']);
    expect(done()).toEqual(['Options','Time']);
    input('Full name',customer.name);
    input('Email address',customer.email);
    await click(button('Review booking'));
    expect(current()).toEqual(['Payment']);
    expect(done()).toEqual(['Options','Time','Details']);
    // The review offers the test payment in its own labelled section.
    const payment = el('section[data-field=payment]');
    expect(payment.classList.contains('booking-payment')).toBe(true);
    expect(payment.querySelector('h3')?.textContent).toBe('Test payment');
    expect(payment.textContent).toContain('This test payment cannot charge a card.');
    expect(payment.contains(button('Pay with test provider'))).toBe(true);
    await click(button('Pay with test provider'));
    expect(el('[data-testid=booking-reference]').textContent).toBe('R-TEST');
    expect(current()).toEqual(['Confirmed']);
    expect(done()).toEqual(['Options','Time','Details','Payment']);
    expect(transport.mock.calls.map(([,init])=>JSON.parse(init.body).command.action))
      .toEqual(['status','availability','availability','quote','hold','customer','pay']);
  });

  // The server can refuse unchanged answers after it listed times (the owner
  // changed the service area or removed a choice in between). The guest is sent
  // back to the refused field, so the stale times are withdrawn and the track
  // returns to Options, as it does when the guest edits an option.
  it.each([
    ['quote','ELIGIBILITY_FAILED'],['availability','ELIGIBILITY_FAILED'],
    ['quote','INVALID_CONFIGURATION'],['availability','INVALID_CONFIGURATION'],
  ] as const)('returns to Options when %s is refused with %s after times were listed', async(action,code)=>{
    const address = website.contract.steps.find(step=>step.kind==='mobile_address')!;
    transport.mockResolvedValueOnce(ok(make('CONFIGURE')))
      .mockResolvedValueOnce(ok(make('CONFIGURE',{options:[option]})))
      .mockResolvedValueOnce(failure(code,address.id))
      .mockResolvedValueOnce(ok(make('CONFIGURE',{options:[option]})));
    await show();
    input('Date','2030-01-02');
    input('Service location','mobile');
    input(address.label,'12 Main Street, North');
    await click(button('Check availability'));
    expect(el('[data-testid=booking-option]')).toBeTruthy();
    expect(current()).toEqual(['Time']);
    expect(done()).toEqual(['Options']);

    if (action==='quote') await click(el('[data-testid=booking-option]'));
    else await click(button('Check availability'));

    expect(el('[role=alert]').dataset.issue).toBe(code);
    expect(el('[role=alert]').textContent).toContain(address.label);
    expect(current()).toEqual(['Options']);
    expect(done()).toEqual([]);
    expect(el('[data-testid=booking-option]')).toBeNull();
    // Focus is on the refused field, which keeps the guest's answer to correct.
    const focused = shadow().activeElement as HTMLInputElement;
    expect(focused.getAttribute('aria-label')).toBe(address.label);
    expect(focused.value).toBe('12 Main Street, North');

    input(address.label,'14 Main Street, North');
    await click(button('Check availability'));
    expect(el('[data-testid=booking-option]')).toBeTruthy();
    expect(current()).toEqual(['Time']);
    expect(transport.mock.calls.map(([,init])=>JSON.parse(init.body).command.action))
      .toEqual(['status','availability',action,'availability']);
  });

  it('does not advance when a step is refused or a payment is unresolved', async()=>{
    transport.mockResolvedValueOnce(ok(make('QUOTED'))).mockResolvedValueOnce(failure('NOT_AVAILABLE'))
      .mockResolvedValueOnce(ok(make('REVIEW',{customer}))).mockResolvedValueOnce(ok(make('PROCESSING',{customer})));
    await show();
    expect(current()).toEqual(['Time']);
    await click(button('Hold selection'));
    expect(el('[role=alert]').dataset.issue).toBe('NOT_AVAILABLE');
    expect(current()).toEqual(['Time']);
    expect(done()).toEqual(['Options']);
    act(()=>dispose());
    await show();
    expect(current()).toEqual(['Payment']);
    await click(button('Pay with test provider'));
    expect(el('[data-phase]').dataset.phase).toBe('PROCESSING');
    expect(current()).toEqual(['Payment']);
    expect(done()).toEqual(['Options','Time','Details']);
    expect(el('[data-testid=booking-reference]')).toBeNull();
  });
});
