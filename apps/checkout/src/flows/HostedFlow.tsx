import {useEffect,useMemo,useRef,useState,type FormEvent,type CSSProperties} from 'react';
import {CustomerDetails,formatMoney} from '@lumin/contracts';
import {BookingCard,readFormDesign,type FormStep} from '@lumin/flow-ui/src/BookingCard';
import {V5ServiceTitle} from '@lumin/flow-ui/src/V5Preview';
import {installationAppearance} from '@lumin/flow-ui/src/v5-codec';
import {InstalledCalendar,InstalledFrame,InstalledGuided,InstalledPanel,InstalledSlots} from './V5Hosted';
import './guided-booking.css';
import {ConditionalCustomerFieldForm,isPaidConditionalCustomerFieldRender,validatePaidConditionalCustomerFieldAnswers,type PaidConditionalCustomerFieldRender,createFlowClient,isPaidCustomerFieldRender,validatePaidCustomerFieldAnswers,type PaidCustomerFieldRender,isPaidSimpleRender,isPaidOptionRender,canonicalPaidOptionAnswers,type PaidSimpleRender,type PaidOptionRender,FlowError,FlowSessionStartupTimeout,QuestionForm,ConfigurableQuestionForm,isConfigurable,canonicalConfigurableAnswers,answersValid,type FlowClient,type Answers} from '@lumin/flow-ui';
type Session=Awaited<ReturnType<FlowClient['conditionalCustomerFieldSession']>>;
type Availability=Awaited<ReturnType<FlowClient['availability']>>;
type Hold=Awaited<ReturnType<FlowClient['hold']>>;
type Payment=Awaited<ReturnType<FlowClient['mockPayment']>>;
type RequestBody=Parameters<FlowClient['submit']>[1]|Parameters<FlowClient['submitCustomerFields']>[1]|Parameters<FlowClient['submitConditionalCustomerFields']>[1];
const localDate=(date:Date)=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
const fieldStyle={display:'block',width:'100%',minWidth:0,maxWidth:'100%'} as const;
type InputStep=Exclude<FormStep,'payment'|'confirmation'>;
export function HostedFlow({installationId,apiUrl,localHarness=false,onUnsupportedConfig}:{installationId:string;apiUrl:string;localHarness?:boolean;onUnsupportedConfig?:()=>void}){
 const client=useMemo(()=>{try{return createFlowClient(apiUrl,localHarness);}catch{return null;}},[apiUrl,localHarness]);
 // Snapshot the visual preset once per installation. Fragment changes cannot
 // advance the customer or replace the session during an in-flight action.
 const {design,appearance}=useMemo(()=>{
  const fragment=window.location.hash??'';
  const installed=installationAppearance(fragment);
  return {design:installed?.guided??readFormDesign(fragment),appearance:installed?.value};
 },[installationId]);
 const [inputStep,setInputStep]=useState<InputStep>('service');
 const [session,setSession]=useState<Session>(),[answers,setAnswers]=useState<Answers>({}),[customerAnswers,setCustomerAnswers]=useState<Record<string,string>>({}),[name,setName]=useState(''),[email,setEmail]=useState(''),[date,setDate]=useState(''),[time,setTime]=useState(''),[availability,setAvailability]=useState<Availability>(),[loadingSlots,setLoadingSlots]=useState(false),[slotError,setSlotError]=useState(''),[retry,setRetry]=useState(0),[expired,setExpired]=useState(false),[pending,setPending]=useState<RequestBody>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[reference,setReference]=useState(''),[requestedStart,setRequestedStart]=useState(''),[hold,setHold]=useState<Hold>(),[holdExpired,setHoldExpired]=useState(false),[holdAttempted,setHoldAttempted]=useState(false),[paidRender,setPaidRender]=useState<PaidSimpleRender|PaidOptionRender|PaidCustomerFieldRender|PaidConditionalCustomerFieldRender>(),[paymentReceipt,setPaymentReceipt]=useState<Payment>(),[paymentAttempted,setPaymentAttempted]=useState(false),[selectedOption,setSelectedOption]=useState<{prompt:string;label:string}>();
 const [startupRetry,setStartupRetry]=useState(0),[startupTimedOut,setStartupTimedOut]=useState(false);
 const receiptHeading=useRef<HTMLHeadingElement>(null);
 useEffect(()=>{if(reference)receiptHeading.current?.focus();},[reference,paymentReceipt]);
 const generation=useRef(0),slotGeneration=useRef(0),pendingRef=useRef<RequestBody>(),inFlight=useRef(false);
 const secure=location.protocol==='https:',timezone=Intl.DateTimeFormat().resolvedOptions().timeZone;
 useEffect(()=>{
  const at=++generation.current;slotGeneration.current++;setSession(undefined);setPending(undefined);pendingRef.current=undefined;inFlight.current=false;setReference('');setRequestedStart('');setHold(undefined);setHoldExpired(false);setHoldAttempted(false);setPaidRender(undefined);setPaymentReceipt(undefined);setPaymentAttempted(false);setSelectedOption(undefined);setAnswers({});setCustomerAnswers({});setName('');setEmail('');setDate('');setTime('');setAvailability(undefined);setExpired(false);setError('');setStartupTimedOut(false);setBusy(false);
  setInputStep('service');
  if(!client||!secure)return;
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(installationId)){setError('This request form is unavailable.');return;}
  setBusy(true);void client.conditionalCustomerFieldSession(installationId).then(s=>{if(at===generation.current){if(Date.parse(s.expiresAt)<=Date.now())throw new FlowError('NOT_AVAILABLE');setSession(s);setPaidRender(isPaidSimpleRender(s.render)||isPaidOptionRender(s.render)||isPaidCustomerFieldRender(s.render)||isPaidConditionalCustomerFieldRender(s.render)?s.render:undefined);}}).catch(e=>{if(at===generation.current){if(e instanceof FlowError&&e.code==='UNSUPPORTED_CONFIG'&&onUnsupportedConfig)onUnsupportedConfig();else {setStartupTimedOut(e instanceof FlowSessionStartupTimeout);setError(e instanceof FlowError?e.message:'Unable to open this request form.');}}}).finally(()=>{if(at===generation.current)setBusy(false);});
  return()=>{generation.current++;slotGeneration.current++;client.invalidate();};
 },[client,installationId,secure,onUnsupportedConfig,startupRetry]);
 useEffect(()=>{
  if(!session||!client)return;
  let timer:ReturnType<typeof setTimeout>;
  const check=()=>{const remaining=Date.parse(session.expiresAt)-Date.now();if(remaining<=0){setExpired(true);slotGeneration.current++;setAvailability(undefined);setTime('');setLoadingSlots(false);setSession(undefined);client.invalidate();}else timer=setTimeout(check,Math.min(remaining,2147483647));};
  check();return()=>clearTimeout(timer);
 },[session,client]);
 useEffect(()=>{
  const at=++slotGeneration.current;setTime('');setAvailability(undefined);setSlotError('');setLoadingSlots(false);
  if(!date||!session||!client||expired||reference)return;
  const from=new Date(date+'T00:00:00');const to=new Date(from);to.setDate(to.getDate()+1);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(from.getTime())||localDate(from)!==date){setSlotError('Choose a valid date.');return;}
  setLoadingSlots(true);
  void client.availability(session.sessionToken,from.toISOString(),to.toISOString()).then(value=>{
   if(at!==slotGeneration.current)return;
   if(Date.parse(session.expiresAt)<=Date.now()){setExpired(true);return;}
   if(value.serviceId!==session.render.service.id||value.durationMinutes!==session.render.service.durationMinutes)throw new FlowError('INTERNAL_ERROR');
   setAvailability({...value,slots:value.slots.filter(slot=>Date.parse(slot.start)>Date.now())});
  }).catch(e=>{if(at===slotGeneration.current){if(e instanceof FlowError&&e.code==='UNAUTHENTICATED')setExpired(true);setSlotError(e instanceof FlowError?e.message:'Unable to load available times.');}}).finally(()=>{if(at===slotGeneration.current)setLoadingSlots(false);});
  return()=>{slotGeneration.current++;};
 },[date,session,client,expired,retry,reference]);
 useEffect(()=>{
  if(!hold)return;
  let timer:ReturnType<typeof setTimeout>;
  const check=()=>{const remaining=Date.parse(hold.expiresAt)-Date.now();if(remaining<=0)setHoldExpired(true);else timer=setTimeout(check,Math.min(remaining,2147483647));};
  check();return()=>clearTimeout(timer);
 },[hold]);
 async function reserve(){
  if(!client||!session||!reference||busy||inFlight.current||hold)return;
  if(expired||Date.parse(session.expiresAt)<=Date.now()){setExpired(true);setSession(undefined);client.invalidate();return;}
  const at=generation.current;inFlight.current=true;setBusy(true);setError('');setHoldAttempted(true);
  try{const receipt=await client.hold(session.sessionToken);if(at===generation.current){if(!/^LMN-[0-9A-F]{32}$/.test(reference)||reference!=='LMN-'+receipt.bookingId.replaceAll('-','').toUpperCase())throw new FlowError('INTERNAL_ERROR');if(Date.parse(receipt.expiresAt)<=Date.now())throw new FlowError('NOT_AVAILABLE');setHold(receipt);if(!paidRender){setSession(undefined);client.invalidate();}}}
  catch(e){if(at===generation.current){if(e instanceof FlowError&&e.code==='UNAUTHENTICATED'){setExpired(true);setSession(undefined);client.invalidate();}setError(e instanceof FlowError?e.message:'Unable to reserve the selected time. Retry the same reservation.');}}
  finally{if(at===generation.current){inFlight.current=false;setBusy(false);}}
 }
 async function testPayment(){
  if(!client||!session||!paidRender||!reference||!hold||busy||inFlight.current||paymentReceipt)return;
  if(expired||Date.parse(session.expiresAt)<=Date.now()){setExpired(true);setSession(undefined);client.invalidate();return;}
  // Replaying an ambiguous payment can reconcile a consumed hold after expiry.
  if(!paymentAttempted&&(holdExpired||Date.parse(hold.expiresAt)<=Date.now())){setHoldExpired(true);return;}
  const at=generation.current;inFlight.current=true;setBusy(true);setError('');setPaymentAttempted(true);
  try{const receipt=await client.mockPayment(session.sessionToken);if(at===generation.current){if(receipt.bookingId.toLowerCase()!==hold.bookingId.toLowerCase()||reference!=='LMN-'+receipt.bookingId.replaceAll('-','').toUpperCase())throw new FlowError('INTERNAL_ERROR');setPaymentReceipt(receipt);setSession(undefined);client.invalidate();}}
  catch(e){if(at===generation.current){if(e instanceof FlowError&&e.code==='UNAUTHENTICATED'){setExpired(true);setSession(undefined);client.invalidate();}setError(e instanceof FlowError?e.message:'Unable to verify the test payment. Retry the same test payment.');}}
  finally{if(at===generation.current){inFlight.current=false;setBusy(false);}}
 }
 async function submit(e:FormEvent){
  e.preventDefault();if(!client||!session||busy||inFlight.current||reference)return;
  if(expired||Date.parse(session.expiresAt)<=Date.now()){setExpired(true);setError('Your session expired. Reload this page to start again.');return;}
  const at=generation.current;setError('');let body=pendingRef.current;
  if(!body){let accepted=answers;let valid=false;let acceptedInformation:Record<string,string>|undefined;
   if(isPaidCustomerFieldRender(session.render)||isPaidConditionalCustomerFieldRender(session.render)){
    try{acceptedInformation=isPaidConditionalCustomerFieldRender(session.render)?validatePaidConditionalCustomerFieldAnswers(session.render,customerAnswers):validatePaidCustomerFieldAnswers(session.render,customerAnswers);}catch{setError('Complete the required customer information using the published field limits.');return;}
    accepted={};valid=Object.keys(answers).length===0;
   }else try{if(isPaidSimpleRender(session.render)){accepted={};valid=Object.keys(answers).length===0;}else if(isPaidOptionRender(session.render)){accepted=canonicalPaidOptionAnswers(session.render,answers);valid=true;}else if(isConfigurable(session.render)){accepted=canonicalConfigurableAnswers(session.render,answers);valid=true;}else valid=answersValid(session.render.service,session.render.config,answers);}catch{}
   if(!valid||!name.trim()||!email.trim()||loadingSlots||!availability?.slots.some(slot=>slot.start===time&&Date.parse(slot.start)>Date.now())){setError('Complete the required answers and choose an available future time.');return;}
   if(isPaidOptionRender(session.render)){const question=session.render.service.questions[0],choice=question.choices.find(choice=>choice.id===accepted[question.id]?.choiceIds?.[0]);if(!choice){setError('Choose a published option before sending your request.');return;}setSelectedOption({prompt:question.prompt,label:choice.label});}
   const common={idempotencyKey:crypto.randomUUID(),answers:structuredClone(accepted),customer:{name:name.trim(),email:email.trim()},requestedStart:new Date(time).toISOString()};
   body=acceptedInformation?(isPaidConditionalCustomerFieldRender(session.render)?{...common,schemaVersion:3,answers:{},customerAnswers:structuredClone(acceptedInformation)}:{...common,schemaVersion:2,answers:{},customerAnswers:structuredClone(acceptedInformation)}):common;pendingRef.current=body;setPending(body);
  }
  inFlight.current=true;setBusy(true);
  try{const result='schemaVersion' in body?(body.schemaVersion===3?await client.submitConditionalCustomerFields(session.sessionToken,body):await client.submitCustomerFields(session.sessionToken,body)):await client.submit(session.sessionToken,body);if(at===generation.current){setReference(result.reference);setRequestedStart(body.requestedStart);setDate('');setAnswers({});setCustomerAnswers({});setName('');setEmail('');setTime('');setPending(undefined);pendingRef.current=undefined;}}
  catch(e){if(at===generation.current){if(e instanceof FlowError&&e.code==='UNAUTHENTICATED')setExpired(true);setError(e instanceof FlowError?e.message:'Unable to save the request. Retry the same request.');}}
  finally{if(at===generation.current){inFlight.current=false;setBusy(false);}}
 }
 const publication=paidRender&&(isPaidSimpleRender(paidRender)||isPaidCustomerFieldRender(paidRender)||isPaidConditionalCustomerFieldRender(paidRender))?paidRender.publication:undefined;
 const paidDetails=paidRender?<><p>Service: {paidRender.service.name}</p><p>Published service price: {formatMoney(paidRender.service.price)}</p><p>Staging test mode. Payments are simulated; no real money is charged.</p>{selectedOption&&<p>Selected option ({selectedOption.prompt}): {selectedOption.label}</p>}</>:null;
 const guided=design&&paidRender&&isPaidSimpleRender(paidRender)&&publication;
 // Keep the same inputs, recovery actions and authority checks in both layouts.
 const chooseDate=(stamp:string)=>{slotGeneration.current++;setTime('');setAvailability(undefined);setDate(stamp);};
 const formatSlot=(stamp:string)=>new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(new Date(stamp));
 const contactFields=<>
   <label data-v5={appearance?'field':undefined}>Your name<input style={fieldStyle} required maxLength={200} autoComplete="name" value={name} onChange={e=>setName(e.target.value)}/></label>
   <label data-v5={appearance?'field':undefined}>Email<input style={fieldStyle} type="email" required maxLength={254} autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)}/></label>
 </>;
 const timeFields=<>
   <label data-v5={appearance?'field':undefined}>Requested date<input style={fieldStyle} type="date" required min={localDate(new Date())} value={date} onChange={e=>chooseDate(e.target.value)}/></label>
   {appearance&&<InstalledCalendar value={appearance} date={date} today={localDate(new Date())} choose={chooseDate}/>}
   {appearance&&availability&&<InstalledSlots slots={availability.slots} selected={time} choose={setTime} format={formatSlot}/>}
   <p id="slot-timezone">Times shown in {timezone}. No payment is taken and no time is reserved by this request.</p>
   <label data-v5={appearance?'field':undefined}>Available time<select style={fieldStyle} required aria-describedby="slot-timezone" disabled={loadingSlots||!availability?.slots.length} value={time} onChange={e=>setTime(e.target.value)}><option value="">Choose an available time</option>{availability?.slots.map(slot=><option key={slot.start} value={slot.start}>{formatSlot(slot.start)}</option>)}</select></label>
   {loadingSlots&&<p role="status">Loading available times…</p>}
   {availability&&!availability.slots.length&&<p role="status">No available times on this date. Choose another date.</p>}
   {slotError&&<><p role="alert">{slotError}</p><button data-v5={appearance?'button':undefined} type="button" onClick={()=>setRetry(value=>value+1)}>Retry available times</button></>}
 </>;
 const receiptMessage=paymentReceipt?'Test booking confirmed':'Request saved';
 const receiptTitle=guided?<h3 ref={receiptHeading} tabIndex={-1}>{receiptMessage}</h3>:<h1 ref={receiptHeading} tabIndex={-1}>{receiptMessage}</h1>;
 const receipt=paymentReceipt?<section data-v5={appearance?'summary':undefined}>
   {receiptTitle}
   <p>Reference: <strong>{reference}</strong></p>
   {paidDetails}
   <p>Selected time: {new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(requestedStart))} ({timezone}).</p>
   <p>The server confirmed this booking with a simulated staging payment. No real payment was taken.</p></section>:reference?<section data-v5={appearance?hold?'checkout':'summary':undefined}>
   <InstalledPanel part={appearance&&hold?'summary':undefined}>
   {receiptTitle}
   {paidDetails}
   <p>Reference: <strong>{reference}</strong></p>
   <p>Selected time: {new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(requestedStart))} ({timezone}).</p>
   <p>{paymentAttempted?'Your request is unconfirmed here. Test payment status is unverified. No real payment was taken.':'Your request is unconfirmed. No payment was taken.'}</p>
   </InstalledPanel>
   {hold?<InstalledPanel part={appearance?'payment':undefined}>{paymentAttempted?
   <p role="status">Reservation was reported until {new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(hold.expiresAt))} ({timezone}). Current reservation and confirmation status are unverified.</p>:holdExpired?
   <p role="status">The temporary reservation's reported expiry has passed. Your request remains saved and unconfirmed.</p>:
   <p role="status">Selected time temporarily reserved until {new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(hold.expiresAt))} ({timezone}). This is an active hold, not a confirmed booking.</p>}{paidRender&&!expired&&session&&<>
   <button data-v5={appearance?'button':undefined} type="button" className={guided?'bl-next':undefined} disabled={busy||(!paymentAttempted&&(holdExpired||Date.parse(hold.expiresAt)<=Date.now()))} onClick={testPayment}>{busy?'Processing test payment…':paymentAttempted?'Retry the same test payment':'Make staging test payment'}</button>{paymentAttempted&&
   <p>Test payment and confirmation status are unverified. Retry safely using the same saved request.</p>}</>}{paidRender&&expired&&
   <p role="alert">Your session expired. Your request remains saved. {paymentAttempted?'Test payment and confirmation status are unverified. Contact the business to check your saved request.':'Contact the business for help with your saved request.'}</p>}</InstalledPanel>:<>
   <p>{holdAttempted?'Reservation status is unverified. Retry safely to check the same reservation.':'No reservation has been requested. Availability is not guaranteed until a reservation succeeds.'}</p>{expired?
   <p role="alert">Your session expired. Your request remains saved. {holdAttempted?'Reservation status is unverified. Contact the business to check your saved request.':'Contact the business for help with your saved request.'}</p>:
   <button data-v5={appearance?'button':undefined} type="button" className={guided?'bl-next':undefined} disabled={busy||!session} onClick={reserve}>{busy?'Reserving…':holdAttempted?'Retry reservation of selected time':'Reserve selected time'}</button>}</>}</section>:null;
 if(secure&&client&&design&&guided&&paidRender){
  // Payment and confirmation are reached only via a verified hold and receipt.
  const step:FormStep=paymentReceipt?'confirmation':hold?'payment':reference?'review':inputStep;
  const first=design.contactFirst?'customer':'schedule';
  const second=design.contactFirst?'schedule':'customer';
  const previous=inputStep==='review'?second:inputStep===second?first:'service';
  function show(next:InputStep){
   if(inFlight.current||pendingRef.current||expired||reference)return;
   setError('');
   setInputStep(next);
  }
  function advance(event:FormEvent<HTMLFormElement>){
   event.preventDefault();
   if(busy||expired||inFlight.current||reference||!session)return;
   // A lost acknowledgement can only retry the original frozen request.
   if(pendingRef.current){
    if(inputStep==='review')void submit(event);
    return;
   }
   if(!event.currentTarget.reportValidity())return;
   if(inputStep==='service'){show(first);return;}
   if(inputStep==='customer'||inputStep==='review'){
    if(!CustomerDetails.safeParse({name:name.trim(),email:email.trim()}).success||name.trim().length>200||email.trim().length>254){
     show('customer');
     setError(!name.trim()||name.trim().length>200?'Enter your name.':'Enter a valid email address.');
     return;
    }
   }
   if(inputStep==='schedule'||inputStep==='review'){
    if(loadingSlots||!availability?.slots.some(slot=>slot.start===time&&Date.parse(slot.start)>Date.now())){
     show('schedule');
     if(time)setRetry(revision=>revision+1);
     setError('Choose an available future time.');
     return;
    }
   }
   if(inputStep==='review'){void submit(event);return;}
   show(inputStep===first?second:'review');
  }
  const contents=<>
     {receipt??(expired?<p role="alert">Your session expired. Reload this page to start again.</p>:
      <form key={inputStep} onSubmit={advance}>
       {(inputStep==='service'||inputStep==='review')&&<>
        {appearance&&inputStep==='service'?<V5ServiceTitle level="h3" title={paidRender.service.name}
          price={formatMoney(paidRender.service.price)+' '+paidRender.service.price.currency}
          duration={paidRender.service.durationMinutes}/>:<div className="guided-offer" data-v5={appearance?'summary':undefined}>
         <strong>{paidRender.service.name}</strong>
         <span>{paidRender.service.durationMinutes} min</span>
         <strong data-v5={appearance?'price':undefined}>{formatMoney(paidRender.service.price)} {paidRender.service.price.currency}</strong>
        </div>}
        {inputStep==='review'&&<>
         <p>{new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(time))} ({timezone})</p>
         <p>{name.trim()}<br/>{email.trim()}</p>
         <p>{pending?'Your original details are kept for a safe retry.':'Sending this request does not reserve the time. Reserve it before making the test payment.'}</p>
        </>}
        <p>Staging test payment only. No real money is charged.</p>
       </>}
       {inputStep==='schedule'&&<fieldset disabled={busy}>{timeFields}</fieldset>}
       {inputStep==='customer'&&<fieldset disabled={busy}>{contactFields}</fieldset>}
       <div className="bl-controls">
        {inputStep!=='service'&&!pending&&<button data-v5={appearance?'back':undefined} type="button" className="bl-back" disabled={busy} onClick={()=>show(previous)}>Back</button>}
        <button data-v5={appearance?'button':undefined} type="submit" className="bl-next" disabled={busy||(inputStep==='schedule'&&(loadingSlots||!time))}>
         {inputStep!=='review'?'Continue':busy?'Saving…':pending?'Retry the same request':'Send unconfirmed request'}
        </button>
       </div>
      </form>)}
     {error&&<p role="alert">{error}</p>}
  </>;
  if(appearance)return <InstalledGuided value={appearance} step={step} design={design} name={guided.name}>
    {contents}
  </InstalledGuided>;
  return <div className="checkout-root">
   <main className="guided-booking">
    <h1>{guided.name}</h1>
    <BookingCard design={design} step={step} accent={guided.presentation.accentColor} compact={guided.presentation.layout==='compact'}>
      {contents}
    </BookingCard>
   </main>
  </div>;
 }
 const contents=<><p>Request form{localHarness?' · Local harness':''}</p>{!secure?<section><h1>Secure customer page required</h1><p>This request form must open on its published HTTPS site. Local HTTP does not demonstrate a customer session.</p></section>:!client?<p role="alert">The request service is not configured.</p>:receipt?receipt:session?<form onSubmit={submit}><h1 data-v5={appearance?'title':undefined}>{publication?.name ?? session.render.service.name}</h1>{paidDetails}<p>{paidRender?isPaidOptionRender(paidRender)?'Choose an option and an available time to request. Reserve it before making an explicit staging test payment.':'Choose an available time to request. Reserve it before making an explicit staging test payment.':'Answer the questions and choose an available time to request. The business must confirm your request.'}</p>{expired&&<p role="alert">Your session expired. Reload this page to start again.</p>}{isPaidSimpleRender(session.render)||isPaidCustomerFieldRender(session.render)||isPaidConditionalCustomerFieldRender(session.render)?null:isPaidOptionRender(session.render)?<fieldset disabled={busy||!!pending||expired} style={{minWidth:0}}><label data-v5={appearance?'field':undefined}>{session.render.service.questions[0].prompt}<select style={fieldStyle} required value={answers[session.render.service.questions[0].id]?.choiceIds?.[0]??''} onChange={event=>{if(!isPaidOptionRender(session.render))return;const question=session.render.service.questions[0];if(event.target.value==='')setAnswers({});else if(question.choices.some(choice=>choice.id===event.target.value))setAnswers({[question.id]:{choiceIds:[event.target.value]}});}}><option value="">Choose an option</option>{session.render.service.questions[0].choices.map(choice=><option key={choice.id} value={choice.id}>{choice.label}</option>)}</select></label></fieldset>:isConfigurable(session.render)?<ConfigurableQuestionForm render={session.render} answers={answers} onChange={setAnswers} disabled={busy||!!pending||expired}/>:<QuestionForm service={session.render.service} config={session.render.config} answers={answers} onChange={setAnswers} disabled={busy||!!pending||expired}/>}<fieldset disabled={busy||!!pending||expired} style={{minWidth:0}}>{contactFields}{isPaidConditionalCustomerFieldRender(session.render)&&<ConditionalCustomerFieldForm configuration={{schemaVersion:3,customerFields:session.render.customerFields}} answers={customerAnswers} onChange={setCustomerAnswers} disabled={busy||!!pending||expired}/>} {isPaidCustomerFieldRender(session.render)&&session.render.customerFields.map(field=><label data-v5={appearance?'field':undefined} key={field.id}>{field.label}{!field.required&&<span> (optional)</span>}<input style={fieldStyle} type="text" autoComplete="off" required={field.required} maxLength={field.maxLength} value={customerAnswers[field.id]??''} onChange={event=>setCustomerAnswers(current=>({...current,[field.id]:event.target.value}))}/></label>)}{timeFields}</fieldset><button data-v5={appearance?'button':undefined} disabled={busy||expired||(!pending&&(!time||loadingSlots))}>{busy?'Saving…':pending?'Retry the same request':'Send unconfirmed request'}</button>{pending&&!busy&&<p>Your original answers are kept for a safe retry.</p>}</form>:null}{expired&&!session&&!reference&&<p role="alert">Your session expired. Reload this page to start again.</p>}{busy&&!session&&!reference&&<p role="status">Opening request form…</p>}{error&&<p role="alert">{error}</p>}{startupTimedOut&&!session&&!reference&&<section><p>A temporary session may have been issued. Opening the form does not submit a booking, reserve a time or take payment. Retry only if you want to open a new temporary session.</p><button data-v5={appearance?'button':undefined} type="button" disabled={busy} onClick={()=>{if(!busy)setStartupRetry(value=>value+1);}}>Retry opening form</button></section>}</>;
 if(appearance&&secure&&client&&(session||reference)){
  // Questions, contact and time are a single form here. A request receipt
  // cannot advance the payment phase or claim a confirmed appointment.
  const phaseText=paymentReceipt?'Confirmation':paymentAttempted?'Payment result unverified':
    holdExpired?'Reservation expired':hold?'Temporary reservation':reference?'Request saved, unconfirmed':'Complete your request';
  return <InstalledFrame value={appearance} index={0} phaseText={phaseText}
    steps={[{id:'request',kind:'request',label:publication?.name ?? paidRender?.service.name ?? 'Request details'}]}>
    {contents}
  </InstalledFrame>;
 }
 return <div className="checkout-root"><main className={`checkout-card hosted-flow-card ${publication ? `paid-form-layout-${publication.presentation.layout}` : ''}`} style={{minWidth:0,overflowWrap:'anywhere',...(publication ? {'--accent':publication.presentation.accentColor} : {})} as CSSProperties}>
   {contents}
 </main></div>;
}
