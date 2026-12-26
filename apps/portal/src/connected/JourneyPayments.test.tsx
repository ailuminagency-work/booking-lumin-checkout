import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {SettingsError} from '@lumin/runtime-client';
import {JourneyPayments} from './JourneyPayments';
afterEach(cleanup);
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
