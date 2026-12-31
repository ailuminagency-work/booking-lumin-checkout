import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MemoryRouter,useLocation} from 'react-router-dom';
import {type OperationBooking,type OwnerOperations,type SaveOwnerOperation} from '@lumin/contracts';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {PortalRoutes} from '../components/PortalRoutes';
import {OwnerOperationsPage,type BookingDocumentsClient} from './OwnerOperationsPage';
import type {BookingTestInvoiceClient} from './ConnectedBookingTestInvoice';

afterEach(cleanup);
const id=(n:number)=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const time='2026-12-11T08:00:00.000Z',end='2026-12-12T08:00:00.000Z';
const contact={name:'Synthetic Owner Test',email:'guest@example.test',phone:null};
const money=(amount:number)=>({amount,currency:'USD'});
const booking:OperationBooking={
  id:id(1),reference:'Test 001',revision:6,state:'confirmed',phase:'UPCOMING',actions:['pickup','reschedule','cancel','extend','note'],
  customerId:id(2),customer:contact,serviceId:id(3),serviceName:'Day rental',mode:'DATE_RANGE_RESOURCE',start:time,end,
  location:'Main office',resourceId:id(4),resourceName:'Blue van',category:'Van',quantity:1,answers:[{label:'Driver',value:'Guest'}],
  pricing:{lines:[],total:money(15000),tax:money(0),subtotal:money(15000),deposit:money(0)},paymentState:'succeeded',paid:15000,
  provider:'test',paymentId:id(5),quoteId:id(6),versionId:id(7),pickupAt:null,returnAt:null,startOdometer:null,endOdometer:null,
  odometer:123,maintenanceAt:null,maintenanceDue:false,turnaroundUntil:null,periods:1,periodMinutes:1440,maxPeriods:4,
  history:[{action:'confirmed',at:time,note:null}],
};
const snapshot:OwnerOperations={tenantId:id(9),timezone:'America/New_York',now:time,bookings:[booking],leads:[],
  customers:[{...contact,id:booking.customerId}],services:[{id:booking.serviceId,name:booking.serviceName,active:true,website:null}],receipt:null};
const option={start:time,end,resourceId:id(8),resourceName:'Other van',occupiedStart:time,occupiedEnd:end};
const preview={tenantId:snapshot.tenantId,bookingId:booking.id,revision:6,options:[option],currency:'USD',due:0,issue:null};
const lead:OwnerOperations['leads'][number]={...contact,id:id(10),revision:0,state:'NEW',createdAt:time,serviceId:booking.serviceId,
  requestedDate:null,notes:null,bookingId:null,customerId:null};
const earlier={id:id(40),reference:'Pre-existing booking',state:'confirmed' as const,start:'2026-12-11T02:00:00.000Z',end};
const button=(name:string)=>screen.getByRole('button',{name});
const set=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name),{target:{value}});
function start(path='/bookings/'+booking.id,data=snapshot,documents?:BookingDocumentsClient,testInvoices?:BookingTestInvoiceClient){
  const readOwnerOperations=vi.fn().mockResolvedValue(data);
  const saveOwnerOperation=vi.fn().mockRejectedValue(new SettingsError('unknown'));
  const previewOwnerMove=vi.fn().mockResolvedValue(preview);
  const client={readOwnerOperations,saveOwnerOperation,previewOwnerMove} as unknown as RuntimeClient['settings'];
  function Routes(){
    const {pathname}=useLocation();
    return <PortalRoutes mode="connected" bookings={<p>Previous requests</p>} operations={
      <OwnerOperationsPage key={pathname} client={client} tenantId={snapshot.tenantId} documents={documents} testInvoices={testInvoices} legacy={<p>Previous booking</p>}/>}/>;
  }
  render(<MemoryRouter initialEntries={[path]}><Routes/></MemoryRouter>);
  return {readOwnerOperations,saveOwnerOperation,previewOwnerMove};
}

