import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {OperatingSettingsPage} from './OperatingSettingsPage';
import {rememberProcessorJourney,takeProcessorJourney} from './route-reload-hint';

const tenantId='11111111-1111-4111-8111-111111111111';
const owner='33333333-3333-4333-8333-333333333333';
function catalog(status='NOT_CONNECTED'){
  const enabled={status:'NOT_CONNECTED',revision:0,checkedAt:null,actions:['begin']};
  const idle={...enabled,actions:[]};
  return {tenantId,mode:'SANDBOX',processors:[
    {...enabled,id:'stripe'},
    {...enabled,id:'paypal',revision:2,status,
      checkedAt:status==='CONNECTED'?'2026-01-02T12:14:25.000Z':null,
      actions:status==='CONNECTED'?['refresh']:status==='AUTHORIZING'?['begin','refresh']:['begin']},
    {...idle,id:'airwallex'},{...idle,id:'mercado_pago'},{...idle,id:'mollie'},
  ]};
}
function page(path='/settings/payments',status='NOT_CONNECTED',role='BUSINESS_OWNER',state?:unknown){
  const unsupported=()=>Promise.reject(new SettingsError('unsupported'));
  const paymentProcessors=vi.fn(async()=>catalog(status));
  const changePaymentProcessor=vi.fn();
  const settings={read:vi.fn(unsupported),providers:vi.fn(unsupported),paymentProcessors,changePaymentProcessor};
  const client={settings,businessImportActor:()=>owner} as unknown as RuntimeClient;
  const [pathname,query]=path.split('?');
  const view=render(<MemoryRouter initialEntries={[{pathname,search:query?'?'+query:'',state}]}>
    <OperatingSettingsPage client={client} tenantId={tenantId} role={role}/>
  </MemoryRouter>);
  return {...view,...settings};
}
const button=(name:string)=>screen.getByRole('button',{name});
it('discards a superseded authorization response after browser history restoration',async()=>{
  const app=page('/settings/payments?add=processor');
  let reject!:(reason:Error)=>void;
  app.changePaymentProcessor.mockImplementationOnce(()=>new Promise((_,failed)=>{reject=failed;}));
  fireEvent.click(await screen.findByRole('button',{name:'Connect Stripe'}));
  await act(async()=>{window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));});
  expect(await screen.findByRole('button',{name:'Connect Stripe'})).toBeEnabled();
  app.changePaymentProcessor.mockImplementationOnce(()=>new Promise(()=>{}));
  fireEvent.click(button('Connect Stripe'));
  await act(async()=>{reject(new SettingsError('stale'));});
  expect(screen.queryByRole('alert')).toBeNull();
  expect(button('Connect Stripe')).toBeDisabled();
});
afterEach(()=>{cleanup();sessionStorage.clear();vi.useRealTimers();});
it('preserves only the current offering navigation hint for one authorization return',async()=>{
  const service='22222222-2222-4222-8222-222222222222';
  const app=page('/settings/payments?add=processor','NOT_CONNECTED','BUSINESS_OWNER',
    {journeyServiceId:service,journeyTenantId:tenantId});
  // The SDK owns URL verification. A local anchor keeps jsdom in this document.
  app.changePaymentProcessor.mockResolvedValueOnce({...catalog(),authorizationUrl:'#test-handoff'});
  fireEvent.click(await screen.findByRole('button',{name:'Connect Stripe'}));
  await waitFor(()=>expect(window.location.hash).toBe('#test-handoff'));
  expect(JSON.stringify(sessionStorage)).not.toContain('#test-handoff');
  expect(takeProcessorJourney(owner)).toEqual({actor:owner,tenant:tenantId,service,expiresAt:expect.any(Number)});
  expect(takeProcessorJourney(owner)).toBeUndefined();
  window.history.replaceState(null,'',window.location.pathname);
});
it('discards stale, malformed, mismatched or superseded navigation hints',()=>{
  vi.useFakeTimers();
  const service='22222222-2222-4222-8222-222222222222';
  const save=()=>rememberProcessorJourney(owner,tenantId,service);
  save();
  expect(takeProcessorJourney(service)).toBeUndefined();
  expect(takeProcessorJourney(owner)).toBeUndefined();
  save();vi.advanceTimersByTime(15*60_000);
  expect(takeProcessorJourney(owner)).toBeUndefined();
  save();rememberProcessorJourney(owner,tenantId,undefined);
  expect(takeProcessorJourney(owner)).toBeUndefined();
  const key='booking-lumin:processor-journey:v1';
  for(const bad of [[],null,{actor:owner,tenant:tenantId,service:'https://example.test',expiresAt:Date.now()+500},
    {actor:owner,tenant:tenantId,service,expiresAt:Date.now()+1_000_000}]){
    sessionStorage.setItem(key,JSON.stringify(bad));
    expect(takeProcessorJourney(owner)).toBeUndefined();
    expect(sessionStorage.getItem(key)).toBeNull();
  }
});
it('requires a new sharing decision if returning to the tab reloads a changed PayPal referral',async()=>{
  const app=page('/settings/payments?add=processor');
  const initial=catalog();
  initial.processors[0]={...initial.processors[0]!,status:'CONNECTED',actions:['refresh']};
  app.paymentProcessors.mockResolvedValueOnce(initial);
  await screen.findByRole('button',{name:'Connect PayPal'});
  await act(async()=>{window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));});
  await screen.findByRole('button',{name:'Refresh status for Stripe'});
  fireEvent.click(screen.getByRole('checkbox',{name:/share this sandbox/i}));
  expect(button('Connect PayPal')).toBeEnabled();
  const changed=catalog('AUTHORIZING');
  changed.processors[1]!.revision++;
  app.paymentProcessors.mockResolvedValueOnce(changed);
  await act(async()=>{document.dispatchEvent(new Event('visibilitychange'));});
  expect(await screen.findByRole('button',{name:'Restart setup PayPal'})).toBeDisabled();
  expect(screen.getByRole('checkbox',{name:/share this sandbox/i})).not.toBeChecked();
  expect(app.changePaymentProcessor).not.toHaveBeenCalled();
});
it('keeps the current tenant’s Journey return link across picker navigation only for valid service IDs',async()=>{
  const service='22222222-2222-4222-8222-222222222222';
  const entry=(journeyServiceId:unknown,journeyTenantId:string)=>page('/settings/payments?add=processor',
    'NOT_CONNECTED','BUSINESS_OWNER',{journeyServiceId,journeyTenantId});
  const back=()=>screen.queryByRole('link',{name:'Back to Booking Journey'});
  const app=entry(service,tenantId);
  fireEvent.click(await screen.findByRole('button',{name:'Close list'}));
  expect(back()).toHaveAttribute('href','/booking-journey?service='+service);
  app.unmount();
  for(const [target,business] of [[service,service],['../settings',tenantId],[[service],tenantId]] as const){
    const bad=entry(target,business);
    await screen.findByRole('button',{name:'Close list'});
    expect(back()).toBeNull();
    bad.unmount();
  }
});
it('opens the processor picker independently of the legacy simulator and gates every Connect on server support',async()=>{
  const app=page();
  const add=await screen.findByRole('button',{name:'Add payment processor'});
  expect(app.paymentProcessors).toHaveBeenCalledWith(tenantId);
  expect(screen.queryByRole('button',{name:'Connect Stripe'})).toBeNull();
  fireEvent.click(add);
  expect(button('Connect Stripe')).toBeEnabled();
  expect(button('Connect PayPal')).toBeDisabled();
  for(const name of ['Mercado Pago','Airwallex','Mollie']){
    expect(screen.getByRole('heading',{name})).toBeVisible();
    expect(screen.queryByRole('button',{name:'Connect '+name})).toBeNull();
  }
  expect(screen.queryByText('Test merchant checks')).toBeNull();
  expect(app.changePaymentProcessor).not.toHaveBeenCalled();
  fireEvent.click(button('Close list'));
  expect(screen.queryByRole('button',{name:'Connect Stripe'})).toBeNull();
});
it('requires a new opt-in to send each PayPal setup request and recovers uncertainty with reads only',async()=>{
  const app=page('/settings/payments?add=processor');
  app.changePaymentProcessor.mockRejectedValue(new SettingsError('unknown'));
  const consent=await screen.findByRole('checkbox',{name:/share this sandbox setup request with paypal/i});
  expect(consent).not.toBeChecked();
  fireEvent.click(consent);
  fireEvent.click(button('Close list'));
  fireEvent.click(button('Add payment processor'));
  expect(consent).not.toBeChecked();
  fireEvent.click(consent);
  fireEvent.click(button('Connect PayPal'));
  expect(app.changePaymentProcessor).toHaveBeenCalledWith(tenantId,{id:'paypal',action:'begin',revision:2,shareSetup:true});
  expect((await screen.findByRole('alert')).textContent).toMatch(/could not be confirmed/);
  fireEvent.click(button('Reload processors'));
  expect(await screen.findByRole('button',{name:'Connect PayPal'})).toBeDisabled();
  expect(app.changePaymentProcessor).toHaveBeenCalledTimes(1);
  expect(app.paymentProcessors).toHaveBeenCalledTimes(2);
});
it('does not treat a return query or a mutation receipt as connected, rereads after refresh and clears unverified status',async()=>{
  const app=page('/settings/payments?success=true&provider=paypal','AUTHORIZING');
  const refresh=await screen.findByRole('button',{name:'Refresh status for PayPal'});
  expect(screen.queryByText('Connected')).toBeNull();
  app.changePaymentProcessor.mockResolvedValue(catalog('CONNECTED'));
  app.paymentProcessors.mockResolvedValueOnce(catalog('ACTION_REQUIRED'));
  fireEvent.click(refresh);
  expect(app.changePaymentProcessor).toHaveBeenCalledWith(tenantId,{id:'paypal',action:'refresh',revision:2});
  expect(await screen.findByText('Action required')).toBeVisible();
  expect(screen.queryByText('Connected')).toBeNull();
  app.paymentProcessors.mockResolvedValueOnce(catalog('CONNECTED'));
  window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
  expect(await screen.findByText('Connected')).toBeVisible();
  app.changePaymentProcessor.mockRejectedValueOnce(new SettingsError('session'));
  fireEvent.click(button('Refresh status for PayPal'));
  expect((await screen.findByRole('alert')).textContent).toMatch(/Sign in again/);
  expect(screen.queryByText('Connected')).toBeNull();
  expect(screen.queryByRole('button',{name:'Reload processors'})).toBeNull();
});
it('sends a single Stripe begin with the current revision and blocks stale receipts',async()=>{
  const app=page('/settings/payments?add=processor');
  let reject!:(reason:Error)=>void;
  app.changePaymentProcessor.mockImplementation(()=>new Promise((_,failed)=>{reject=failed;}));
  const connect=await screen.findByRole('button',{name:'Connect Stripe'});
  fireEvent.click(connect);
  fireEvent.click(connect);
  expect(app.changePaymentProcessor).toHaveBeenCalledTimes(1);
  expect(app.changePaymentProcessor).toHaveBeenCalledWith(tenantId,{id:'stripe',action:'begin',revision:0});
  reject(new SettingsError('stale'));
  expect((await screen.findByRole('alert')).textContent).toMatch(/changed elsewhere/);
  expect(screen.queryByText('Connected')).toBeNull();
});
it('keeps the Payment settings route reachable when test connections are disabled and denies staff before any read', async()=>{
  const app=page('/settings','CONNECTED');
  const link=await screen.findByRole('link',{name:'Payments'});
  await waitFor(()=>expect(link).toHaveTextContent('1 connected · Sandbox'));
  expect(link).toHaveAttribute('href','/settings/payments');
  app.unmount();
  const denied=page('/settings/payments?add=processor','CONNECTED','BUSINESS_STAFF');
  expect(screen.getByRole('alert')).toBeVisible();
  expect(denied.paymentProcessors).not.toHaveBeenCalled();
  expect(denied.changePaymentProcessor).not.toHaveBeenCalled();
});
