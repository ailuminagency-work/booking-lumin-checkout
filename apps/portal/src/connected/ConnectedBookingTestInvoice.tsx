import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {BookingTestInvoice,BookingTestInvoiceView} from '@lumin/contracts';
import {BookingTestInvoiceError,type RuntimeClient} from '@lumin/runtime-client';
import {formatTestInvoiceMoney as money, openTestInvoicePrintView} from './bookingTestInvoicePrint';

export type BookingTestInvoiceClient = Pick<RuntimeClient,
  'authContextRevision'|'readBookingTestInvoice'|'issueBookingTestInvoice'>;

type View = BookingTestInvoiceView | {status:'checking'|'issuing'|'check-failed'|'issue-unverified'|'disabled'};
type State = {scope:object; view:View};

function invoiceText(invoice:BookingTestInvoice) {
  const {currency} = invoice;
  return [
    'BOOKING TEST INVOICE', 'STAGING / SIMULATED PAYMENT', 'No real money moved.',
    '', 'Invoice ID: '+invoice.invoiceId, 'Issued at: '+invoice.issuedAt,
    'Booking reference: '+invoice.bookingReference, 'Business: '+invoice.businessName,
    'Customer: '+invoice.customerName, '', 'Saved items',
    ...invoice.lines.map(line => line.label+' × '+line.quantity+' at '+money(line.unitMinor,currency)),
    '', 'Subtotal: '+money(invoice.subtotalMinor,currency), 'Tax: '+money(invoice.taxMinor,currency),
    'Total: '+money(invoice.totalMinor,currency), 'Recorded simulated payment at issuance: '+money(invoice.paidMinor,currency), '',
  ].join('\n');
}

