import {useLayoutEffect} from 'react';
import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {
 BookingPaymentSummaryError,BookingScheduleActivityError,bookingTestReceiptContentType,type BookingTestReceipt,
 type BookingPaymentSummary,type ConnectedBookingDetail,type RuntimeClient,
} from '@lumin/runtime-client';
import {ConnectedBookingRecord} from './ConnectedBookingDetail';
import type {OwnerBookingScheduleActivity} from '@lumin/contracts';

const tenant='11111111-1111-4111-8111-111111111111',booking='22222222-2222-4222-8222-222222222222',other='33333333-3333-4333-8333-333333333333';
type Client=Pick<RuntimeClient,'bookingDetail'>;
const fixture=(name:string):ConnectedBookingDetail=>({id:booking,tenantId:tenant,reference:name,state:'confirmed',slotStart:'2026-10-24T17:00:00Z',slotEnd:'2026-10-24T18:00:00Z',createdAt:'2026-10-04T18:00:00Z',serviceId:other,customer:{name,email:name+'@example.test',phone:null},selection:{serviceId:other},address:null,notes:null,total:{amount:12500,currency:'USD'},deposit:{amount:0,currency:'USD'},payment:{id:other,state:'succeeded',amount:{amount:12500,currency:'USD'},provider:'staging_mock'},history:[]});
const detailingFixture=(name:string):ConnectedBookingDetail=>({
 ...fixture(name),
 selection:{serviceId:other,answers:{
  package:{choiceIds:['basic']},vehicle:{choiceIds:['suv']},location:{choiceIds:['studio']},
 }},
});
afterEach(cleanup);
function Observed({client,tenantId=tenant,bookingId=booking,observations}:{client:Client;tenantId?:string;bookingId?:string;observations:string[]}){
 // Observe the committed screen before the record's passive reset/fetch effect.
 useLayoutEffect(()=>{observations.push(document.body.textContent??'');},[client,tenantId,bookingId]);
 return <ConnectedBookingRecord client={client} tenantId={tenantId} bookingId={bookingId} services={[]}/>;
}
const view=(client:Client,observations:string[],tenantId=tenant,bookingId=booking)=><MemoryRouter><Observed client={client} observations={observations} tenantId={tenantId} bookingId={bookingId}/></MemoryRouter>;

const summaryFixture=(tenantId=tenant,label='Housekeeping service'):BookingPaymentSummary=>{
 const total={amount:12500,currency:'USD'};
 return {
  tenantId,bookingId:booking,status:'available',
  pricing:{lines:[{label,amount:total,quantity:1}],subtotal:total,tax:{amount:0,currency:'USD'},total},
  payment:{state:'succeeded',amount:total,simulated:true},
 };
};

it('loads recorded schedule changes in Activity after opening a saved booking, without replacing status history',async()=>{
 const saved:OwnerBookingScheduleActivity={schemaVersion:1,tenantId:tenant,bookingId:booking,hasOlderEvents:false,events:[{
  revision:1,previousStart:'2026-10-24T15:00:00.000Z',newStart:'2026-10-24T17:00:00.000Z',recordedAt:'2026-10-07T18:00:00.000Z',
 }]};
 const client={
  bookingDetail:vi.fn(async()=>({...fixture('MOVED-BOOKING'),history:[{from:'awaiting_payment' as const,to:'confirmed' as const,at:'2026-10-04T18:00:00Z',reason:null}]})),
  authContextRevision:()=>1,
  readBookingScheduleActivity:vi.fn(async()=>saved),
 };
 const detail=<MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenant}
  bookingId={booking} services={[]} canReadScheduleActivity/></MemoryRouter>;
 const mounted=render(detail);
 const moves=await screen.findByRole('list',{name:'Saved appointment moves'});
 expect(within(moves).getAllByRole('listitem')).toHaveLength(1);
 expect(within(moves).getByRole('listitem')).toHaveTextContent(/Rescheduled from .* to .* Recorded/);
 expect(Array.from(moves.querySelectorAll('time')).map(node=>node.dateTime)).toEqual([
  saved.events[0]?.previousStart,saved.events[0]?.newStart,saved.events[0]?.recordedAt,
 ]);
 expect(screen.getByText(/Status changed from Awaiting payment to Confirmed/)).toBeVisible();
 mounted.unmount();
 render(detail);
 await screen.findByRole('list',{name:'Saved appointment moves'});
 expect(client.readBookingScheduleActivity).toHaveBeenCalledTimes(2);
});

it('keeps an unverified schedule read distinct from verified empty history and retries with focus preserved',async()=>{
 const empty:OwnerBookingScheduleActivity={schemaVersion:1,tenantId:tenant,bookingId:booking,hasOlderEvents:false,events:[]};
 const client={bookingDetail:vi.fn(async()=>fixture('MOVES-READ')),authContextRevision:()=>1,
  readBookingScheduleActivity:vi.fn(async()=>empty).mockRejectedValueOnce(Error('synthetic read outage'))};
 render(<MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenant} bookingId={booking} services={[]} canReadScheduleActivity/></MemoryRouter>);
 const alert=await screen.findByRole('alert');
 expect(alert).toHaveTextContent('Saved schedule changes could not be verified.');
 expect(screen.queryByText('No appointment moves recorded.')).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Retry schedule history'}));
 await screen.findByText('No appointment moves recorded.');
 expect(screen.getByRole('heading',{name:'Schedule changes'})).toHaveFocus();
 expect(client.readBookingScheduleActivity).toHaveBeenCalledTimes(2);
});

it('keeps an unavailable companion read local and does not imply empty history',async()=>{
 const client={bookingDetail:vi.fn(async()=>fixture('LEGACY-MOVES')),authContextRevision:()=>1,
  readBookingScheduleActivity:vi.fn(async()=>{throw new BookingScheduleActivityError('UNSUPPORTED_CONFIG');})};
 render(<MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenant} bookingId={booking} services={[]} canReadScheduleActivity/></MemoryRouter>);
 expect(await screen.findByText('Saved schedule changes are unavailable for this booking.')).toBeVisible();
 expect(screen.getByRole('heading',{name:'Booking LEGACY-MOVES'})).toBeVisible();
 expect(screen.queryByText('No appointment moves recorded.')).not.toBeInTheDocument();
});

function receiptDownloadFixture() {
 const blob=new Blob(['Server-verified test receipt'],{type:bookingTestReceiptContentType});
 const filename='booking-test-receipt-'+booking+'.txt';
 const receipt={blob,filename,tenantId:tenant,bookingId:booking};
 const createObjectURL=vi.fn(()=> 'blob:https://portal.example.test/test-receipt');
 const revokeObjectURL=vi.fn();
 const downloads:{href:string;filename:string}[]=[];
 vi.stubGlobal('URL',Object.assign(class extends URL {},{createObjectURL,revokeObjectURL}));
 const click=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(this:HTMLAnchorElement){
  downloads.push({href:this.href,filename:this.download});
 });
 return {receipt,createObjectURL,revokeObjectURL,downloads,restore:()=>{
  cleanup();click.mockRestore();vi.unstubAllGlobals();
 }};
}

