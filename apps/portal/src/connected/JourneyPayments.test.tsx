import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {MemoryRouter,useLocation} from 'react-router-dom';
import {SettingsError} from '@lumin/runtime-client';
import {JourneyPayments} from './JourneyPayments';
afterEach(()=>{cleanup();vi.useRealTimers();});
function open(){
  const read=vi.fn();
  render(<JourneyPayments tenant="local-business" client={{journeyPaymentStatus:read}}/>);
  fireEvent.click(screen.getByText('Payments'));
  expect(read).not.toHaveBeenCalled();
  return read;
}
const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
it('labels each known processor without guessing a name for unknown providers',async()=>{
  const read=open();
  read.mockResolvedValueOnce(['airwallex','paypal','paypal_sandbox','mercado_pago','mollie','unrecognized'].map(provider=>({
    provider,health:'not_connected',blockedReason:null,onboardingComplete:false,lastObservedAt:null,
  })));
  click('Check payment connections');
  for(const name of ['Airwallex','PayPal','PayPal Sandbox','Mercado Pago','Mollie','Other payment provider']){
    expect(await screen.findByText(name)).toBeTruthy();
  }
});
it('reads only on demand, reports restrictions and clears stale results on failed refresh',async()=>{
  const read=open();
  read.mockResolvedValueOnce([{provider:'stripe_connect',health:'degraded',blockedReason:'payouts_disabled',
    onboardingComplete:true,lastObservedAt:'2026-01-01T00:00:00Z'}]);
  click('Check payment connections');
  expect(await screen.findByText('Stripe Connect')).toBeTruthy();
  expect(read).toHaveBeenCalledWith('local-business');
  expect(screen.getByText(/Restricted · Payouts disabled/)).toBeTruthy();
  read.mockRejectedValueOnce(new SettingsError('forbidden'));
  click('Refresh payment connections');
  expect((await screen.findByRole('alert')).textContent).toContain('do not have access');
  expect(screen.queryByText('Stripe Connect')).toBeNull();
  read.mockResolvedValueOnce([]);
  click('Retry payment check');
  expect(await screen.findByText(/No external payment account/)).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});
it('clearly distinguishes a simulator record from a gateway',async()=>{
  const read=open();
  read.mockResolvedValueOnce([{provider:'staging_mock',health:'chargeable',blockedReason:null,
    onboardingComplete:true,lastObservedAt:null}]);
  click('Check payment connections');
  expect(await screen.findByText(/Simulation only/)).toBeTruthy();
  expect(screen.getByText(/No external payment account/)).toBeTruthy();
  expect(screen.getByText(/No verification time recorded/)).toBeTruthy();
});

function installed(){
  const tenant='7c23294a-64be-4e32-b30a-000000000001';
  const serviceId='7c23294a-64be-4e32-b30a-000000000002';
  const client={journeyPaymentStatus:vi.fn(),paymentProcessors:vi.fn(),changePaymentProcessor:vi.fn()};
  const verified={tenantId:tenant,mode:'SANDBOX',processors:[
    {id:'paypal',status:'CONNECTED',actions:['refresh'],checkedAt:new Date().toISOString()},
    {id:'stripe',status:'NOT_CONNECTED',actions:['begin'],checkedAt:null},
  ]};
  function Location(){
    const {state}=useLocation();
    return <output data-testid="state">{JSON.stringify(state)}</output>;
  }
  render(<MemoryRouter><JourneyPayments client={client} tenant={tenant} serviceId={serviceId}/><Location/></MemoryRouter>);
  fireEvent.click(screen.getByText('Payments'));
  return {client,verified,tenant,serviceId};
}
it('reads the verified sandbox catalog and routes back to this owner offering without starting authorization',async()=>{
  const {client,verified,tenant,serviceId}=installed();
  expect(client.paymentProcessors).not.toHaveBeenCalled();
  client.paymentProcessors.mockResolvedValueOnce(verified);
  click('Check payment connections');
  expect(await screen.findByText('PayPal')).toBeTruthy();
  expect(screen.getByText('Connected')).toBeTruthy();
  expect(screen.getByText(/Test reservations only/)).toBeTruthy();
  expect(screen.getByText(/installation determines which test payment method/i)).toBeVisible();
  expect(screen.queryByText(/use simulated payments/i)).toBeNull();
  expect(client.paymentProcessors).toHaveBeenCalledWith(tenant);
  const link=screen.getByRole('link',{name:'Manage payment processors'});
  expect(link).toHaveAttribute('href','/settings/payments?add=processor');
  fireEvent.click(link);
  expect(JSON.parse(screen.getByTestId('state').textContent!)).toEqual({journeyServiceId:serviceId,journeyTenantId:tenant});
  expect(client.changePaymentProcessor).not.toHaveBeenCalled();
  expect(client.journeyPaymentStatus).not.toHaveBeenCalled();
});
it('drops a verified status after losing access and never substitutes a saved positive result',async()=>{
  const {client,verified}=installed();
  client.paymentProcessors.mockResolvedValueOnce(verified).mockRejectedValueOnce(new SettingsError('forbidden'));
  click('Check payment connections');
  await screen.findByText('Connected');
  click('Refresh payment connections');
  expect(await screen.findByRole('alert')).toHaveTextContent('do not have access');
  expect(screen.queryByText('Connected')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  expect(client.journeyPaymentStatus).not.toHaveBeenCalled();
});
it('retains the read-only saved status for servers without processor support',async()=>{
  const {client}=installed();
  client.paymentProcessors.mockRejectedValueOnce(new SettingsError('unsupported'));
  client.journeyPaymentStatus.mockResolvedValueOnce([{provider:'stripe_connect',health:'chargeable',
    onboardingComplete:true,lastObservedAt:'2026-01-01T00:00:00Z'}]);
  click('Check payment connections');
  expect(await screen.findByText('Saved connections loaded.')).toBeTruthy();
  expect(screen.getByText(/Last recorded/)).toBeTruthy();
  expect(screen.queryByText('Connected')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
});
it('requires a fresh check after restoring the page, including an unfinished read',async()=>{
  const {client,verified}=installed();
  let finish!:(row:typeof verified)=>void;
  client.paymentProcessors.mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}));
  click('Check payment connections');
  fireEvent(window,new PageTransitionEvent('pageshow',{persisted:true}));
  await act(async()=>{finish(verified);});
  expect(screen.queryByText('Connected')).toBeNull();
  expect(screen.getByRole('button',{name:'Check payment connections'})).toBeEnabled();
});
it('expires a positive check when the owner stays in the journey',async()=>{
  const {client,verified}=installed();
  client.paymentProcessors.mockResolvedValueOnce(verified);
  vi.useFakeTimers();
  await act(async()=>{click('Check payment connections');});
  expect(screen.getByText('Connected')).toBeVisible();
  act(()=>{vi.advanceTimersByTime(300001);});
  expect(screen.queryByText('Connected')).toBeNull();
  expect(screen.getByRole('button',{name:'Check payment connections'})).toBeEnabled();
});