export function ConnectedBookingTestInvoice({client,tenantId,bookingId}:{
  client:BookingTestInvoiceClient; tenantId:string; bookingId:string;
}) {
  const auth=client.authContextRevision();
  const scope=useMemo(()=>({client,tenantId,bookingId,auth}),[client,tenantId,bookingId,auth]);
  const current=useRef<typeof scope|null>(null);
  const pending=useRef<AbortController|null>(null);
  const cleanupDownload=useRef<(()=>void)|null>(null);
  const printWindow=useRef<Window|null>(null);
  const [state,setState]=useState<State|null>(null);
  const [downloadMessage,setDownloadMessage]=useState<{scope:object;ok:boolean}|null>(null);
  const [printFailure,setPrintFailure]=useState<object|null>(null);
  const [checkRevision,setCheckRevision]=useState(0);
  const view:View=state?.scope===scope?state.view:{status:'checking'};

  useLayoutEffect(()=>{
    current.current=scope;
    const closePrintWindow=()=>{
      printWindow.current?.close();
      printWindow.current=null;
    };
    window.addEventListener('pagehide',closePrintWindow);
    return ()=>{
      current.current=null;
      pending.current?.abort();
      pending.current=null;
      cleanupDownload.current?.();
      window.removeEventListener('pagehide',closePrintWindow);
      closePrintWindow();
    };
  },[scope]);

  async function perform(action:'read'|'issue',controller:AbortController) {
    const valid=()=>current.current===scope&&pending.current===controller&&
      !controller.signal.aborted&&client.authContextRevision()===auth;
    setState({scope,view:{status:action==='read'?'checking':'issuing'}});
    try {
      const response=await (action==='read'
        ?client.readBookingTestInvoice(tenantId,bookingId,controller.signal)
        :client.issueBookingTestInvoice(tenantId,bookingId,controller.signal));
      if(!valid())return;
      const target=response.status==='issued'?response.invoice:response;
      if(target.tenantId!==tenantId.toLowerCase()||target.bookingId!==bookingId.toLowerCase()) {
        throw new BookingTestInvoiceError('UNVERIFIED');
      }
      setState({scope,view:response});
    }catch(error){
      if(!valid())return;
      const hidden=error instanceof BookingTestInvoiceError&&
        ['UNSUPPORTED_CONFIG','FORBIDDEN','NOT_AVAILABLE'].includes(error.code);
      setState({scope,view:{status:hidden?'disabled':action==='read'?'check-failed':'issue-unverified'}});
    }finally{
      if(pending.current===controller)pending.current=null;
    }
  }

  useEffect(()=>{
    const controller=new AbortController();
    pending.current=controller;
    void perform('read',controller);
    return ()=>controller.abort();
  },[scope,checkRevision]);

  function issue(){
    if(view.status!=='eligible'||pending.current||current.current!==scope||client.authContextRevision()!==auth)return;
    if(!window.confirm('Issue a test invoice for this saved booking? This does not collect money or send an invoice.'))return;
    if(current.current!==scope||client.authContextRevision()!==auth)return;
    const controller=new AbortController();
    pending.current=controller;
    void perform('issue',controller);
  }

  function download(invoice:BookingTestInvoice){
    if(current.current!==scope||client.authContextRevision()!==auth)return;
    cleanupDownload.current?.();
    try{
      const blob=new Blob([invoiceText(invoice)],{type:'text/plain; charset=utf-8'});
      const url=URL.createObjectURL(blob);
      const cleanup=()=>{
        clearTimeout(deadline);
        URL.revokeObjectURL(url);
        cleanupDownload.current=null;
      };
      const deadline=setTimeout(cleanup,1000);
      cleanupDownload.current=cleanup;
      const link=document.createElement('a');
      link.href=url;
      link.download='booking-test-invoice-'+invoice.invoiceId+'.txt';
      link.hidden=true;
      document.body.append(link);
      try{link.click();}finally{link.remove();}
      setDownloadMessage({scope,ok:true});
    }catch{
      cleanupDownload.current?.();
      setDownloadMessage({scope,ok:false});
    }
  }

  function openPrintView(invoice:BookingTestInvoice) {
    const canPrint=()=>current.current===scope&&client.authContextRevision()===auth;
    if(!canPrint())return;
    const preview=openTestInvoicePrintView(invoice,canPrint);
    if(preview){
      printWindow.current?.close();
      printWindow.current=preview;
    }
    setPrintFailure(preview?null:scope);
  }

  if(view.status==='disabled')return null;
  return <section aria-label="Booking test invoice" style={{minWidth:0,maxWidth:'100%',overflowWrap:'anywhere'}}>
    <h3>Test invoice</h3>
    {view.status==='checking'&&<p role="status">Checking the saved test invoice…</p>}
    {view.status==='issuing'&&<p role="status">Issuing test invoice…</p>}
    {view.status==='eligible'&&<><p>This saved booking can issue a test invoice for its simulated payment.</p>
      <button type="button" onClick={issue}>Issue test invoice</button></>}
    {view.status==='unavailable'&&<p>A test invoice is unavailable for this booking.</p>}
    {(view.status==='check-failed'||view.status==='issue-unverified')&&<>
      <p role="alert">{view.status==='issue-unverified'
        ?'The issue result could not be verified. Check the saved invoice before issuing again.'
        :'The test invoice could not be checked.'}</p>
      <button type="button" onClick={()=>setCheckRevision(value=>value+1)}>Check saved test invoice</button>
    </>}
    {view.status==='issued'&&<>
      <p role="status">Test invoice issued. Simulated payment only.</p>
      <dl>
        <dt>Invoice ID</dt><dd>{view.invoice.invoiceId}</dd>
        <dt>Issued</dt><dd><time dateTime={view.invoice.issuedAt}>{new Date(view.invoice.issuedAt).toLocaleString()}</time></dd>
        <dt>Business</dt><dd>{view.invoice.businessName}</dd>
        <dt>Customer</dt><dd>{view.invoice.customerName}</dd>
        <dt>Saved subtotal</dt><dd>{money(view.invoice.subtotalMinor,view.invoice.currency)}</dd>
        <dt>Saved tax</dt><dd>{money(view.invoice.taxMinor,view.invoice.currency)}</dd>
        <dt>Saved total</dt><dd>{money(view.invoice.totalMinor,view.invoice.currency)}</dd>
        <dt>Recorded simulated payment at issuance</dt><dd>{money(view.invoice.paidMinor,view.invoice.currency)}</dd>
      </dl>
      <ul aria-label="Saved invoice items">{view.invoice.lines.map((line,index)=><li key={index}>
        {line.label} × {line.quantity} at {money(line.unitMinor,view.invoice.currency)}
      </li>)}</ul>
      <button type="button" onClick={()=>download(view.invoice)}>Download test invoice (.txt)</button>{' '}
      <button type="button" onClick={()=>openPrintView(view.invoice)}>Print or save as PDF</button>
      {printFailure===scope&&<p role="alert">
        The print window could not open. Allow pop-ups for this site and try again, or download the text invoice.
      </p>}
      {downloadMessage?.scope===scope&&<p role={downloadMessage.ok?'status':'alert'}>
        {downloadMessage.ok?'Test invoice download started.':'The test invoice could not be downloaded. Try again.'}
      </p>}
    </>}
  </section>;
}