it('downloads exactly one verified staging test receipt after a click and revokes its URL',async()=>{
 const fixtureDownload=receiptDownloadFixture();
 try{
  let resolve!:(receipt:BookingTestReceipt)=>void;
  const load=vi.fn(()=>new Promise<BookingTestReceipt>(done=>{resolve=done;}));
  const client={
   bookingDetail:vi.fn(async()=>fixture('TEST_RECEIPT')),
   authContextRevision:()=>1,
   readBookingPaymentSummary:vi.fn(async()=>summaryFixture()),
   readBookingTestReceipt:load,
  };
  const mounted=render(<MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenant}
   bookingId={booking} services={[]} canReadPaymentSummary/></MemoryRouter>);
  const button=await screen.findByRole('button',{name:'Download test receipt'});
  expect(load).not.toHaveBeenCalled();
  button.focus();
  fireEvent.click(button);
  fireEvent.click(button);
  expect(button).toHaveAttribute('aria-disabled','true');
  expect(button).toHaveFocus();
  expect(load).toHaveBeenCalledExactlyOnceWith(tenant,booking,expect.any(AbortSignal));
  expect(fixtureDownload.downloads).toHaveLength(0);
  await act(async()=>resolve(fixtureDownload.receipt));
  expect(screen.getByText('Test receipt download started.')).toBeInTheDocument();
  expect(fixtureDownload.createObjectURL).toHaveBeenCalledExactlyOnceWith(fixtureDownload.receipt.blob);
  expect(fixtureDownload.downloads).toEqual([{
   filename:fixtureDownload.receipt.filename,href:'blob:https://portal.example.test/test-receipt',
  }]);
  expect(document.querySelector('a[download]')).toBeNull();
  mounted.unmount();
  expect(fixtureDownload.revokeObjectURL).toHaveBeenCalledExactlyOnceWith(fixtureDownload.downloads[0]!.href);
 }finally{fixtureDownload.restore();}
});

it('shows no receipt action for live, unavailable, foreign or unsupported payment summaries',async()=>{
 const summary=summaryFixture();
 if(summary.status!=='available')throw Error('Invalid fixture');
 const summaries:BookingPaymentSummary[]=[
  {...summary,payment:{...summary.payment,simulated:false}},
  {tenantId:tenant,bookingId:booking,status:'unavailable'},
  {...summary,tenantId:other},
  summaryFixture(tenant,'Heading\u2028Second line'),
 ];
 for(const summary of summaries){
  const client={
   bookingDetail:vi.fn(async()=>fixture('TEST_RECEIPT')),
   authContextRevision:()=>1,
   readBookingPaymentSummary:vi.fn(async()=>summary),
   readBookingTestReceipt:vi.fn(),
  };
  const mounted=render(<MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenant}
   bookingId={booking} services={[]} canReadPaymentSummary/></MemoryRouter>);
  await screen.findByRole('heading',{name:'Saved payment summary'});
  await waitFor(()=>expect(screen.queryByText('Checking saved payment summary…')).toBeNull());
  expect(screen.queryByRole('button',{name:'Download test receipt'})).toBeNull();
  expect(client.readBookingTestReceipt).not.toHaveBeenCalled();
  mounted.unmount();
 }
});