it('only reads the selected booking receipts on demand, without issuing or sending anything',async()=>{
  const payment=vi.fn().mockResolvedValue({tenantId:snapshot.tenantId,bookingId:booking.id,status:'available',
    pricing:{lines:[{label:'Van rental',amount:money(15000),quantity:1}],subtotal:money(15000),tax:money(0),total:money(15000)},
    payment:{state:'succeeded',amount:money(15000),simulated:true}});
  const status=vi.fn().mockResolvedValue({tenantId:snapshot.tenantId,bookingId:booking.id,
    emailReceiptRecorded:false,smsReceiptRecorded:false});
  const download=vi.fn();
  const {saveOwnerOperation}=start(undefined,snapshot,{authContextRevision:()=>7,readBookingPaymentSummary:payment,
    readConfirmationReceiptStatus:status,readBookingTestReceipt:download});
  const summary=await screen.findByText('Receipts and confirmations');
  expect(payment).not.toHaveBeenCalled();
  fireEvent.click(summary);
  await screen.findByRole('button',{name:'Download test receipt'});
  expect(payment).toHaveBeenCalledWith(snapshot.tenantId,booking.id,expect.any(AbortSignal));
  expect(status).not.toHaveBeenCalled();
  fireEvent.click(button('Refresh confirmation receipts'));
  await waitFor(()=>expect(status).toHaveBeenCalledWith(snapshot.tenantId,booking.id,expect.objectContaining({signal:expect.any(AbortSignal)})));
  expect(download).not.toHaveBeenCalled();
  expect(saveOwnerOperation).not.toHaveBeenCalled();
});

it('does not show booking receipts without the owner document permission',async()=>{
  start();
  await screen.findByTestId('operations-detail');
  expect(screen.queryByText('Receipts and confirmations')).toBeNull();
});

it('makes the existing test invoice available from the canonical booking without issuing it on entry',async()=>{
  const payment=vi.fn().mockResolvedValue({tenantId:snapshot.tenantId,bookingId:booking.id,status:'unavailable'});
  const status=vi.fn();
  const invoice=vi.fn().mockResolvedValue({status:'eligible',tenantId:snapshot.tenantId,bookingId:booking.id});
  const issue=vi.fn();
  start(undefined,snapshot,{authContextRevision:()=>7,readBookingPaymentSummary:payment,
    readConfirmationReceiptStatus:status,readBookingTestReceipt:vi.fn()},
    {authContextRevision:()=>7,readBookingTestInvoice:invoice,issueBookingTestInvoice:issue});
  const summary=await screen.findByText('Receipts and confirmations');
  expect(invoice).not.toHaveBeenCalled();
  fireEvent.click(summary);
  expect(await screen.findByRole('button',{name:'Issue test invoice'})).toBeVisible();
  expect(invoice).toHaveBeenCalledWith(snapshot.tenantId,booking.id,expect.any(AbortSignal));
  expect(issue).not.toHaveBeenCalled();
});

