import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {OwnerServiceAvailabilityError,type OwnerServiceAvailability} from '@lumin/runtime-client';
import {ConnectedServiceAvailability} from './ConnectedServiceAvailability';

const tenant='11111111-1111-4111-8111-111111111111';
const otherTenant='22222222-2222-4222-8222-222222222222';
const service='33333333-3333-4333-8333-333333333333';
const day='2035-07-15';
const serviceRow={id:service,name:'Standard cleaning'};
const receipt:OwnerServiceAvailability={tenantId:tenant,serviceId:service,utcDate:day,durationMinutes:60,slots:[{
 start:day+'T09:00:00.000Z',end:day+'T10:00:00.000Z',remainingCapacity:1,
}]};

function fixture(){
 return {
  authContextRevision:vi.fn(()=>0),
  readOwnerAvailabilityServices:vi.fn(async(_tenantId:string,_signal?:AbortSignal)=>[serviceRow]),
  readOwnerServiceAvailability:vi.fn(async ()=>receipt),
 };
}

async function selectService(){
 fireEvent.click(screen.getByRole('button',{name:'Load active services'}));
 await screen.findByRole('option',{name:'Standard cleaning'});
 fireEvent.change(screen.getByRole('combobox',{name:'Service'}),{target:{value:service}});
 fireEvent.change(screen.getByLabelText('Date (UTC)'),{target:{value:day}});
}

function check(){
 fireEvent.click(screen.getByRole('button',{name:'Check open times'}));
}

afterEach(cleanup);

it('checks an explicitly selected active service and displays the server times in UTC',async()=>{
 const client=fixture();
 render(<ConnectedServiceAvailability client={client} tenantId={tenant}/>);
 expect(client.readOwnerAvailabilityServices).not.toHaveBeenCalled();
 await selectService();
 expect(client.readOwnerAvailabilityServices).toHaveBeenCalledExactlyOnceWith(tenant,expect.any(AbortSignal));
 expect(client.readOwnerServiceAvailability).not.toHaveBeenCalled();

 check();

 expect(await screen.findByRole('heading',{name:/Open times for 2035-07-15/})).toBeVisible();
 expect(screen.getByText('Jul 15, 9:00 AM UTC')).toHaveAttribute('datetime',receipt.slots[0]!.start);
 expect(screen.getByText('Jul 15, 10:00 AM UTC')).toHaveAttribute('datetime',receipt.slots[0]!.end);
 expect(screen.getByRole('listitem')).toHaveTextContent('1 place available');
 expect(client.readOwnerServiceAvailability).toHaveBeenCalledExactlyOnceWith(tenant,service,day,expect.any(AbortSignal));

 fireEvent.change(screen.getByLabelText('Date (UTC)'),{target:{value:'2035-07-16'}});
 expect(screen.queryByRole('region',{name:'Server availability'})).not.toBeInTheDocument();
 expect(client.readOwnerServiceAvailability).toHaveBeenCalledTimes(1);
});

it('keeps the failure of an unverified business distinct from an empty active-service list',async()=>{
 const client=fixture();
 client.readOwnerAvailabilityServices.mockRejectedValueOnce(new OwnerServiceAvailabilityError('UNVERIFIED','Open times require a verified Housekeeping business and owner.'));
 client.readOwnerAvailabilityServices.mockResolvedValueOnce([]);
 render(<ConnectedServiceAvailability client={client} tenantId={tenant}/>);

 fireEvent.click(screen.getByRole('button',{name:'Load active services'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('verified Housekeeping business and owner');
 expect(screen.queryByRole('combobox')).not.toBeInTheDocument();

 fireEvent.click(screen.getByRole('button',{name:'Load active services'}));
 expect(await screen.findByText('No active services found for this business.')).toHaveAttribute('role','status');
 expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('distinguishes an expired day from a completed query with zero open slots',async()=>{
 const client=fixture();
 client.readOwnerServiceAvailability.mockRejectedValueOnce(new OwnerServiceAvailabilityError('EXPIRED','This UTC date has ended.'));
 client.readOwnerServiceAvailability.mockResolvedValueOnce({...receipt,slots:[]});
 render(<ConnectedServiceAvailability client={client} tenantId={tenant}/>);
 await selectService();
 check();

 expect(await screen.findByRole('alert')).toHaveTextContent('This UTC date has ended.');
 expect(screen.queryByText(/no open times/i)).not.toBeInTheDocument();

 check();

 expect(await screen.findByText('No open times begin and end within this UTC date.')).toBeVisible();
 expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('ignores a previous tenant receipt and clears its service controls when the selected tenant changes',async()=>{
 const client=fixture();
 let settle!:(value:OwnerServiceAvailability)=>void;
 client.readOwnerServiceAvailability.mockImplementation(()=>new Promise(resolve=>settle=resolve));
 const page=render(<ConnectedServiceAvailability client={client} tenantId={tenant}/>);
 await selectService();
 check();
 await waitFor(()=>expect(settle).toBeTypeOf('function'));

 page.rerender(<ConnectedServiceAvailability client={client} tenantId={otherTenant}/>);
 await act(async()=>{settle(receipt);});

 expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
 expect(screen.queryByRole('region',{name:'Server availability'})).not.toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Load active services'})).toBeEnabled();
});

it('discards data after the authenticated session changes during the check',async()=>{
 const client=fixture();
 let settle!:(value:OwnerServiceAvailability)=>void;
 client.readOwnerServiceAvailability.mockImplementation(()=>new Promise(resolve=>settle=resolve));
 render(<ConnectedServiceAvailability client={client} tenantId={tenant}/>);
 await selectService();
 check();
 await waitFor(()=>expect(settle).toBeTypeOf('function'));

 client.authContextRevision.mockReturnValue(1);
 await act(async()=>{settle(receipt);});

 expect(await screen.findByRole('alert')).toHaveTextContent('Your sign-in changed or expired');
 expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
 expect(screen.queryByRole('region',{name:'Server availability'})).not.toBeInTheDocument();
});

it('allows retry after a timed-out service load and aborts a replaced tenant operation',async()=>{
 const client=fixture();
 const timeout=new OwnerServiceAvailabilityError('TIMEOUT','The server did not respond in time. Try again.');
 client.readOwnerAvailabilityServices.mockRejectedValueOnce(timeout);
 let settle!:(values:typeof serviceRow[])=>void;
 client.readOwnerAvailabilityServices.mockImplementationOnce(()=>new Promise(resolve=>settle=resolve));
 const page=render(<ConnectedServiceAvailability client={client} tenantId={tenant}/>);
 fireEvent.click(screen.getByRole('button',{name:'Load active services'}));
 expect(await screen.findByRole('alert')).toHaveTextContent(timeout.message);
 expect(screen.getByRole('button',{name:'Load active services'})).toBeEnabled();

 fireEvent.click(screen.getByRole('button',{name:'Load active services'}));
 await waitFor(()=>expect(settle).toBeTypeOf('function'));
 const signal=client.readOwnerAvailabilityServices.mock.calls[1]?.[1] as AbortSignal|undefined;
 page.rerender(<ConnectedServiceAvailability client={client} tenantId={otherTenant}/>);
 expect(signal?.aborted).toBe(true);
 await act(async()=>{settle([serviceRow]);});
 expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Load active services'})).toBeEnabled();
});