it('retries a safe read error and suppresses an earlier attachment after signing in again',async()=>{
 const fixtureDownload=receiptDownloadFixture();
 try{
  let auth=1,resolve!:(receipt:BookingTestReceipt)=>void;
  const load=vi.fn<RuntimeClient['readBookingTestReceipt']>().mockRejectedValueOnce(Error('PRIVATE_ERROR'))
   .mockImplementationOnce(()=>new Promise(done=>{resolve=done;}));
  const client={
   bookingDetail:vi.fn(async()=>fixture('TEST_RECEIPT')),
   authContextRevision:()=>auth,
   readBookingPaymentSummary:vi.fn(async()=>summaryFixture()),
   readBookingTestReceipt:load,
  };
  const page=()=> <MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenant}
   bookingId={booking} services={[]} canReadPaymentSummary/></MemoryRouter>;
  const mounted=render(page());
  fireEvent.click(await screen.findByRole('button',{name:'Download test receipt'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('The test receipt could not be downloaded. Try again.');
  expect(screen.queryByText('PRIVATE_ERROR')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Download test receipt'}));
  const signal=load.mock.calls[1]![2]!;
  ++auth;
  mounted.rerender(page());
  expect(signal.aborted).toBe(true);
  await act(async()=>resolve(fixtureDownload.receipt));
  expect(fixtureDownload.downloads).toHaveLength(0);
  expect(fixtureDownload.createObjectURL).not.toHaveBeenCalled();
  expect(load).toHaveBeenCalledTimes(2);
 }finally{fixtureDownload.restore();}
});

it('shows verified saved line items and simulated payment only for an enabled owner view',async()=>{
 let respond!:(summary:BookingPaymentSummary)=>void;
 const client={
  bookingDetail:vi.fn(async()=>fixture('PAYMENT_FIXTURE')),
  authContextRevision:()=>1,
  readBookingPaymentSummary:vi.fn(()=>new Promise<BookingPaymentSummary>(resolve=>{respond=resolve;})),
 };
 const page=(enabled:boolean)=><MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenant} bookingId={booking} services={[]} canReadPaymentSummary={enabled}/></MemoryRouter>;
 const mounted=render(page(false));
 await screen.findByRole('heading',{name:'Booking PAYMENT_FIXTURE'});
 expect(client.readBookingPaymentSummary).not.toHaveBeenCalled();
 expect(screen.queryByRole('region',{name:'Saved payment summary'})).toBeNull();

 mounted.rerender(page(true));
 await screen.findByText('Checking saved payment summary…');
 expect(client.readBookingPaymentSummary).toHaveBeenCalledExactlyOnceWith(tenant,booking,expect.any(AbortSignal));
 expect(screen.queryByRole('button',{name:'Retry payment summary'})).toBeNull();
 await act(async()=>respond(summaryFixture()));
 const summary=within(screen.getByRole('region',{name:'Saved payment summary'}));
 expect(summary.getByText('Housekeeping service · Quantity 1 · $125.00 per unit')).toBeTruthy();
 expect(summary.getByText('Simulated payment')).toBeTruthy();
 expect(summary.getByText('Tax').nextElementSibling?.textContent).toBe('$0.00');
 expect(summary.getByText('Recorded payment').nextElementSibling?.textContent).toBe('$125.00');

 mounted.rerender(page(false));
 expect(screen.queryByRole('region',{name:'Saved payment summary'})).toBeNull();
});

it('retries a temporary summary error without reloading the booking or showing transport details',async()=>{
 const client={
  bookingDetail:vi.fn(async()=>fixture('PAYMENT_FIXTURE')),
  authContextRevision:()=>1,
  readBookingPaymentSummary:vi.fn().mockRejectedValueOnce(Error('PRIVATE_TRANSPORT_REASON')).mockResolvedValue(summaryFixture()),
 };
 render(<MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenant} bookingId={booking} services={[]} canReadPaymentSummary/></MemoryRouter>);
 const retry=await screen.findByRole('button',{name:'Retry payment summary'});
 expect(screen.queryByText('PRIVATE_TRANSPORT_REASON')).toBeNull();
 fireEvent.click(retry);
 expect(document.activeElement).toBe(screen.getByRole('heading',{name:'Saved payment summary'}));
 await screen.findByText('Housekeeping service · Quantity 1 · $125.00 per unit');
 expect(client.readBookingPaymentSummary).toHaveBeenCalledTimes(2);
 expect(client.bookingDetail).toHaveBeenCalledTimes(1);
});

it('distinguishes a scoped unavailable payment summary from absent capability',async()=>{
 const client={
  bookingDetail:vi.fn(async()=>fixture('PAYMENT_FIXTURE')),
  authContextRevision:()=>1,
  readBookingPaymentSummary:vi.fn().mockResolvedValueOnce({tenantId:tenant,bookingId:booking,status:'unavailable'}).mockRejectedValue(new BookingPaymentSummaryError('UNSUPPORTED_CONFIG')),
 };
 render(<MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenant} bookingId={booking} services={[]} canReadPaymentSummary/></MemoryRouter>);
 await screen.findByText('A payment summary is unavailable for this booking.');
 expect(screen.queryByRole('button',{name:'Retry payment summary'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Refresh booking'}));
 await waitFor(()=>expect(client.readBookingPaymentSummary).toHaveBeenCalledTimes(2));
 await waitFor(()=>expect(screen.queryByRole('region',{name:'Saved payment summary'})).toBeNull());
});

it('suppresses an old payment summary response when switching businesses',async()=>{
 let respond!:(summary:BookingPaymentSummary)=>void;
 const client={
  bookingDetail:vi.fn(async(tenantId:string)=>({...fixture('PAYMENT_FIXTURE'),tenantId})),
  authContextRevision:()=>1,
  readBookingPaymentSummary:vi.fn((tenantId:string)=>tenantId===tenant
   ? new Promise<BookingPaymentSummary>(resolve=>{respond=resolve;})
   : Promise.resolve(summaryFixture(other,'New business service'))),
 };
 const page=(tenantId:string)=><MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenantId} bookingId={booking} services={[]} canReadPaymentSummary/></MemoryRouter>;
 const mounted=render(page(tenant));
 await waitFor(()=>expect(client.readBookingPaymentSummary).toHaveBeenCalledTimes(1));
 mounted.rerender(page(other));
 await screen.findByText('New business service · Quantity 1 · $125.00 per unit');
 await act(async()=>respond(summaryFixture(tenant,'Previous business service')));
 expect(screen.queryByText(/Previous business service/)).toBeNull();
 expect(screen.getByText('New business service · Quantity 1 · $125.00 per unit')).toBeTruthy();
});

it('requires affirmative cancellation and reloads the recorded booking without changing payment',async()=>{
 const confirm=vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValue(true);
 try{
  const detail=fixture('CANCELLATION_FIXTURE');
  let resolve!:()=>void;
  const pending=new Promise<void>(done=>{resolve=done;});
  const bookingDetail=vi.fn().mockResolvedValueOnce(detail).mockResolvedValue({...detail,state:'cancelled'});
  const cancelOwnerBooking=vi.fn(()=>pending);
  const client={bookingDetail,cancelOwnerBooking,readBookingCancellation:vi.fn(async()=>({tenantId:tenant,bookingId:booking,state:'confirmed',cancellation:{expectedState:'confirmed' as const}}))};
  render(<MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenant} bookingId={booking} services={[]}/></MemoryRouter>);
  const cancel=await screen.findByRole('button',{name:'Cancel booking'});
  fireEvent.click(cancel);
  expect(cancelOwnerBooking).not.toHaveBeenCalled();
  fireEvent.click(cancel);
  fireEvent.click(cancel);
  fireEvent.click(screen.getByRole('button',{name:'Refresh booking'}));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('Any completed payment stays in place'));
  expect(cancelOwnerBooking).toHaveBeenCalledExactlyOnceWith(tenant,booking,'confirmed');
  expect(bookingDetail).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Cancelling booking…')).toBeTruthy();
  await act(async()=>resolve());
  expect(await screen.findByText('Status: cancelled')).toBeTruthy();
  expect(screen.getByText('succeeded')).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Cancel booking'})).toBeNull();
  expect(bookingDetail).toHaveBeenCalledTimes(2);
 }finally{confirm.mockRestore();}
});

it('withholds cancellation for omitted or mismatched server eligibility',async()=>{
 for(const capability of [
  {tenantId:tenant,bookingId:booking,state:'confirmed'},
  {tenantId:other,bookingId:booking,state:'confirmed',cancellation:{expectedState:'confirmed' as const}},
 ]){
  const client={bookingDetail:vi.fn(async()=>fixture('UNAVAILABLE_CANCELLATION')),cancelOwnerBooking:vi.fn(),readBookingCancellation:vi.fn(async()=>capability)};
  const mounted=render(<MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenant} bookingId={booking} services={[]}/></MemoryRouter>);
  await waitFor(()=>expect(client.readBookingCancellation).toHaveBeenCalledExactlyOnceWith(tenant,booking,expect.any(AbortSignal)));
  expect(screen.queryByRole('button',{name:'Cancel booking'})).toBeNull();
  expect(client.cancelOwnerBooking).not.toHaveBeenCalled();
  mounted.unmount();
 }
});

