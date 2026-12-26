import {afterEach,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import type {PaymentAttentionAcknowledgment,PaymentAttentionPage} from '@lumin/runtime-client';
import {ConnectedPaymentAttention,type PaymentAttentionClient} from './ConnectedPaymentAttention';
const T='11111111-1111-4111-8111-111111111111',R='22222222-2222-4222-8222-222222222222',B='33333333-3333-4333-8333-333333333333',F='44444444-4444-4444-8444-444444444444';
const reviewedAt='2026-11-18T04:23:12.123456Z';
const page=():PaymentAttentionPage=>({tenantId:T,items:[{receiptId:R,bookingId:B,bookingReference:'PRIVATE',reason:'late_success_after_failure',recordedAt:'2026-11-18T03:23:12.123456Z',conflictSeen:true,reviewedAt:null}],nextCursor:null});
function fixture(){let auth=0;const client:PaymentAttentionClient={authContextRevision:()=>auth,readPaymentAttention:vi.fn(async()=>page()),acknowledgePaymentAttention:vi.fn(async()=>({tenantId:T,receiptId:R,reviewedAt}))};return{client,reauth:()=>auth++};}
const element=(c:PaymentAttentionClient,t=T,role='BUSINESS_OWNER',enabled=true)=><MemoryRouter><ConnectedPaymentAttention client={c} tenantId={t} role={role} acknowledgmentEnabled={enabled}/></MemoryRouter>;
afterEach(()=>{cleanup();vi.restoreAllMocks();});
it('owner explicitly marks reviewed, retaining history/conflict warning with no financial-resolution assertion',async()=>{
  const f=fixture();
  render(element(f.client));
  await screen.findByText('PRIVATE');
  fireEvent.click(screen.getByRole('button',{name:'Mark as reviewed'}));
  await screen.findByText(reviewedAt);
  expect(f.client.acknowledgePaymentAttention).toHaveBeenCalledWith(T,R);
  expect(screen.getByText(/Conflicting event facts/)).toBeTruthy();
  fireEvent.click(screen.getByText('About late payments'));
  expect(screen.getByText(/business owner handles any refund with the payment processor/)).toBeVisible();
  expect(screen.queryByText(/Stripe/)).toBeNull();
  expect(screen.queryByRole('button',{name:'Mark as reviewed'})).toBeNull();
  expect(screen.getByText(/This does not resolve the payment or booking/)).toBeTruthy();
});
it.each([['BUSINESS_STAFF',true],['BUSINESS_OWNER',false]] as const)('no acknowledgment control for %s with flag %s',async(role,enabled)=>{const f=fixture();render(element(f.client,T,role,enabled));await screen.findByText('PRIVATE');expect(screen.queryByRole('button',{name:'Mark as reviewed'})).toBeNull();expect(f.client.acknowledgePaymentAttention).not.toHaveBeenCalled();});
it('failure never optimistically marks reviewed or reveals raw error',async()=>{const f=fixture();vi.mocked(f.client.acknowledgePaymentAttention!).mockRejectedValue(Error('SECRET'));render(element(f.client));await screen.findByText('PRIVATE');fireEvent.click(screen.getByRole('button',{name:'Mark as reviewed'}));await screen.findByRole('alert');expect(screen.queryByText(reviewedAt)).toBeNull();expect(document.body.textContent).not.toContain('SECRET');expect(screen.getByRole('button',{name:'Mark as reviewed'})).toBeTruthy();});
it.each(['tenant','auth','role'] as const)('late acknowledgment cannot cross %s boundary',async change=>{const f=fixture();let finish!:(x:PaymentAttentionAcknowledgment)=>void;vi.mocked(f.client.acknowledgePaymentAttention!).mockImplementation(()=>new Promise(r=>finish=r));const view=render(element(f.client));await screen.findByText('PRIVATE');fireEvent.click(screen.getByRole('button',{name:'Mark as reviewed'}));if(change==='auth')f.reauth();vi.mocked(f.client.readPaymentAttention).mockImplementation(()=>new Promise(()=>{}));view.rerender(element(f.client,change==='tenant'?F:T,change==='role'?'BUSINESS_STAFF':'BUSINESS_OWNER'));finish({tenantId:T,receiptId:R,reviewedAt});await waitFor(()=>expect(screen.queryByText(reviewedAt)).toBeNull());});
it('already reviewed observation retains exact timestamp and no new action',async()=>{const f=fixture();vi.mocked(f.client.readPaymentAttention).mockResolvedValue({...page(),items:[{...page().items[0]!,reviewedAt}]});render(element(f.client));await screen.findByText(reviewedAt);expect(screen.queryByRole('button',{name:'Mark as reviewed'})).toBeNull();expect(f.client.acknowledgePaymentAttention).not.toHaveBeenCalled();});
