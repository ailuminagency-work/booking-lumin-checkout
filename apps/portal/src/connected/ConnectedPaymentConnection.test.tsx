import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {PaymentConnectionEvidenceError,type PaymentConnectionEvidence} from '@lumin/runtime-client';
import {ConnectedPaymentConnection} from './ConnectedPaymentConnection';

const tenant='21111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const observed:PaymentConnectionEvidence={schemaVersion:1,tenantId:tenant,connections:[{
 provider:'staging_mock',status:'connected',health:'degraded',chargesEnabled:true,payoutsEnabled:false,
 onboardingComplete:true,blockedReason:'payouts_disabled',lastObservedAt:'2026-09-08T15:30:00.000Z',
}]};
const check=()=>screen.getByRole('button',{name:'Check recorded payment status'});
afterEach(cleanup);

it('shows a previous recorded simulation and observation time only after an explicit check',async()=>{
 const client={authContextRevision:()=>1,readOwnerPaymentConnectionEvidence:vi.fn(async()=>observed)};
 render(<ConnectedPaymentConnection client={client} tenantId={tenant}/>);
 expect(screen.getByText('No check has been run in this view.')).toBeVisible();
 expect(client.readOwnerPaymentConnectionEvidence).not.toHaveBeenCalled();
 fireEvent.click(check());
 expect(await screen.findByRole('heading',{name:'Simulated payments'})).toBeVisible();
 expect(screen.getByText(/Staging simulation/)).toBeVisible();
 expect(screen.getByText('Needs attention in the last recorded status')).toBeVisible();
 expect(screen.getByText('Payouts disabled.')).toBeVisible();
 expect(document.querySelector('time')).toHaveAttribute('dateTime',observed.connections[0]!.lastObservedAt);
 expect(client.readOwnerPaymentConnectionEvidence).toHaveBeenCalledExactlyOnceWith(tenant,expect.any(AbortSignal));
});

it('distinguishes unavailable, timeout, disconnected and an unknown observation time',async()=>{
 const read=vi.fn<()=>Promise<PaymentConnectionEvidence>>()
  .mockRejectedValueOnce(new PaymentConnectionEvidenceError('UNSUPPORTED_CONFIG'))
  .mockRejectedValueOnce(new PaymentConnectionEvidenceError('TIMEOUT'))
  .mockResolvedValueOnce({...observed,connections:[]})
  .mockResolvedValueOnce({...observed,connections:[{...observed.connections[0]!,lastObservedAt:null}]});
 render(<ConnectedPaymentConnection client={{authContextRevision:()=>1,readOwnerPaymentConnectionEvidence:read}} tenantId={tenant}/>);
 fireEvent.click(check());
 expect(await screen.findByText(/unavailable for this workspace/)).toBeVisible();
 fireEvent.click(check());
 expect(await screen.findByRole('alert')).toHaveTextContent('took too long');
 fireEvent.click(check());
 expect(await screen.findByText(/^Disconnected\. No payment connection/)).toBeVisible();
 fireEvent.click(check());
 expect(await screen.findByText('Last provider observation time is unknown.')).toBeVisible();
 expect(screen.getByText('Status unverified without a recorded observation time.')).toBeVisible();
 expect(screen.queryByText('Payouts disabled.')).toBeNull();
});

it('discards a late old tenant check and refuses a returned tenant mismatch',async()=>{
 let finish:(value:PaymentConnectionEvidence)=>void=()=>{};
 const read=vi.fn<(id:string,signal?:AbortSignal)=>Promise<PaymentConnectionEvidence>>()
  .mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;})).mockResolvedValueOnce(observed);
 const client={authContextRevision:()=>1,readOwnerPaymentConnectionEvidence:read};
 const view=render(<ConnectedPaymentConnection client={client} tenantId={tenant}/>);
 fireEvent.click(check());
 expect(check()).toBeDisabled();
 view.rerender(<ConnectedPaymentConnection client={client} tenantId={other}/>);
 expect(read.mock.calls[0]![1]?.aborted).toBe(true);
 await act(async()=>finish(observed));
 expect(screen.queryByRole('heading',{name:'Simulated payments'})).toBeNull();
 fireEvent.click(check());
 expect(await screen.findByRole('alert')).toHaveTextContent('could not be verified');
 expect(screen.queryByRole('heading',{name:'Simulated payments'})).toBeNull();
});