it('requires a fresh booking read after an unverified cancellation response',async()=>{
 const confirm=vi.spyOn(window,'confirm').mockReturnValue(true);
 try{
  const detail=fixture('UNVERIFIED_CANCELLATION');
  const client={
   bookingDetail:vi.fn().mockResolvedValueOnce(detail).mockResolvedValue({...detail,state:'cancelled'}),
   readBookingCancellation:vi.fn(async()=>({tenantId:tenant,bookingId:booking,state:'confirmed',cancellation:{expectedState:'confirmed' as const}})),
   cancelOwnerBooking:vi.fn(async()=>{throw Error('PRIVATE_TRANSPORT_ERROR');}),
  };
  render(<MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenant} bookingId={booking} services={[]}/></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button',{name:'Cancel booking'}));
  expect(await screen.findByText('Cancellation could not be verified. Refresh the booking to check its current status.')).toBeTruthy();
  expect(screen.getByText('Status: confirmed')).toBeTruthy();
  expect(screen.queryByText('PRIVATE_TRANSPORT_ERROR')).toBeNull();
  expect(screen.queryByRole('button',{name:'Cancel booking'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Refresh booking'}));
  expect(await screen.findByText('Status: cancelled')).toBeTruthy();
  expect(client.cancelOwnerBooking).toHaveBeenCalledTimes(1);
 }finally{confirm.mockRestore();}
});

it('ignores a completed cancellation response after the selected business changes',async()=>{
 const confirm=vi.spyOn(window,'confirm').mockReturnValue(true);
 try{
  let resolve!:()=>void;
  const client={
   bookingDetail:vi.fn(async(tenantId:string)=>tenantId===tenant?fixture('ORIGINAL_CANCELLATION'):{...fixture('CURRENT_BOOKING'),tenantId:other}),
   readBookingCancellation:vi.fn(async(tenantId:string)=>({tenantId,bookingId:booking,state:'confirmed',...(tenantId===tenant?{cancellation:{expectedState:'confirmed' as const}}:{})})),
   cancelOwnerBooking:vi.fn(()=>new Promise<void>(done=>{resolve=done;})),
  };
  const page=(tenantId:string)=><MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenantId} bookingId={booking} services={[]}/></MemoryRouter>;
  const mounted=render(page(tenant));
  fireEvent.click(await screen.findByRole('button',{name:'Cancel booking'}));
  mounted.rerender(page(other));
  await screen.findByRole('heading',{name:'Booking CURRENT_BOOKING'});
  await act(async()=>resolve());
  expect(screen.getByRole('heading',{name:'Booking CURRENT_BOOKING'})).toBeTruthy();
  expect(screen.queryByText('Cancelling booking…')).toBeNull();
  expect(client.bookingDetail).toHaveBeenCalledTimes(2);
  expect(client.cancelOwnerBooking).toHaveBeenCalledExactlyOnceWith(tenant,booking,'confirmed');
 }finally{confirm.mockRestore();}
});

it('clears the old record and recovers when cancellation signs out an expired session',async()=>{
 const confirm=vi.spyOn(window,'confirm').mockReturnValue(true);
 try{
  let auth=0;
  let expire!:()=>void;
  const client={
   authContextRevision:()=>auth,
   bookingDetail:vi.fn().mockResolvedValueOnce(fixture('EXPIRED_SESSION_BOOKING')).mockRejectedValue(new Error('Sign in again')),
   readBookingCancellation:vi.fn(async()=>({tenantId:tenant,bookingId:booking,state:'confirmed',cancellation:{expectedState:'confirmed' as const}})),
   cancelOwnerBooking:vi.fn(()=>new Promise<void>((_resolve,reject)=>{
    expire=()=>{auth+=1;reject(Object.assign(Error('Sign in again'),{code:'UNAUTHENTICATED'}));};
   })),
  };
  render(<MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenant} bookingId={booking} services={[]}/></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button',{name:'Cancel booking'}));
  expect(await screen.findByText('Cancelling booking…')).toBeTruthy();
  await act(async()=>expire());
  expect(await screen.findByText(/Booking details could not be loaded/)).toBeTruthy();
  expect(screen.queryByRole('heading',{name:'Booking EXPIRED_SESSION_BOOKING'})).toBeNull();
  expect(screen.queryByText('Cancelling booking…')).toBeNull();
  expect(screen.getByRole('button',{name:'Refresh booking'}).hasAttribute('disabled')).toBe(false);
  expect(client.cancelOwnerBooking).toHaveBeenCalledTimes(1);
 }finally{confirm.mockRestore();}
});

it.each(['client','tenant','booking'] as const)('withholds the previous customer before passive effects when %s context changes',async change=>{
 const observations:string[]=[];
 const first:Client={bookingDetail:vi.fn(async()=>fixture('STAGING_PRIVATE_CUSTOMER_A'))};
 const second:Client={bookingDetail:vi.fn(()=>new Promise<ConnectedBookingDetail|null>(()=>{}))};
 const mounted=render(view(first,observations));await screen.findByText('STAGING_PRIVATE_CUSTOMER_A');
 observations.length=0;
 mounted.rerender(view(change==='client'?second:first,observations,change==='tenant'?other:tenant,change==='booking'?other:booking));
 expect(observations).toHaveLength(1);
 expect(observations[0]).not.toContain('STAGING_PRIVATE_CUSTOMER_A');
 expect(observations[0]).toContain('Loading booking');
});

it('does not carry a failed old client read into a replacement client context',async()=>{
 const observations:string[]=[];
 const first:Client={bookingDetail:vi.fn(async()=>{throw Error('PRIVATE_PROVIDER_FAILURE');})};
 const second:Client={bookingDetail:vi.fn(()=>new Promise<ConnectedBookingDetail|null>(()=>{}))};
 const mounted=render(view(first,observations));await screen.findByRole('alert');
 expect(document.body.textContent).not.toContain('PRIVATE_PROVIDER_FAILURE');observations.length=0;
 mounted.rerender(view(second,observations));
 expect(observations[0]).not.toContain('Booking details could not be loaded');
 expect(observations[0]).toContain('Loading booking');
});

it('drops a late old-client receipt while showing the new verified record',async()=>{
 let finish!:(data:ConnectedBookingDetail)=>void;
 const observations:string[]=[];
 const first:Client={bookingDetail:vi.fn(()=>new Promise<ConnectedBookingDetail>(resolve=>finish=resolve))};
 const second:Client={bookingDetail:vi.fn(async()=>fixture('STAGING_CURRENT_CUSTOMER_B'))};
 const mounted=render(view(first,observations));await waitFor(()=>expect(finish).toBeTypeOf('function'));
 mounted.rerender(view(second,observations));await screen.findByText('STAGING_CURRENT_CUSTOMER_B');
 finish(fixture('STAGING_PRIVATE_CUSTOMER_A'));
 await waitFor(()=>expect(screen.queryByText('STAGING_PRIVATE_CUSTOMER_A')).toBeNull());
 expect(screen.getByText('STAGING_CURRENT_CUSTOMER_B')).toBeVisible();
 expect(screen.getByText('STAGING TEST — simulated payment')).toBeVisible();
});
it('integrates confirmation receipt records only into a verified booking and keeps refresh explicit',async()=>{
 const readConfirmationReceiptStatus=vi.fn(async()=>({schemaVersion:1 as const,tenantId:tenant,bookingId:booking,channels:[{channel:'email' as const,receiptRecorded:true},{channel:'sms' as const,receiptRecorded:false}] as [{channel:'email';receiptRecorded:boolean},{channel:'sms';receiptRecorded:boolean}]}));
 const client={bookingDetail:vi.fn(async()=>fixture('STAGING_BOUND_BOOKING')),authContextRevision:vi.fn(()=>0),readConfirmationReceiptStatus};
 render(<MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenant} bookingId={booking} services={[]}/></MemoryRouter>);await screen.findByText('STAGING_BOUND_BOOKING');expect(screen.getByRole('region',{name:'Confirmation receipt records'})).toBeTruthy();expect(readConfirmationReceiptStatus).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'Refresh confirmation receipts'}));await screen.findByRole('table');expect(readConfirmationReceiptStatus).toHaveBeenCalledWith(tenant,booking,{signal:expect.any(AbortSignal)});expect(screen.getByText('Successful-send receipt recorded')).toBeTruthy();expect(screen.getByText('No successful-send receipt recorded')).toBeTruthy();
});
it('does not expose a receipt refresh for an unavailable booking',async()=>{
 const readConfirmationReceiptStatus=vi.fn();render(<MemoryRouter><ConnectedBookingRecord client={{bookingDetail:vi.fn(async()=>null),authContextRevision:vi.fn(()=>0),readConfirmationReceiptStatus}} tenantId={tenant} bookingId={booking} services={[]}/></MemoryRouter>);await screen.findByText('No booking is available for this business and reference.');expect(screen.queryByRole('region',{name:'Confirmation receipt records'})).toBeNull();expect(readConfirmationReceiptStatus).not.toHaveBeenCalled();
});
it('withholds the prior private booking before passive effects after same-client authentication changes',async()=>{
 let auth=0,observed='';const client={bookingDetail:vi.fn(async()=>fixture('STAGING_PREVIOUS_ACCOUNT')),authContextRevision:vi.fn(()=>auth)};
 function Observer(){useLayoutEffect(()=>{observed=document.body.textContent??'';});return <ConnectedBookingRecord client={client} tenantId={tenant} bookingId={booking} services={[]}/>;}
 const view=render(<MemoryRouter><Observer/></MemoryRouter>);await screen.findByText('STAGING_PREVIOUS_ACCOUNT');vi.mocked(client.bookingDetail).mockImplementation(()=>new Promise(()=>{}));auth++;
 view.rerender(<MemoryRouter><Observer/></MemoryRouter>);expect(observed).not.toContain('STAGING_PREVIOUS_ACCOUNT');expect(observed).toContain('Loading booking');expect(screen.queryByRole('region',{name:'Confirmation receipt records'})).toBeNull();
});