describe('Owner operations',()=>{
  it('shows line totals and unit prices while leaving the payment snapshot unchanged',async()=>{
    const pricing={...booking.pricing,lines:[
      {code:'rental',label:'Rental days',quantity:3,amount:money(4500)},
      {code:'addon',label:'Child seat',quantity:1,amount:money(1500)},
    ]};
    start(undefined,{...snapshot,bookings:[{...booking,pricing}]});
    const line=await screen.findByText('Rental days · 3 × USD 45.00');
    expect(line.nextElementSibling).toHaveTextContent('USD 135.00');
    expect(screen.getByText('Child seat').nextElementSibling).toHaveTextContent('USD 15.00');
    expect(screen.getByText('Subtotal').nextElementSibling).toHaveTextContent('USD 150.00');
    expect(screen.getByText('Paid').nextElementSibling).toHaveTextContent('USD 150.00');
  });
  it('keeps overdue active jobs, check-ins and vehicle assignments current until fulfillment ends',async()=>{
    const phases=['IN_USE','IN_SERVICE','DISPATCHED','ARRIVED','CHECKED_IN'] as const;
    const active=phases.map((phase,i)=>({...booking,id:id(22+i),phase,reference:'Current '+phase}));
    start('/customers/'+booking.customerId,{...snapshot,now:'2026-12-13T08:00:00.000Z',
      bookings:[...active,{...booking,state:'completed',phase:'RETURNED'}]});
    const current=(await screen.findByText('Current and upcoming')).nextElementSibling!;
    const past=screen.getByText('Past and cancelled').nextElementSibling!;
    for(const row of active){
      expect(current).toHaveTextContent(row.reference);
      expect(past).not.toHaveTextContent(row.reference);
    }
    expect(past).toHaveTextContent(booking.reference);
  });
  it('sorts earlier and new bookings by scheduled start using customer IDs, with links to the correct records',async()=>{
    const other={...earlier,id:id(42),reference:'Other customer booking'};
    const cancelled={...earlier,id:id(43),reference:'Cancelled booking',state:'cancelled' as const};
    const overlap={...earlier,id:booking.id,reference:'Duplicate projection'};
    start('/customers/'+booking.customerId,{...snapshot,customers:[
      {...contact,id:booking.customerId,earlier:[cancelled,earlier,overlap]},
      {...contact,id:id(44),earlier:[other]},
    ]});
    const current=(await screen.findByText('Current and upcoming')).nextElementSibling!;
    const past=screen.getByText('Past and cancelled').nextElementSibling!;
    expect([...current.querySelectorAll('a')].map(link=>link.textContent)).toEqual([earlier.reference,booking.reference]);
    expect(current).toHaveTextContent(/Dec 10, 2026.*9:00 PM/);
    expect(current).toHaveTextContent('Confirmed');
    expect(past).toHaveTextContent(cancelled.reference);
    expect(past).not.toHaveTextContent(earlier.reference);
    expect(screen.queryByText(other.reference)).toBeNull();
    expect(screen.queryByText(overlap.reference)).toBeNull();
    const link=screen.getByRole('link',{name:earlier.reference});
    expect(link).toHaveAttribute('href','/bookings/'+earlier.id);
    fireEvent.click(link);
    await screen.findByText('Previous booking');
  });
  it('shows earlier-only history, treats the exact end as past and never infers payment or job state',async()=>{
    start('/customers/'+booking.customerId,{...snapshot,bookings:[],customers:[
      {...contact,id:booking.customerId,earlier:[{...earlier,end:snapshot.now},
        {...earlier,id:id(45),reference:'Refunded reservation',state:'refunded'},
        {...earlier,id:id(46),reference:'Completed reservation',state:'completed'}]},
    ]});
    await screen.findByText('No current or upcoming bookings.');
    const past=screen.getByText('Past and cancelled').nextElementSibling!;
    expect(past).toHaveTextContent(earlier.reference);
    expect(past).toHaveTextContent('Refunded reservation');
    expect(past).toHaveTextContent('Completed reservation');
    expect(past).not.toHaveTextContent(/Succeeded|Upcoming|USD/);
    expect(screen.queryByText('No past or cancelled bookings.')).toBeNull();
  });
  it('shows both empty states when no customer bookings exist',async()=>{
    start('/customers/'+booking.customerId,{...snapshot,bookings:[]});
    await screen.findByText('No current or upcoming bookings.');
    expect(screen.getByText('No past or cancelled bookings.')).toBeVisible();
  });
  it('explains prior-vehicle conflicts and flags the next booking during return',async()=>{
    const prior:OperationBooking={...booking,id:id(18),reference:'Earlier booking',phase:'IN_USE',nextReference:booking.reference,
      actions:['return'],pickupAt:time,startOdometer:123};
    start(undefined,{...snapshot,bookings:[{...booking,blockedBy:prior.reference},prior]});
    await screen.findByText(/Pickup is unavailable/);
    expect(screen.queryByText('Record pickup')).toBeNull();
    fireEvent.click(screen.getByRole('link',{name:prior.reference}));
    await screen.findByText(/A late return/);
    fireEvent.click(button('Record return'));
    const panel=screen.getByTestId('operations-action');
    expect(panel).toHaveTextContent(/maintenance could affect booking Test 001/);
    expect(screen.getByRole('link',{name:booking.reference})).toHaveAttribute('href','/bookings/'+booking.id);
  });
  it('preserves an existing vehicle maintenance threshold on pickup and blocks an overdue reading',async()=>{
    const {saveOwnerOperation}=start(undefined,{...snapshot,bookings:[{...booking,maintenanceAt:900}]});
    fireEvent.click(await screen.findByText('Record pickup'));
    expect(screen.queryByLabelText('Maintenance due at (km)')).toBeNull();
    expect(screen.getByTestId('operations-action')).toHaveTextContent('Existing vehicle maintenance threshold · 900 km');
    set('Starting odometer (km)','900');
    fireEvent.click(button('Confirm pickup'));
    expect(screen.getByRole('alert')).toHaveTextContent(/maintenance threshold/);
    expect(saveOwnerOperation).not.toHaveBeenCalled();
    set('Starting odometer (km)','850');
    fireEvent.click(button('Confirm pickup'));
    await screen.findByText(/could not verify the result/);
    expect(saveOwnerOperation).toHaveBeenCalledWith(snapshot.tenantId,expect.objectContaining({
      action:'pickup',odometer:850,maintenanceAt:900,
    }));
  });
  it('filters by business date, opens an authoritative booking and follows the customer history',async()=>{
    const {readOwnerOperations}=start('/bookings');
    await screen.findByText(booking.reference);
    set('Search bookings','VAN');
    set('Scheduled date','2026-12-10');
    expect(screen.queryByText(booking.reference)).toBeNull();
    set('Scheduled date','2026-12-11');
    fireEvent.click(screen.getByText(booking.reference));
    await screen.findByText('Guest');
    expect(screen.queryByText('Record return')).toBeNull();
    fireEvent.click(screen.getByRole('link',{name:contact.name}));
    await screen.findByText('Current and upcoming');
    expect(screen.getByText(booking.reference)).toBeTruthy();
    expect(readOwnerOperations).toHaveBeenCalledTimes(3);
  });
  it.each(['stale','unknown','session','forbidden'] as const)('locks stale controls on %s without retrying the write',async kind=>{
    const {saveOwnerOperation,readOwnerOperations}=start();
    saveOwnerOperation.mockRejectedValue(new SettingsError(kind));
    fireEvent.click(await screen.findByText('Cancel booking'));
    set('Reason','By request');
    fireEvent.click(button('Confirm cancellation'));
    await screen.findByRole('alert');
    expect(screen.queryByText('Cancel booking')).toBeNull();
    expect(screen.queryByText('Saved and verified.')).toBeNull();
    expect(saveOwnerOperation).toHaveBeenCalledWith(snapshot.tenantId,expect.objectContaining({
      action:'cancel',revision:6,bookingId:booking.id,note:'By request',
    }));
    readOwnerOperations.mockResolvedValue({...snapshot,bookings:[{...booking,actions:[],state:'cancelled',phase:'CANCELLED'}]});
    fireEvent.click(button('Reload current records'));
    await screen.findByText('Cancelled · Cancelled');
    expect(screen.getByText('Succeeded · test')).toBeTruthy();
    expect(saveOwnerOperation).toHaveBeenCalledTimes(1);
  });
  it('does not allow a repeated-clock hour to be silently selected or a mismatched receipt to appear saved',async()=>{
    const {saveOwnerOperation}=start();
    saveOwnerOperation.mockResolvedValue({...snapshot,receipt:{action:'pickup',idempotencyKey:id(11),objectId:booking.id,revision:7}});
    fireEvent.click(await screen.findByText('Record pickup'));
    set('Pickup time','2026-11-01T01:15');
    set('Starting odometer (km)','200');
    fireEvent.click(button('Confirm pickup'));
    await screen.findByText(/unambiguous/);
    expect(saveOwnerOperation).not.toHaveBeenCalled();
    set('Pickup time','2026-12-11T03:00');
    fireEvent.click(button('Confirm pickup'));
    await screen.findByText(/could not verify the result/);
    expect(saveOwnerOperation).toHaveBeenCalledWith(snapshot.tenantId,expect.objectContaining({odometer:200,at:time}));
    expect(screen.queryByText('Saved and verified.')).toBeNull();
  });
  it('requires a current move preview, clears it on edit, and blocks additional payment',async()=>{
    const {previewOwnerMove,saveOwnerOperation}=start();
    fireEvent.click(await screen.findByText('Reschedule'));
    fireEvent.click(button('Check availability'));
    fireEvent.click(await screen.findByRole('radio'));
    set('New date','2026-12-14');
    expect(screen.queryByText('Confirm reschedule')).toBeNull();
    previewOwnerMove.mockResolvedValue({...preview,due:100,issue:'PAYMENT_REQUIRED'});
    fireEvent.click(button('Check availability'));
    await screen.findByText(/Additional payment required/);
    expect(screen.queryByRole('radio')).toBeNull();
    expect(saveOwnerOperation).not.toHaveBeenCalled();
  });
  it('supports keyboard dismissal and restores focus to the triggering action',async()=>{
    start();
    fireEvent.click(await screen.findByText('Add note'));
    const field=screen.getByLabelText('Internal note');
    expect(document.activeElement).toBe(field);
    fireEvent.keyDown(field,{key:'Escape'});
    await waitFor(()=>expect(document.activeElement).toBe(button('Add note')));
  });
  it('creates a lead only from the saved response and exposes contact followup',async()=>{
    const {saveOwnerOperation}=start('/leads');
    saveOwnerOperation.mockImplementation(async(_tenant:string,request:SaveOwnerOperation)=>({
      ...snapshot,leads:[lead],
      receipt:{objectId:lead.id,revision:lead.revision,action:request.action,idempotencyKey:request.idempotencyKey,digest:'1'.repeat(64)},
    }));
    fireEvent.click(await screen.findByText('Add lead'));
    set('Name',contact.name);
    set('Email',contact.email);
    set('Offering',booking.serviceId);
    fireEvent.click(button('Save lead'));
    await screen.findByText('Saved and verified.');
    expect(screen.getByRole('link',{name:contact.name})).toBeTruthy();
    expect(saveOwnerOperation).toHaveBeenCalledTimes(1);
  });
  it('checks actual digits in the lead phone number before submission',async()=>{
    const {saveOwnerOperation}=start('/leads');
    fireEvent.click(await screen.findByText('Add lead'));
    set('Name',contact.name);set('Email',contact.email);set('Offering',booking.serviceId);
    for(const invalid of ['+1------','+1 (222) 33','+1 234 567 890 123 456']){
      set('Phone',invalid);
      expect(screen.getByLabelText('Phone')).toBeInvalid();
      fireEvent.click(button('Save lead'));
    }
    expect(saveOwnerOperation).not.toHaveBeenCalled();
    for(const valid of ['','+1 (202) 555-0123','+1234567','+123456789012345']){
      set('Phone',valid);
      expect(screen.getByLabelText('Phone')).toBeValid();
    }
  });
  it('sends a lead once, locks a lost acknowledgement, then checks the record without replay',async()=>{
    const {saveOwnerOperation,readOwnerOperations}=start('/leads');
    let rejectWrite!:(error:Error)=>void;
    saveOwnerOperation.mockReturnValue(new Promise((_,reject)=>{rejectWrite=reject;}));
    fireEvent.click(await screen.findByText('Add lead'));
    set('Name',contact.name);set('Email',contact.email);set('Offering',booking.serviceId);
    fireEvent.click(button('Save lead'));
    expect(button('Save lead')).toBeDisabled();
    fireEvent.submit(screen.getByTestId('operations-action'));
    expect(saveOwnerOperation).toHaveBeenCalledTimes(1);
    rejectWrite(new SettingsError('unknown'));
    await screen.findByText(/could not verify the result/);
    expect(screen.queryByText('Add lead')).toBeNull();
    expect(screen.queryByText('Saved and verified.')).toBeNull();
    readOwnerOperations.mockResolvedValue({...snapshot,leads:[lead]});
    fireEvent.click(button('Reload current records'));
    await screen.findByText(lead.name);
    expect(saveOwnerOperation).toHaveBeenCalledTimes(1);
    expect(readOwnerOperations).toHaveBeenCalledTimes(2);
  });
  it.each([null,'https://not-an-origin/path','http://example.test'])('does not invent a website link for %s',async website=>{
    start('/leads/'+lead.id,{...snapshot,leads:[lead],services:[{...snapshot.services[0]!,website}]});
    await screen.findByText('No verified website link for this offering.');
    expect(screen.queryByRole('link',{name:'Open website in a new tab'})).toBeNull();
  });
  it('keeps earlier bookings reachable',async()=>{
    start('/bookings/'+id(77));
    await screen.findByText('Previous booking');
  });
});
