import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {BookingTestInvoiceError,type RuntimeClient} from '@lumin/runtime-client';
import type {BookingTestInvoiceView} from '@lumin/contracts';
import {afterEach,expect,it,vi} from 'vitest';
import {ConnectedBookingTestInvoice} from './ConnectedBookingTestInvoice';

const tenantId='82000000-0000-4000-8000-000000000004';
const bookingId='82000000-0000-4000-8000-000000000010';
const invoiceId='c793049c-67c6-47aa-909d-ed2b8ae81203';
const eligible:BookingTestInvoiceView={status:'eligible',tenantId,bookingId};
const issued:BookingTestInvoiceView={status:'issued',invoice:{
  schemaVersion:1,kind:'test-invoice',simulated:true,invoiceId,tenantId,bookingId,
  issuedAt:'2026-12-10T20:00:00.000Z',bookingReference:'INVTEST-10',
  businessName:'Invoice Business',customerName:'Invoice Customer',currency:'USD',
  lines:[{label:'Saved cleaning',quantity:1,unitMinor:120}],subtotalMinor:120,taxMinor:5,totalMinor:125,paidMinor:125,
}};
function fixture(){
  return {
   authContextRevision:()=>7,
   readBookingTestInvoice:vi.fn<RuntimeClient['readBookingTestInvoice']>().mockResolvedValue(eligible),
   issueBookingTestInvoice:vi.fn<RuntimeClient['issueBookingTestInvoice']>().mockResolvedValue(issued),
  };
}
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});

it('requires explicit confirmation, and reopens the verified existing invoice without another issue',async()=>{
  const client=fixture();
  const confirm=vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  const first=render(<ConnectedBookingTestInvoice {...{client,tenantId,bookingId}}/>);
  const issue=await screen.findByRole('button',{name:'Issue test invoice'});
  expect(screen.queryByRole('button',{name:'Print or save as PDF'})).toBeNull();
  expect(client.issueBookingTestInvoice).not.toHaveBeenCalled();
  fireEvent.click(issue);
  expect(confirm).toHaveBeenCalledOnce();
  expect(client.issueBookingTestInvoice).not.toHaveBeenCalled();
  fireEvent.click(issue);
  expect(await screen.findByText(invoiceId)).toBeVisible();
  expect(screen.getByRole('button',{name:'Download test invoice (.txt)'})).toBeEnabled();
  expect(client.issueBookingTestInvoice).toHaveBeenCalledExactlyOnceWith(tenantId,bookingId,expect.any(AbortSignal));
  first.unmount();
  client.readBookingTestInvoice.mockResolvedValue(issued);
  render(<ConnectedBookingTestInvoice {...{client,tenantId,bookingId}}/>);
  expect(await screen.findByText(invoiceId)).toBeVisible();
  expect(screen.queryByRole('button',{name:'Issue test invoice'})).toBeNull();
  expect(client.issueBookingTestInvoice).toHaveBeenCalledOnce();
});

it('reconciles an uncertain issue with an explicit read only and restores the persisted invoice',async()=>{
  const client=fixture();
  client.issueBookingTestInvoice.mockRejectedValue(new BookingTestInvoiceError('UNVERIFIED'));
  vi.spyOn(window,'confirm').mockReturnValue(true);
  render(<ConnectedBookingTestInvoice {...{client,tenantId,bookingId}}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Issue test invoice'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Check the saved invoice before issuing again.');
  expect(client.readBookingTestInvoice).toHaveBeenCalledOnce();
  client.readBookingTestInvoice.mockResolvedValue(issued);
  fireEvent.click(screen.getByRole('button',{name:'Check saved test invoice'}));
  expect(await screen.findByText(invoiceId)).toBeVisible();
  expect(client.issueBookingTestInvoice).toHaveBeenCalledOnce();
});

it('aborts by booking scope and ignores late invoice values',async()=>{
  const client=fixture();
  let finish!:(value:BookingTestInvoiceView)=>void;
  client.readBookingTestInvoice.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const screenView=render(<ConnectedBookingTestInvoice {...{client,tenantId,bookingId}}/>);
  await waitFor(()=>expect(client.readBookingTestInvoice).toHaveBeenCalledOnce());
  const other='82000000-0000-4000-8000-000000000011';
  client.readBookingTestInvoice.mockResolvedValue({status:'unavailable',tenantId,bookingId:other});
  screenView.rerender(<ConnectedBookingTestInvoice {...{client,tenantId}} bookingId={other}/>);
  expect(await screen.findByText('A test invoice is unavailable for this booking.')).toBeVisible();
  expect(client.readBookingTestInvoice.mock.calls[0]?.[2]?.aborted).toBe(true);
  finish(issued);
  expect(screen.queryByText(invoiceId)).toBeNull();
  expect(client.issueBookingTestInvoice).not.toHaveBeenCalled();
});