it('describes saved initial and changed statuses with readable labels and the saved reason',async()=>{
 const detail=fixture('Readable activity');detail.history=[
  {from:null,to:'draft',reason:null,at:'2026-10-04T18:00:00Z'},
  {from:'draft',to:'pending_payment',reason:'Customer requested a later appointment.',at:'2026-10-04T18:01:00Z'},
  {from:'pending_payment',to:'confirmed',reason:null,at:'2026-10-04T18:02:00Z'}
 ];
 render(view({bookingDetail:vi.fn(async()=>detail)},[]));
 const list=await screen.findByRole('list');const entries=within(list).getAllByRole('listitem');
 expect(entries).toHaveLength(3);
 expect(entries[0]).toHaveTextContent('Status set to Draft. Recorded');
 expect(entries[1]).toHaveTextContent('Status changed from Draft to Pending payment. Recorded');
 expect(entries[1]).toHaveTextContent('Saved reason: Customer requested a later appointment.');
 expect(entries[2]).toHaveTextContent('Status changed from Pending payment to Confirmed. Recorded');
 expect(within(list).queryAllByText(/Saved reason:/)).toHaveLength(1);
 expect(list.textContent).not.toMatch(/[\uFFFD\u001A]/);
});
it('explains an empty saved status history without implying a missing booking or payment',async()=>{
 render(view({bookingDetail:vi.fn(async()=>fixture('No saved changes'))},[]));
 expect(await screen.findByText('No saved status changes are recorded for this booking.')).toBeVisible();
 expect(screen.queryByRole('list')).toBeNull();
 expect(screen.getByText('Status: confirmed')).toBeVisible();
 expect(screen.getByText('Amounts come from the saved booking and payment records. Refund totals and outstanding balances are not available on this page yet.')).toBeVisible();
});
it('keeps long saved private text complete inside an inherited wrapping boundary',async()=>{
 const reference='R'.repeat(200),name='N'.repeat(200),email='e'.repeat(240)+'@example.test',service='S'.repeat(200),reason='A'.repeat(2000);
 const detail=fixture(reference);detail.customer={name,email,phone:'1'.repeat(100)};detail.history=[{from:'confirmed',to:'completed',reason,at:'2026-10-24T18:00:00Z'}];
 render(<MemoryRouter><ConnectedBookingRecord client={{bookingDetail:vi.fn(async()=>detail)}} tenantId={tenant} bookingId={booking} services={[{id:other,tenant_id:tenant,name:service} as Parameters<typeof ConnectedBookingRecord>[0]['services'][number]]}/></MemoryRouter>);
 const heading=await screen.findByRole('heading',{name:`Booking ${reference}`});const boundary=heading.closest('section');
 expect(boundary).toHaveStyle({minWidth:'0',maxWidth:'100%',overflowWrap:'anywhere'});
 for(const value of [name,email,service,'1'.repeat(100)])expect(screen.getByText(value)).toBeVisible();
 expect(screen.getByText(`Saved reason: ${reason}`)).toBeVisible();
 expect(heading.textContent).toBe(`Booking ${reference}`);
 expect(boundary?.style.textOverflow).toBe('');expect(boundary?.style.overflow).toBe('');expect(boundary?.style.whiteSpace).toBe('');
});

