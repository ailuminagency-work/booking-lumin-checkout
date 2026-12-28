import { Component, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {SandboxPayment} from './sandbox-payment';
import {StripeCard} from './stripe-card';
import {JourneyPhotos,type JourneyAppearance} from '@lumin/flow-ui/src/JourneyPresentation';
import { AdaptedShell } from '@lumin/flow-ui';
import { InquiryFields } from '@lumin/flow-ui/src/InquiryFields';
import { InquiryDetails } from '@lumin/workflow';
import { BookingFailure, runBooking, stripeIntent, type BookingState, type BookingCommand, type BookingProblem } from '@lumin/runtime-client';
import { AvailableOptions, BookingFields, BookingSummary, authoredLabel, bookingDeadline, configurationFields, customerFields,
  initialConfiguration, updatedConfiguration, customerLimit, customerHint, type Configuration, type Customer, type Issue } from './customer-runtime-form';

const guidance: Record<BookingProblem | 'STORAGE', string> = {
  NOT_AVAILABLE: 'Nothing is available for this selection. Try a different date or configuration.',
  RESOURCE_CHANGED: 'This resource is no longer available. Choose a different time or resource.',
  CAPACITY_CHANGED: 'Remaining capacity has changed. Check a smaller party or another departure.',
  HOLD_EXPIRED: 'The hold expired. Check availability again to make a new selection.',
  PRICE_CHANGED: 'The price changed and this quote is no longer valid. If you submitted payment, contact the business before trying again. Otherwise, open the latest booking link in a new tab for a new quote.',
  INVALID_CUSTOMER: 'Check the requested customer details.',
  ELIGIBILITY_FAILED: 'This selection does not meet the booking requirements. Check the highlighted information.',
  PAYMENT_ACTION_REQUIRED: 'The provider requires another step. Check your payment status before continuing.',
  PAYMENT_PROCESSING: 'The payment is processing. Do not pay again. Check the status for confirmation.',
  PAYMENT_FAILED: 'The provider reported a failed payment. Check the status before starting again.',
  PAYMENT_UNKNOWN: 'The payment result is unknown. Do not pay again. Check the status or contact the business.',
  BOOKING_CONFLICT: 'This reservation has changed. Check its current status before continuing.',
  JOURNEY_UPDATED: 'The booking form changed. If you submitted payment, check the status and contact the business before trying again. Otherwise, open the latest booking link in a new tab.',
  INTEGRATION_UNAVAILABLE: 'The booking service is unavailable. Check the status before trying again.',
  TEMPORARY_FAILURE: 'We could not verify the latest booking status. Check the status before continuing.',
  SESSION_EXPIRED: 'This session expired. If you submitted payment, contact the business before trying again. Otherwise, open the booking link in a new tab to start again.',
  INVALID_CONFIGURATION: 'Check the selected options, address and dates before continuing.',
  CAPABILITY_UNSUPPORTED: 'This configuration is unavailable for online booking. Contact the business for help.',
  STORAGE: 'The booking session could not be saved or restored. Allow tab storage and check the status before continuing.',
};
const pendingText: Record<BookingCommand['action'],string> = {
  inquire:'Sending your quote request…',
  status:'Checking your booking…',availability:'Checking availability…',quote:'Getting your quote…',
  hold:'Securing your selection…',customer:'Checking your details…',pay:'Verifying your test payment…',restart:'Releasing your selection…',
};
const titles: Record<BookingState['phase'],string> = {
  CONFIGURE:'Choose your options', QUOTED:'Review your selection', HELD:'Your details', REVIEW:'Review booking',
  CONFIRMED:'Booking confirmed', EXPIRED:'Selection expired', PROCESSING:'Payment processing', UNKNOWN:'Payment status unknown',
  FAILED:'Payment failed', ACTION_REQUIRED:'Payment action required',
  COMPLETED:'Booking completed', CANCELLED:'Booking cancelled',
};
const waiting: Partial<Record<BookingState['phase'],BookingProblem>> = {
  PROCESSING:'PAYMENT_PROCESSING',UNKNOWN:'PAYMENT_UNKNOWN',ACTION_REQUIRED:'PAYMENT_ACTION_REQUIRED',FAILED:'PAYMENT_FAILED',
};
// A compact, non-interactive progress track for the steps a guest can act on.
// The step comes from the authoritative phase alone. CONFIGURE covers both the
// options and the choice of a time, so it shows Time only while the server's
// available times are listed. A time is not secured until the hold succeeds, so
// QUOTED and EXPIRED stay on Time, and recovery phases keep the step they belong
// to: the track never claims a later step than the state reports.
export const bookingStages = ['Options','Time','Details','Payment','Confirmed'] as const;
const stageOf: Record<BookingState['phase'],number> = {
  CONFIGURE:0, QUOTED:1, EXPIRED:1, HELD:2, REVIEW:3,
  PROCESSING:3, UNKNOWN:3, ACTION_REQUIRED:3, FAILED:3,
  CONFIRMED:4, COMPLETED:4, CANCELLED:4,
};
export function bookingStage(phase: BookingState['phase'], choosingTime = false) {
  return phase==='CONFIGURE' && choosingTime ? 1 : stageOf[phase];
}
// Done steps carry a check mark and "completed" for assistive technology; the
// current step is filled and marked aria-current, so no state relies on colour.
export function PhaseTrack({phase,choosingTime=false}: {phase: BookingState['phase']; choosingTime?: boolean}) {
  const current = bookingStage(phase,choosingTime);
  return <ol className="phase-track" aria-label="Booking progress">
    {bookingStages.map((name,index)=><li key={name} aria-current={index===current ? 'step' : undefined}
      className={index<current ? 'done' : index===current ? 'current' : 'todo'}>
      {index<current ? <svg className="phase-check" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
      </svg> : <span className="phase-index" aria-hidden="true">{index+1}</span>}
      <span>{index===bookingStages.length-1 && phase==='CANCELLED' ? 'Cancelled' : name}</span>
      {index<current && <span className="visually-hidden"> (completed)</span>}
    </li>)}
  </ol>;
}

function Unavailable({check,message}: {check:()=>void; message:string}) {
  return <div role="alert" className="journey-start">
    <strong>Booking status unavailable</strong>
    <p>{message}</p>
    <button type="button" onClick={check}>Check status</button>
  </div>;
}

class RecoveryBoundary extends Component<{children: ReactNode; check:()=>void}> {
  override state = {failed: false};
  static getDerivedStateFromError() { return {failed:true}; }
  override render() {
    return this.state.failed ? <Unavailable check={this.props.check} message={guidance.TEMPORARY_FAILURE}/> : this.props.children;
  }
}

type BookingProps={siteId:string;api:string;appearance?:JourneyAppearance;simulatedVersion?:string};
export function BookingInstallation(props:BookingProps) {
  const [attempt,retry] = useState(0);
  return <RecoveryBoundary key={attempt} check={()=>retry(i=>i+1)}>
    <Booking {...props} siteId={props.siteId.trim().toLowerCase()}/>
  </RecoveryBoundary>;
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
// No customer answers, prices, payment results or receipts in browser storage.
// A blocked write must stop before we submit a nonrecoverable request.
function savedKey(key:string, expected?:string) {
  const prior = sessionStorage.getItem(key);
  if ((expected && prior!==expected) || (prior!==null && !uuid.test(prior))) throw Error();
  const value = prior ?? crypto.randomUUID();
  sessionStorage.setItem(key,value);
  if (sessionStorage.getItem(key)!==value) throw Error();
  return value;
}

// Bind each retry to its instrument. Bare legacy keys cannot be replayed
// safely. No credentials, provider outcomes or customer data here.
type Attempt = {id:string; instrument:'standard'|'decline'|'paypal_sandbox'|'paypal_capture'|'stripe_connect'};
type Retry = Attempt | 'unverified' | 'changed';
function savedAttempt(key:string):Attempt|'unverified'|undefined {
  const raw=sessionStorage.getItem(key);
  if (raw===null) return;
  const [id,instrument,...extra]=raw.split(':');
  if (!id || !uuid.test(id) || extra.length || (instrument!=='standard' && instrument!=='decline' &&
      instrument!=='paypal_sandbox' && instrument!=='paypal_capture' && instrument!=='stripe_connect')) return 'unverified';
  return {id,instrument};
}

// Approval and capture are distinct operations. A stored key can suppress an
// unsafe retry but can never advance a guest to the capture step.
function reviewAttempt(key:string,state:BookingState):Retry|undefined {
  const first=savedAttempt(key);
  const capture=savedAttempt(key+':capture');
  if(first==='unverified')return state.processor||capture?'changed':'unverified';
  if(first&&(first.instrument==='paypal_capture'||
      (first.instrument==='stripe_connect')!==(state.processor==='stripe_connect')||
      (first.instrument==='paypal_sandbox')!==(state.processor==='paypal_sandbox')))return 'changed';
  if(!state.captureReady)return capture?'changed':first;
  if(capture==='unverified'||capture&&capture.instrument!=='paypal_capture')return 'changed';
  return capture;
}

function Booking({siteId,api,appearance,simulatedVersion}:BookingProps) {
  const store = 'booking-lumin:transaction:v1:'+api+':'+siteId;
  const identity = useRef<string>();
  const pending = useRef(false);
  const generation = useRef(0);
  const root = useRef<HTMLDivElement>(null);
  const [state,setState] = useState<BookingState>();
  const [answers,configure] = useState<Configuration>({});
  const [customer,fill] = useState<Customer>({});
  const [busy,setBusy] = useState<BookingCommand['action']>();
  const [issue,fail] = useState<Issue>();
  const [blocked,lock] = useState(false);
  const [hasOptions,setOptions] = useState(false);
  const [elapsed,setElapsed] = useState(false);
  const [retry,setRetry] = useState<Retry>();
  const sentAt = useRef(0);
  const phase = state?.phase;
  const quote = state?.quote;
  const deadline = state?.approvalUrl && state.quote && state.hold
    ? (Date.parse(state.hold.expiresAt)<Date.parse(state.quote.expiresAt)?state.hold.expiresAt:state.quote.expiresAt)
    : bookingDeadline(state);

  useEffect(()=>{
    if (!deadline || !state) return;
    // Start from the request timestamp. A slow reply must not extend
    // the apparent payment window. Only a fresh server read proves expiry.
    const ms = Date.parse(deadline)-Date.parse(state.now)-(performance.now()-sentAt.current);
    if (ms<=0) {setElapsed(true);return;}
    const timer = window.setTimeout(()=>setElapsed(true),ms);
    return ()=>window.clearTimeout(timer);
  },[state,deadline]);

  // Focus the committed step once its fieldset is enabled. An animation frame
  // can run before React commits the response or after a newer step takes over.
  const focusTarget = useRef<string>();
  useLayoutEffect(()=>{
    if (busy || !focusTarget.current) return;
    const selector=focusTarget.current;
    focusTarget.current=undefined;
    const find=(value:string)=>root.current?.querySelector<HTMLElement>(value);
    (find(selector) ?? find('[role=alert]'))?.focus();
  },[busy,issue,state]);
  function reject(problem: Issue, mustCheck:boolean) {
    fail(problem);lock(mustCheck);
    // Any refusal of the configuration withdraws the listed times, as any edit
    // of it does (update): the server has not accepted these options, so no
    // stale time stays on offer and the track returns to Options.
    if (mustCheck || ['INVALID_CONFIGURATION','ELIGIBILITY_FAILED','RESOURCE_CHANGED','NOT_AVAILABLE','CAPACITY_CHANGED']
      .includes(problem.code)) setOptions(false);
    focusTarget.current=problem.field && !mustCheck ?
      'input[aria-invalid=true], select[aria-invalid=true], fieldset[aria-invalid=true] input' : '[role=alert]';
  }
  async function send(command:BookingCommand) {
    if (pending.current) return;
    const epoch = ++generation.current;
    focusTarget.current=undefined;
    pending.current = true;
    setBusy(command.action);
    if (command.action!=='status' || !state) fail(undefined);
    const started = performance.now();
    let timer:number | undefined;
    try {
      try {
        identity.current = savedKey(store,identity.current);
        if (command.action==='restart' && (state?.phase==='REVIEW' || state?.phase==='ACTION_REQUIRED')) {
          // A second widget can start capture after this screen rendered.
          // Never release the selection during an uncertain capture.
          const prior=reviewAttempt(store+':pay:'+command.quoteId,state);
          if (prior==='changed' || typeof prior==='object' && prior.instrument==='paypal_capture') {
            reject({code:'PAYMENT_UNKNOWN'},true);
            return;
          }
        }
        if (command.action==='pay') {
          const base=store+':pay:'+command.quoteId;
          const instrument=command.testInstrument==='declined_test_card'?'decline':command.testInstrument??'standard';
          const key=instrument==='paypal_capture'?base+':capture':base;
          const prior=state&&reviewAttempt(base,state);
          // Another widget may have started the same quote while this review
          // was open. Read the current state before offering a retry.
          if (!state || state.phase!=='REVIEW' || state.quote?.id!==command.quoteId ||
              typeof prior==='string' || typeof retry==='string' || prior?.id!==retry?.id ||
              (prior && (prior.instrument!==instrument || retry?.instrument!==instrument))) {
            reject({code:'BOOKING_CONFLICT'},true);
            return;
          }
          if (prior) command={...command,idempotencyKey:prior.id};
          else {
            const value=command.idempotencyKey+':'+instrument;
            sessionStorage.setItem(key,value);
            if (sessionStorage.getItem(key)!==value) throw Error();
          }
        }
      } catch {
        reject({code:'STORAGE'},true);
        return;
      }
      const value = await Promise.race([runBooking(api,siteId,identity.current,command),new Promise<never>((_,error)=>{
        timer=window.setTimeout(()=>error(new BookingFailure(command.action==='pay'?'PAYMENT_UNKNOWN':'TEMPORARY_FAILURE')),16000);
      })]);
      if (generation.current!==epoch) return;
      if (value.website.profile.origin!==location.origin || value.website.siteId!==siteId)
        throw new BookingFailure('INTEGRATION_UNAVAILABLE');
      // The staging test website additionally pins its verified preview and
      // must not offer a provider flow or fall back from one to simulated money.
      if (simulatedVersion!==undefined&&(value.website.versionId!==simulatedVersion||value.processor!==undefined))
        throw new BookingFailure('INTEGRATION_UNAVAILABLE');
      try {
        const verifyAttempt=value.phase==='REVIEW' || value.phase==='ACTION_REQUIRED' && value.processor==='paypal_sandbox';
        setRetry(verifyAttempt && value.quote ? reviewAttempt(store+':pay:'+value.quote.id,value) : undefined);
      } catch {
        reject({code:'STORAGE'},true);
        return;
      }
      sentAt.current=started;
      const until=bookingDeadline(value);
      setElapsed(!!until && Date.parse(until)-Date.parse(value.now)<=performance.now()-started);
      setState(value);lock(false);fail(undefined);
      const searching = command.action==='availability' && value.phase==='CONFIGURE';
      setOptions(searching && value.options.length>0);
      // A successful status read can follow a lost outbound request. Retain
      // unsent inputs only in memory and strictly within their own step.
      const sameStep=command.action==='status' && state?.website.versionId===value.website.versionId &&
        state.phase===value.phase;
      if (command.action!=='availability' && !(sameStep && value.phase==='CONFIGURE')) {
        configure(initialConfiguration(value));
        if (!(sameStep && value.phase==='HELD' && state.quote?.id===value.quote?.id && state.hold?.id===value.hold?.id))
          fill(value.customer);
      }
      if (searching && !value.options.length) reject({code:'NOT_AVAILABLE'},false);
      else if (searching) focusTarget.current='[data-field=availability] h3';
      else if (state) focusTarget.current='h2';
    } catch(error) {
      if (generation.current!==epoch) return;
      const problem = error instanceof BookingFailure ? error : new BookingFailure(
        command.action==='pay'?'PAYMENT_UNKNOWN':'TEMPORARY_FAILURE');
      const canCorrect = (command.action==='availability' || command.action==='quote') &&
        ['INVALID_CONFIGURATION','ELIGIBILITY_FAILED','NOT_AVAILABLE','RESOURCE_CHANGED','CAPACITY_CHANGED'].includes(problem.code) ||
        command.action==='hold' && ['NOT_AVAILABLE','RESOURCE_CHANGED','CAPACITY_CHANGED'].includes(problem.code) ||
        (command.action==='customer'||command.action==='inquire') && ['INVALID_CUSTOMER','ELIGIBILITY_FAILED'].includes(problem.code);
      reject({code:problem.code,field:problem.field},!canCorrect);
    } finally {
      window.clearTimeout(timer);
      if (generation.current===epoch) {pending.current=false;setBusy(undefined);}
    }
  }
  const check=()=>void send({action:'status'});
  async function submitStripe(confirm:(token:string)=>Promise<unknown>){
    if(pending.current||blocked||elapsed||!quote||!deadline||!state?.hold||
      phase!=='REVIEW'||state.processor!=='stripe_connect')return;
    const epoch=generation.current;
    let sessionKey:string;
    const key=store+':pay:'+quote.id;
    try{
      sessionKey=savedKey(store,identity.current);
      const before=reviewAttempt(key,state);
      if(typeof before==='string'||typeof retry==='string'||before?.id!==retry?.id){
        reject({code:'BOOKING_CONFLICT'},true);
        return;
      }
      if(!before){
        const marker=crypto.randomUUID()+':stripe_connect';
        sessionStorage.setItem(key,marker);
        if(sessionStorage.getItem(key)!==marker)throw Error();
      }
    }catch{
      reject({code:'STORAGE'},true);
      return;
    }
    pending.current=true;
    setBusy('pay');
    let timer:number|undefined;
    try{
      const {clientToken}=await stripeIntent(api,{siteId,sessionKey,quoteId:quote.id,
        ...(state.stripeAuthentication?{authentication:true as const}:{})});
      if(generation.current!==epoch||sessionStorage.getItem(store)!==sessionKey||
        Date.parse(deadline)-Date.parse(state.now)<=performance.now()-sentAt.current)return;
      // No client result (including 3DS or a declined card) is authority to
      // fulfill, release, retry or issue a receipt. Always re-read the server.
      await Promise.race([confirm(clientToken),new Promise<void>(resolve=>{
        timer=window.setTimeout(resolve,120000);
      })]);
    }catch{/* A lost reply is reconciled by the same status command. */}
    finally{
      window.clearTimeout(timer);
      if(generation.current===epoch){
        pending.current=false;
        check();
      }
    }
  }
  useEffect(()=>{
    // Back/forward cache restores can resurrect a review after a different
    // tab paid. Hide stale actions and ignore the page's pre-navigation reply.
    function restored(event:PageTransitionEvent) {
      if (!event.persisted) return;
      pending.current=false;
      setState(undefined);
      fail(undefined);
      check();
    }
    window.addEventListener('pageshow',restored);
    return ()=>window.removeEventListener('pageshow',restored);
  });
  useEffect(()=>{
    check();
    return ()=>{generation.current++;pending.current=false;};
  },[]);

  const guidanceText = issue ? guidance[issue.code as keyof typeof guidance] ?? guidance.TEMPORARY_FAILURE : '';
  if (!state) return issue ? <Unavailable check={check} message={guidanceText}/> :
    <div className="journey-start" role="status">Checking your booking…</div>;

  const {website} = state;
  const {contract} = website;
  if(contract.inquiryOnly){
    const submitRequest=(event:FormEvent<HTMLFormElement>)=>{
      event.preventDefault();
      if(pending.current||blocked||state.inquiryReceipt)return;
      const values=new FormData(event.currentTarget);
      const details=InquiryDetails.safeParse(Object.fromEntries(Array.from(values.entries())
        .filter(([,v])=>typeof v==='string'&&v.trim())
        .map(([k,v])=>[k,k==='guests'?Number(v):v])));
      if(!details.success)return reject({code:'INVALID_CUSTOMER'},false);
      void send({action:'inquire',versionId:website.versionId,details:details.data,idempotencyKey:crypto.randomUUID()});
    };
    return <AdaptedShell profile={website.profile} versionId={website.versionId} state={state.inquiryReceipt?'RECEIVED':'CONFIGURE'}>
      <div ref={root} className="journey-surface customer-runtime" data-testid="customer-runtime" data-version={website.versionId}>
        <JourneyPhotos appearance={appearance} name={contract.serviceName}/>
        <small>Staging · Test inquiries only</small>
        <h2 tabIndex={-1}>{contract.serviceName}</h2>
        {issue&&<div role="alert" tabIndex={-1}>{blocked
          ?'We could not verify your request. Check its status before sending again. If unavailable, contact the business.'
          :'Check your details and email. Use a current or future start date and an end date on or after it.'}</div>}
        {busy&&<p role="status">{busy==='status'?'Checking request status…':pendingText[busy]}</p>}
        {blocked&&<button type="button" disabled={!!busy} onClick={check}>Check status</button>}
        {state.inquiryReceipt?<div role="status">
          <strong>Quote request received · {state.inquiryReceipt}</strong>
          <p>The business can review your preferences. There is no confirmed booking, guaranteed price or payment.</p>
        </div>:<form key={website.versionId} onSubmit={submitRequest} autoComplete="off">
          <fieldset className="booking-body" disabled={!!busy||blocked}>
            <InquiryFields currency={contract.currency}/>
          </fieldset>
        </form>}
      </div>
    </AdaptedShell>;
  }
  const fields = phase==='CONFIGURE' ? configurationFields(contract,answers) : customerFields(state);
  const field = fields.find(f=>f.id===issue?.field);
  const update = (id:string,value:Configuration[string])=>{
    fail(undefined);
    if (phase==='HELD') {
      fill(old=>({...old,[id]:String(value)}));
      return;
    }
    setOptions(false);
    configure(updatedConfiguration(state,answers,id,value));
  };
  const next = (action:'hold'|'restart'|'pay')=>{
    if (quote) void send({action,quoteId:quote.id,idempotencyKey:crypto.randomUUID()});
  };
  function submit(e:FormEvent) {
    e.preventDefault();
    if (pending.current || blocked || elapsed) return;
    if (phase==='CONFIGURE') void send({action:'availability',answers});
    if (phase==='HELD' && quote) {
      const tooLong=fields.find(f=>f.kind!=='note' && (customer[f.id]?.trim().length ?? 0)>customerLimit(f));
      if (tooLong) return reject({code:'INVALID_CUSTOMER',field:tooLong.id},false);
      const visible = Object.fromEntries(fields.filter(f=>f.kind!=='note' && customer[f.id]?.trim())
        .map(f=>[f.id,customer[f.id]!.trim()]));
      void send({action:'customer',quoteId:quote.id,customer:visible,idempotencyKey:crypto.randomUUID()});
    }
  }
  const notice = waiting[state.phase];
  // Status, payment warnings and receipt identity always come from the
  // runtime. Authored confirmation text is only shown after a real receipt.
  const title=phase==='CONFIGURE'?authoredLabel(contract,'service',contract.serviceName):
    phase==='REVIEW'?authoredLabel(contract,'review','Review booking'):undefined;
  const confirmed=phase==='CONFIRMED'&&state.reference?authoredLabel(contract,'confirmation','Confirmation'):undefined;
  const staleOption = issue && ['NOT_AVAILABLE','RESOURCE_CHANGED','CAPACITY_CHANGED'].includes(issue.code);
  const wallet=state.processor==='paypal_sandbox';
  const restart = quote && (['QUOTED','HELD','REVIEW','EXPIRED','FAILED'].includes(state.phase)
    || wallet && phase==='ACTION_REQUIRED')
    && retry!=='changed' && !state.stripeStarted && !(wallet && phase==='REVIEW' && (retry || busy==='pay'));
  return <AdaptedShell profile={website.profile} versionId={website.versionId} state={state.phase}>
    <div ref={root} className="journey-surface customer-runtime" data-testid="customer-runtime"
      data-phase={phase} data-version={website.versionId}>
      {phase==='CONFIGURE'&&<JourneyPhotos appearance={appearance} name={contract.serviceName}/>}
      <header>
        <small>Staging · Test reservations only</small>
        <h2 tabIndex={-1}>{title??titles[state.phase]}</h2>
        <strong>{contract.serviceName}</strong>
        <p>All times in {contract.timezone}.</p>
        <PhaseTrack phase={state.phase} choosingTime={phase==='CONFIGURE' && hasOptions}/>
      </header>
      {issue && <div id="runtime-problem" role="alert" className="site-example" tabIndex={-1} data-issue={issue.code}>
        {field && <strong>{field.label} · </strong>}{field && issue.code==='INVALID_CUSTOMER' ? customerHint(field) : guidanceText}
      </div>}
      {busy && <p className="booking-busy" role="status">{pendingText[busy]}</p>}
      {blocked ? <button type="button" disabled={!!busy} onClick={check}>Check status</button> :
        <fieldset className="booking-body" disabled={!!busy}>
          {state.reference && <div className="site-example booking-confirmed" role="status">
            {confirmed&&<h3>{confirmed}</h3>}
            Booking reference · <strong data-testid="booking-reference">{state.reference}</strong>
            {phase==='CANCELLED' && <p>The reservation was cancelled. The test payment remains recorded.</p>}
            {state.currentAssignment && phase==='CONFIRMED' && <p>The business updated your reservation. The current details are below.</p>}
            <p>This is a test reservation. No real money was charged.</p>
          </div>}
          {quote && <BookingSummary state={state}/>}
          {notice && (retry==='changed' ? <p role="alert">{guidance.PAYMENT_UNKNOWN}</p> :
            <p className="site-example booking-notice" role="status">{guidance[notice]}</p>)}
          {wallet && phase==='ACTION_REQUIRED' && retry!=='changed' && state.approvalUrl && !elapsed && !busy &&
            <section className="booking-payment" data-field="payment">
              <p>Approve the test order in PayPal, then return here and check its status.</p>
              <a href={state.approvalUrl} target="_blank" rel="noopener noreferrer"
                style={{display:'inline-flex',alignItems:'center',minHeight:44,color:'inherit'}}>
                Open PayPal sandbox (new tab)
              </a>
            </section>}
          {phase==='EXPIRED' && <p className="booking-notice" role="status">This selection is no longer held. Check fresh availability.</p>}
          {elapsed && deadline && <p className="booking-notice" role="status">The displayed deadline has passed. Check the current status before continuing.</p>}
          {phase==='CONFIGURE' && <>
            <form onSubmit={submit} className="booking-body">
              <BookingFields calendar={appearance?.calendar} state={state} fields={fields} values={answers} update={update} issue={issue}/>
              <button className="primary" type="submit">{authoredLabel(contract,'availability','Check availability')??'Check availability'}</button>
            </form>
            {hasOptions && <AvailableOptions state={state} select={option=>
              void send({action:'quote',answers,option,idempotencyKey:crypto.randomUUID()})}/>}
          </>}
          {!elapsed && !staleOption && phase==='QUOTED' && <button className="primary" type="button"
            onClick={()=>next('hold')}>{authoredLabel(contract,'hold','Reserve your selection')??'Hold selection'}</button>}
          {!elapsed && phase==='HELD' && <form onSubmit={submit} className="booking-body">
            <BookingFields state={state} fields={fields} values={customer} update={update} issue={issue}/>
            <button className="primary" type="submit">{authoredLabel(contract,'review','Review booking')??'Review booking'}</button>
          </form>}
          {!elapsed && phase==='REVIEW' && <section className="booking-payment" data-field="payment">
            <h3>{authoredLabel(contract,'payment','Test payment')??'Test payment'}</h3>
            {retry==='changed' ? <p role="alert">{guidance.PAYMENT_UNKNOWN}</p> :
            retry==='unverified' ? <p role="alert">We could not verify the original test card. Change selection before trying again.</p> :
            state.processor==='stripe_connect' ? <>
              {state.stripeStarted&&!state.stripeAuthentication&&<p role="status">Stripe needs a card to finish this payment. You can retry the same payment.</p>}
              {!busy||busy==='pay'?<StripeCard key={generation.current} publicKey={state.stripePublicKey}
                accountId={state.stripeAccountId} authentication={state.stripeAuthentication} submit={submitStripe} check={check}/>:null}
            </> :
            wallet ? <>
              <p>{state.captureReady?'PayPal approval received. Confirm to finish this test payment.':'Use a PayPal sandbox account. No real money will move.'}</p>
              <button className="primary" type="button" onClick={()=>{
                if (!quote || pending.current || blocked || elapsed) return;
                void send({action:'pay',quoteId:quote.id,idempotencyKey:crypto.randomUUID(),
                  testInstrument:state.captureReady?'paypal_capture':'paypal_sandbox'});
              }}>{state.captureReady?'Confirm PayPal payment':'Pay with PayPal sandbox'}</button>
            </> :
            <SandboxPayment key={quote?.id} retryDecline={retry && retry.instrument==='decline'} onPay={decline=>{
              if (!quote || pending.current || blocked || elapsed) return;
              if (!decline) return next('pay');
              void send({action:'pay',quoteId:quote.id,idempotencyKey:crypto.randomUUID(),testInstrument:'declined_test_card'});
            }}/>}
          </section>}
          {(notice || retry==='changed' || elapsed && deadline) && <button type="button" onClick={check}>Check status</button>}
          {restart && <button type="button" onClick={()=>next('restart')}>
            {phase==='EXPIRED'||phase==='FAILED' ? 'Start again' : 'Change selection'}
          </button>}
        </fieldset>}
    </div>
  </AdaptedShell>;
}