it('downloads verified saved amounts with a scoped filename',async()=>{
  const client=fixture();
  client.readBookingTestInvoice.mockResolvedValue(issued);
  const objectUrl=vi.fn().mockReturnValue('blob:synthetic-test-invoice');
  const revoke=vi.fn();
  vi.stubGlobal('URL',Object.assign(class extends URL {},{createObjectURL:objectUrl,revokeObjectURL:revoke}));
  const anchor=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(this:HTMLAnchorElement){
    expect(this.download).toBe('booking-test-invoice-'+invoiceId+'.txt');
    expect(this.href).toBe('blob:synthetic-test-invoice');
  });
  render(<ConnectedBookingTestInvoice {...{client,tenantId,bookingId}}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Download test invoice (.txt)'}));
  expect(objectUrl).toHaveBeenCalledOnce();
  expect(objectUrl.mock.calls[0]?.[0]).toBeInstanceOf(Blob);
  expect(anchor).toHaveBeenCalledOnce();
  expect(screen.getByText('Test invoice download started.')).toBeVisible();
  expect(client.issueBookingTestInvoice).not.toHaveBeenCalled();
});

it('prints only the verified invoice in an isolated window and closes it on an account change',async()=>{
  let revision=7;
  const client={...fixture(),authContextRevision:()=>revision};
  client.readBookingTestInvoice.mockResolvedValue({
    ...issued,
    invoice:{...issued.invoice,businessName:'München & 青',customerName:'Zoë <Customer>'},
  });
  const printDocument=document.implementation.createHTMLDocument();
  const preview={document:printDocument,opener:window,close:vi.fn(),print:vi.fn()};
  const open=vi.spyOn(window,'open').mockReturnValue(preview as unknown as Window);
  const display=render(<ConnectedBookingTestInvoice {...{client,tenantId,bookingId}}/>);

  fireEvent.click(await screen.findByRole('button',{name:'Print or save as PDF'}));

  expect(open).toHaveBeenCalledExactlyOnceWith('','_blank','popup');
  expect(preview.opener).toBeNull();
  expect(printDocument.documentElement.lang).toBe('en');
  expect(printDocument.querySelector('h1')?.textContent).toBe('Booking test invoice');
  expect(printDocument.querySelector('main')?.textContent).toContain('STAGING / SIMULATED PAYMENT');
  expect(printDocument.querySelector('main')?.textContent).toContain('München & 青');
  expect(printDocument.querySelector('main')?.textContent).toContain('Zoë <Customer>');
  expect(printDocument.querySelector('customer')).toBeNull();
  expect(printDocument.querySelector('main')?.textContent).toContain('Saved total$1.25');
  expect(printDocument.querySelector('main button')).toBeNull();
  expect(printDocument.querySelectorAll('script, link, img, iframe')).toHaveLength(0);
  expect(preview.print).not.toHaveBeenCalled();
  const printButton=printDocument.querySelector('button');
  expect(printButton?.textContent).toBe('Print or save as PDF');
  printButton?.click();
  expect(preview.print).toHaveBeenCalledOnce();
  expect(client.readBookingTestInvoice).toHaveBeenCalledOnce();
  expect(client.issueBookingTestInvoice).not.toHaveBeenCalled();

  revision=8;
  client.readBookingTestInvoice.mockResolvedValue({status:'unavailable',tenantId,bookingId});
  display.rerender(<ConnectedBookingTestInvoice {...{client,tenantId,bookingId}}/>);
  expect(await screen.findByText('A test invoice is unavailable for this booking.')).toBeVisible();
  expect(preview.close).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button',{name:'Print or save as PDF'})).toBeNull();
  printButton?.click();
  expect(preview.print).toHaveBeenCalledOnce();
});

it('offers text download if the print window is denied',async()=>{
  const client=fixture();
  client.readBookingTestInvoice.mockResolvedValue(issued);
  vi.spyOn(window,'open').mockReturnValue(null);
  render(<ConnectedBookingTestInvoice {...{client,tenantId,bookingId}}/>);

  fireEvent.click(await screen.findByRole('button',{name:'Print or save as PDF'}));

  expect(screen.getByRole('alert')).toHaveTextContent('The print window could not open.');
  expect(screen.getByRole('button',{name:'Download test invoice (.txt)'})).toBeEnabled();
  expect(client.readBookingTestInvoice).toHaveBeenCalledOnce();
  expect(client.issueBookingTestInvoice).not.toHaveBeenCalled();
});

it('closes the detached invoice preview when the owner page unloads',async()=>{
  const client=fixture();
  client.readBookingTestInvoice.mockResolvedValue(issued);
  const preview={document:document.implementation.createHTMLDocument(),opener:window,close:vi.fn(),print:vi.fn()};
  vi.spyOn(window,'open').mockReturnValue(preview as unknown as Window);
  const panel=render(<ConnectedBookingTestInvoice {...{client,tenantId,bookingId}}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Print or save as PDF'}));

  window.dispatchEvent(new Event('pagehide'));
  panel.unmount();

  expect(preview.close).toHaveBeenCalledOnce();
  expect(preview.print).not.toHaveBeenCalled();
  expect(client.issueBookingTestInvoice).not.toHaveBeenCalled();
});