it('shows individual persisted selection choices and quantities without inferring current catalog labels',async()=>{
 const detail=fixture('Saved selection');detail.selection={serviceId:other,answers:{package:{choiceIds:['interior_saved']},vehicle:{choiceIds:['sedan_saved','long_vehicle_reference']},quantity:{quantity:0},empty:{choiceIds:[]}},addonIds:['saved_addon'],rentalPeriods:3};
 render(view({bookingDetail:vi.fn(async()=>detail)},[]));await screen.findByText('Saved selection');
 for(const key of ['package','vehicle','quantity','empty'])expect(screen.getByText(key,{selector:'dt'})).toBeVisible();
 for(const choice of ['interior_saved','sedan_saved','long_vehicle_reference'])expect(screen.getByText(choice,{selector:'li'})).toBeVisible();
 expect(screen.getByText('Quantity: 0')).toBeVisible();expect(screen.getByText('No choice references recorded.')).toBeVisible();
 expect(screen.getByText(/historical question and choice labels and separate customer-form answers are not available here/)).toBeVisible();
 expect(screen.getByText('["saved_addon"]')).toBeVisible();expect(screen.getByText('rentalPeriods',{selector:'dt'}).nextElementSibling).toHaveTextContent('3');
 expect(screen.queryByText(JSON.stringify(detail.selection.answers))).toBeNull();
});
it.each([undefined,{}])('explains absent or empty selection answers without inventing a submitted form',async answers=>{
 const detail=fixture('No selection answers');if(answers!==undefined)detail.selection.answers=answers;
 render(view({bookingDetail:vi.fn(async()=>detail)},[]));expect(await screen.findByText('No selection answers are recorded for this booking.')).toBeVisible();
 expect(screen.getByText(/separate customer-form answers are not available here/)).toBeVisible();
});
it('retains unfamiliar saved answer shapes and fields without silently normalizing or dropping them',async()=>{
 const detail=fixture('Unfamiliar answers');detail.selection.answers={extended:{choiceIds:['saved'],extra:'PRIVATE_SAVED_VALUE'},invalid:{quantity:-2},primitive:false};
 render(view({bookingDetail:vi.fn(async()=>detail)},[]));await screen.findByText('Unfamiliar answers');
 expect(screen.getByText('{"choiceIds":["saved"],"extra":"PRIVATE_SAVED_VALUE"}')).toBeVisible();
 expect(screen.getByText('{"quantity":-2}')).toBeVisible();expect(screen.getByText('false')).toBeVisible();
 expect(screen.queryByText('Quantity: -2')).toBeNull();
});
it('withholds private saved answers before effects on authentication change and rejects late old-context data',async()=>{
 let auth=0,observed='',finish!:(data:ConnectedBookingDetail)=>void;
 const old=fixture('Previous answers');old.selection.answers={access:{choiceIds:['PRIVATE_ACCESS_REFERENCE']}};
 const client={bookingDetail:vi.fn(async()=>old),authContextRevision:vi.fn(()=>auth)};
 function Observer(){useLayoutEffect(()=>{observed=document.body.textContent??'';});return <ConnectedBookingRecord client={client} tenantId={tenant} bookingId={booking} services={[]}/>;}
 const mounted=render(<MemoryRouter><Observer/></MemoryRouter>);await screen.findByText('PRIVATE_ACCESS_REFERENCE');
 client.bookingDetail.mockImplementation(()=>new Promise(resolve=>finish=resolve));auth++;
 mounted.rerender(<MemoryRouter><Observer/></MemoryRouter>);expect(observed).not.toContain('PRIVATE_ACCESS_REFERENCE');expect(observed).toContain('Loading booking');
 client.bookingDetail.mockImplementation(async()=>fixture('Current answers'));auth++;
 mounted.rerender(<MemoryRouter><Observer/></MemoryRouter>);await screen.findByText('Current answers');finish(old);
 await waitFor(()=>expect(screen.queryByText('PRIVATE_ACCESS_REFERENCE')).toBeNull());
});

it('renders saved answer text as text without activating markup',async()=>{
 const unsafe='<img src=x onerror="PRIVATE_CANARY">',key='<script>PRIVATE_KEY</script>';
 const detail=fixture('Escaped answers');detail.selection.answers={[key]:{choiceIds:[unsafe]},extended:{extra:'<svg onload="PRIVATE_EXTRA">'}};
 render(view({bookingDetail:vi.fn(async()=>detail)},[]));
 expect(await screen.findByText(unsafe,{selector:'li'})).toBeVisible();expect(screen.getByText(key,{selector:'dt'})).toBeVisible();
 expect(document.querySelector('img,script,svg')).toBeNull();expect(screen.getByText(JSON.stringify({extra:'<svg onload="PRIVATE_EXTRA">'}))).toBeVisible();
});
it.each(['tenant','booking'] as const)('hides saved answer references immediately on %s replacement',async context=>{
 const old=fixture('Old selection');old.selection.answers={access:{choiceIds:['PRIVATE_SAVED_ACCESS']}};
 const client:Client={bookingDetail:vi.fn(async()=>old)};const observations:string[]=[];
 const mounted=render(view(client,observations));await screen.findByText('PRIVATE_SAVED_ACCESS');observations.length=0;
 vi.mocked(client.bookingDetail).mockImplementation(()=>new Promise(()=>{}));
 mounted.rerender(view(client,observations,context==='tenant'?other:tenant,context==='booking'?other:booking));
 expect(observations[0]).not.toContain('PRIVATE_SAVED_ACCESS');expect(observations[0]).toContain('Loading booking');
});

it('offers recipient-only email and saved-number call links without automatic external requests',async()=>{
 const detail=fixture('Saved contact');detail.customer={name:'Saved customer',email:'Owner+appointment@example.test',phone:'+1 (206) 555-0100'};
 const fetchSpy=vi.spyOn(globalThis,'fetch');
 try{
  const bookingDetail=vi.fn(async()=>detail);render(view({bookingDetail},[]));
  const email=await screen.findByRole('link',{name:'Email saved customer'}),phone=screen.getByRole('link',{name:'Call saved customer'});
  expect(email).toHaveAttribute('href','mailto:Owner%2Bappointment%40example.test');expect(email).toHaveTextContent(detail.customer.email);
  expect(email.getAttribute('href')).not.toContain('?');expect(phone).toHaveAttribute('href','tel:+12065550100');expect(phone).toHaveTextContent(detail.customer.phone!);
  expect(fetchSpy).not.toHaveBeenCalled();expect(bookingDetail).toHaveBeenCalledTimes(1);
 }finally{fetchSpy.mockRestore();}
});
it('does not invent contact actions for an absent customer or phone',async()=>{
 const detail=fixture('Missing contact');detail.customer!.phone=null;
 const mounted=render(view({bookingDetail:vi.fn(async()=>detail)},[]));await screen.findByText('Missing contact');
 expect(screen.queryByRole('link',{name:'Call saved customer'})).toBeNull();expect(screen.getAllByText('Not provided').length).toBeGreaterThan(0);
 const missing=fixture('No contact');missing.customer=null;mounted.rerender(view({bookingDetail:vi.fn(async()=>missing)},[]));
 await screen.findByText('No customer record is linked.');expect(screen.queryByRole('link',{name:'Email saved customer'})).toBeNull();expect(screen.queryByRole('link',{name:'Call saved customer'})).toBeNull();
});
it.each([
 ['victim@example.test\r\nBcc:other@example.test','+12065550100\n'],
 ['victim@example.test?bcc=other@example.test','tel:+12065550100'],
 ['victim%0d%0a@example.test','+12065550100;ext=123'],
 ['javascript:alert(1)','+12065550100?recipient=other'],
 ['a..b@example.test','123'],
 ['<img src=x onerror=alert(1)>','<svg onload=alert(1)>'],
 ['user@-example.test','++12065550100'],
 ['user@example..test','(206 555-0100'],
 ['user@example.test\n','12065550100\r'],
 ['u'.repeat(65)+'@example.test','1'.repeat(16)]
])('keeps unsupported or unsafe saved contacts as escaped text without actions (%#)',async(email,phone)=>{
 const detail=fixture('Unsafe contact');detail.customer={name:'Customer',email,phone};
 render(view({bookingDetail:vi.fn(async()=>detail)},[]));await screen.findByText('Customer',{selector:'dd'});
 expect(screen.queryByRole('link',{name:'Email saved customer'})).toBeNull();expect(screen.queryByRole('link',{name:'Call saved customer'})).toBeNull();
 const labels=screen.getAllByText(/Email|Phone/,{selector:'dt'});
 expect(labels.find(label=>label.textContent==='Email')?.nextElementSibling?.textContent).toBe(email);
 expect(labels.find(label=>label.textContent==='Phone')?.nextElementSibling?.textContent).toBe(phone);
 expect(document.querySelector('img,svg,script')).toBeNull();
});
it.each(['tenant','booking','auth'] as const)('withholds old saved contact links before effects on %s change',async context=>{
 let auth=0,observed='';const detail=fixture('PRIVATE_CONTACT');detail.customer!.phone='+12065550100';
 const client={bookingDetail:vi.fn(async()=>detail),authContextRevision:vi.fn(()=>auth)};
 function Observer({tenantId,bookingId}:{tenantId:string;bookingId:string}){useLayoutEffect(()=>{observed=document.body.innerHTML;});return <ConnectedBookingRecord client={client} tenantId={tenantId} bookingId={bookingId} services={[]}/>;}
 const mounted=render(<MemoryRouter><Observer tenantId={tenant} bookingId={booking}/></MemoryRouter>);await screen.findByRole('link',{name:'Call saved customer'});
 client.bookingDetail.mockImplementation(()=>new Promise(()=>{}));if(context==='auth')auth++;
 mounted.rerender(<MemoryRouter><Observer tenantId={context==='tenant'?other:tenant} bookingId={context==='booking'?other:booking}/></MemoryRouter>);
 expect(observed).not.toContain('PRIVATE_CONTACT');expect(observed).not.toContain('mailto:');expect(observed).not.toContain('tel:');expect(observed).toContain('Loading booking');
});

it('explicitly refreshes a saved booking, hides old private data and suppresses duplicate reads',async()=>{
 let finish!:(data:ConnectedBookingDetail)=>void;
 const bookingDetail=vi.fn().mockResolvedValueOnce(fixture('BEFORE_REFRESH')).mockImplementationOnce(()=>new Promise<ConnectedBookingDetail>(resolve=>finish=resolve));
 render(view({bookingDetail},[]));await screen.findByText('BEFORE_REFRESH');
 const button=screen.getByRole('button',{name:'Refresh booking'});fireEvent.click(button);fireEvent.click(button);
 expect(screen.queryByText('BEFORE_REFRESH')).toBeNull();expect(button).toBeDisabled();
 await waitFor(()=>expect(bookingDetail).toHaveBeenCalledTimes(2));
 const updated=fixture('AFTER_REFRESH');updated.state='completed';finish(updated);
 await screen.findByText('AFTER_REFRESH');expect(screen.getByText('Status: completed')).toBeVisible();
 expect(button).toBeEnabled();expect(bookingDetail.mock.calls).toEqual([[tenant,booking],[tenant,booking]]);
});
it('allows explicit rechecking of a missing booking and removes an old record on refresh failure',async()=>{
 const bookingDetail=vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(fixture('RECOVERED_BOOKING')).mockRejectedValueOnce(Error('PRIVATE_REFRESH_ERROR'));
 render(view({bookingDetail},[]));await screen.findByText('No booking is available for this business and reference.');
 fireEvent.click(screen.getByRole('button',{name:'Refresh booking'}));await screen.findByText('RECOVERED_BOOKING');
 fireEvent.click(screen.getByRole('button',{name:'Refresh booking'}));await screen.findByRole('alert');
 expect(screen.queryByText('RECOVERED_BOOKING')).toBeNull();expect(document.body.textContent).not.toContain('PRIVATE_REFRESH_ERROR');
 expect(bookingDetail).toHaveBeenCalledTimes(3);
});
it('offers Retry when a booking read stalls and keeps its late reply from replacing the retry result',async()=>{
 vi.useFakeTimers();
 try{
  let finishStalled!:(data:ConnectedBookingDetail)=>void;
  let finishRetry!:(data:ConnectedBookingDetail)=>void;
  const bookingDetail=vi.fn()
   .mockImplementationOnce(()=>new Promise<ConnectedBookingDetail>(resolve=>finishStalled=resolve))
   .mockImplementationOnce(()=>new Promise<ConnectedBookingDetail>(resolve=>finishRetry=resolve));
  render(view({bookingDetail},[]));
  const refresh=screen.getByRole('button',{name:'Refresh booking'});
  await act(async()=>{await vi.advanceTimersByTimeAsync(14_999);});
  expect(screen.getByRole('status')).toHaveTextContent('Loading booking');
  expect(refresh).toBeDisabled();

  await act(async()=>{await vi.advanceTimersByTimeAsync(1);});
  const alert=screen.getByRole('alert');
  expect(alert).toHaveTextContent('Booking details took too long to load');
  const retry=within(alert).getByRole('button',{name:'Retry'});
  fireEvent.click(retry);
  expect(refresh).toBeDisabled();
  expect(bookingDetail.mock.calls).toEqual([[tenant,booking],[tenant,booking]]);

  await act(async()=>{finishRetry(fixture('CURRENT_BOOKING'));});
  expect(screen.getByText('CURRENT_BOOKING')).toBeVisible();
  expect(screen.queryByRole('button',{name:/refund/i})).toBeNull();
  expect(refresh).toBeEnabled();
  await act(async()=>{finishStalled(fixture('LATE_STALLED_BOOKING'));});
  expect(screen.queryByText('LATE_STALLED_BOOKING')).toBeNull();
  expect(screen.getByText('CURRENT_BOOKING')).toBeVisible();
 }finally{vi.useRealTimers();}
});
it('does not restore a booking from a late refresh after switching business',async()=>{
 let finish!:(data:ConnectedBookingDetail)=>void;
 const bookingDetail=vi.fn().mockResolvedValueOnce(fixture('ORIGINAL_BOOKING')).mockImplementationOnce(()=>new Promise<ConnectedBookingDetail>(resolve=>finish=resolve)).mockResolvedValueOnce({...fixture('CURRENT_BUSINESS'),tenantId:other});
 const client={bookingDetail};const mounted=render(view(client,[]));await screen.findByText('ORIGINAL_BOOKING');
 fireEvent.click(screen.getByRole('button',{name:'Refresh booking'}));await waitFor(()=>expect(bookingDetail).toHaveBeenCalledTimes(2));
 mounted.rerender(view(client,[],other));await screen.findByText('CURRENT_BUSINESS');finish(fixture('LATE_PRIVATE_BOOKING'));
 await waitFor(()=>expect(screen.queryByText('LATE_PRIVATE_BOOKING')).toBeNull());expect(screen.getByText('CURRENT_BUSINESS')).toBeVisible();
});

it.each(['mobile','shop'] as const)('uses the owner-verified %s location rather than inferring it from a generic address',async mode=>{
 const detail=detailingFixture('DETAIL_LOCATION');
 const address={line1:'42 Example Road',line2:'Suite 8',city:'Austin',region:'TX',postalCode:'78701',country:'US'};
 if(mode==='mobile')detail.address={line1:'Older display-only address'};
 const readBookingDetailingLocation=vi.fn(async()=>({
  tenantId:tenant,bookingId:booking,location:mode==='mobile'
   ?{mode:'mobile' as const,serviceId:other,address}
   :{mode:'shop' as const,serviceId:other,address:null},
 }));
 const client={bookingDetail:vi.fn(async()=>detail),authContextRevision:()=>1,readBookingDetailingLocation};
 render(<MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenant} bookingId={booking}
  services={[]} canReadPaymentSummary/></MemoryRouter>);
 if(mode==='mobile'){
  await screen.findByText('Mobile service');
  expect(screen.getByText('42 Example Road')).toBeVisible();
  expect(screen.getByText('42 Example Road').closest('address')).toHaveStyle({overflowWrap:'anywhere'});
  expect(screen.getByText('Suite 8')).toBeVisible();
  expect(screen.getByText('Austin, TX 78701')).toBeVisible();
  expect(screen.getByText('US')).toBeVisible();
  expect(screen.queryByText('Older display-only address')).toBeNull();
 }else{
  await screen.findByText('Shop appointment');
  expect(screen.getByText('The service takes place at the shop.')).toBeVisible();
  expect(screen.queryByText('No address was provided.')).toBeNull();
 }
 expect(readBookingDetailingLocation).toHaveBeenCalledExactlyOnceWith(tenant,booking,expect.any(AbortSignal));
});

it('keeps the authorized generic address and skips the owner projection for non-owner access',async()=>{
 const detail=detailingFixture('STAFF_LOCATION');
 detail.address={line1:'Generic authorized address'};
 const readBookingDetailingLocation=vi.fn();
 const client={bookingDetail:vi.fn(async()=>detail),authContextRevision:()=>1,readBookingDetailingLocation};
 render(<MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenant} bookingId={booking} services={[]}/></MemoryRouter>);
 expect(await screen.findByText('Generic authorized address')).toBeVisible();
 expect(readBookingDetailingLocation).not.toHaveBeenCalled();
});

it('withholds the mutable address for an unverified Detailing location and refreshes when requested',async()=>{
 const detail=detailingFixture('UNVERIFIED_DETAIL_LOCATION');
 detail.address={line1:'Unverified private address'};
 const readBookingDetailingLocation=vi.fn()
  .mockResolvedValueOnce({tenantId:tenant,bookingId:booking,location:{mode:'unverified'}})
  .mockResolvedValueOnce({tenantId:tenant,bookingId:booking,location:{mode:'shop',serviceId:other,address:null}});
 const client={bookingDetail:vi.fn(async()=>detail),authContextRevision:()=>1,readBookingDetailingLocation};
 render(<MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenant} bookingId={booking}
  services={[]} canReadPaymentSummary/></MemoryRouter>);
 expect(await screen.findByText('The saved Detailing location could not be verified.')).toBeVisible();
 expect(screen.queryByText('Unverified private address')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Refresh booking'}));
 expect(await screen.findByText('Shop appointment')).toBeVisible();
 expect(readBookingDetailingLocation).toHaveBeenCalledTimes(2);
});

it('withholds a late address after switching businesses and refuses a mismatched service identity',async()=>{
 const privateAddress={line1:'Old private address',city:'Austin',region:'TX',postalCode:'78701',country:'US'};
 let completeOld!:(receipt:unknown)=>void;
 const readBookingDetailingLocation=vi.fn()
  .mockImplementationOnce(()=>new Promise(resolve=>{completeOld=resolve;}))
  .mockResolvedValueOnce({tenantId:other,bookingId:booking,location:{mode:'mobile',serviceId:tenant,address:privateAddress}});
 const bookingDetail=vi.fn().mockResolvedValueOnce(detailingFixture('OLD_DETAIL_LOCATION'))
  .mockResolvedValueOnce({...detailingFixture('CURRENT_DETAIL_LOCATION'),tenantId:other});
 const client={bookingDetail,authContextRevision:()=>1,readBookingDetailingLocation};
 const page=(tenantId:string)=><MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenantId} bookingId={booking}
  services={[]} canReadPaymentSummary/></MemoryRouter>;
 const mounted=render(page(tenant));await waitFor(()=>expect(readBookingDetailingLocation).toHaveBeenCalledTimes(1));
 const oldSignal=readBookingDetailingLocation.mock.calls[0]![2] as AbortSignal;
 mounted.rerender(page(other));
 await screen.findByText('The saved Detailing location could not be verified.');
 expect(oldSignal.aborted).toBe(true);
 await act(async()=>{completeOld({tenantId:tenant,bookingId:booking,location:{mode:'mobile',serviceId:other,address:privateAddress}});});
 expect(screen.queryByText('Old private address')).toBeNull();
});


it('keeps an ordinary owner address on screen without starting the Detailing projection',async()=>{
 const detail=fixture('ORDINARY_LOCATION');
 detail.address={line1:'Housekeeping address'};
 const readBookingDetailingLocation=vi.fn();
 const client={bookingDetail:vi.fn(async()=>detail),authContextRevision:()=>1,readBookingDetailingLocation};
 render(<MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenant} bookingId={booking}
  services={[]} canReadPaymentSummary/></MemoryRouter>);
 expect(await screen.findByText('Housekeeping address')).toBeVisible();
 expect(readBookingDetailingLocation).not.toHaveBeenCalled();
 expect(screen.queryByText('Checking saved booking location…')).toBeNull();
});

it('keeps a separately saved address if a plausible Detailing lookup is pending or fails',async()=>{
 const detail=detailingFixture('UNRELATED_SAVED_LOCATION');
 detail.address={line1:'Existing authorized address'};
 let rejectLookup!:(reason:Error)=>void;
 const readBookingDetailingLocation=vi.fn(()=>new Promise<never>((_,reject)=>{rejectLookup=reject;}));
 const client={bookingDetail:vi.fn(async()=>detail),authContextRevision:()=>1,readBookingDetailingLocation};
 render(<MemoryRouter><ConnectedBookingRecord client={client} tenantId={tenant} bookingId={booking}
  services={[]} canReadPaymentSummary/></MemoryRouter>);
 await screen.findByText('Checking saved booking location…');
 expect(screen.getByText('Existing authorized address')).toBeVisible();
 await act(async()=>{rejectLookup(new Error('Temporary read failure'));});
 expect(await screen.findByText('The Detailing location could not be checked. Refresh the booking to try again.')).toBeVisible();
 expect(screen.getByText('Existing authorized address')).toBeVisible();
 expect(screen.queryByText('Mobile service')).toBeNull();
 expect(screen.queryByText('Shop appointment')).toBeNull();
});
