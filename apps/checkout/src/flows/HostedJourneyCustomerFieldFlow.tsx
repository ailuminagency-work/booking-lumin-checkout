import {useEffect,useId,useMemo,useRef,useState,type CSSProperties} from 'react';
import {createRuntimeClient,PaidJourneyCustomerFieldHoldError,PaidJourneyCustomerFieldPaymentError,type PublicRuntimeConfig,type PaidJourneyCustomerFieldSession,type PaidJourneyCustomerFieldAvailability,type PaidJourneyCustomerFieldHoldReceipt,type PaidJourneyCustomerFieldPaymentReceipt} from '@lumin/runtime-client';
import {formatMoney} from '@lumin/contracts';
import {PaidJourneyCustomerFieldPaymentStatus,PaidJourneyCustomerFieldRender,resolvePaidJourneyCustomerFieldVisibility,validatePaidJourneyCustomerFieldAnswers} from '@lumin/workflow';
import {paymentRecoveryKey,readStoredPaymentRecovery,retainPaymentRecovery} from './paymentRecoveryStorage';

const bounded:CSSProperties={width:'100%',maxWidth:'100%',minWidth:0,boxSizing:'border-box',overflowWrap:'anywhere'};
/** Published V9 form with explicit scheduling and draft holds; explicit test payment never moves real money. */
export function HostedJourneyCustomerFieldFlow({installationId,config}:{installationId:string;config:PublicRuntimeConfig}){
 const fieldPrefix=useId();
 const origin=location.origin;
 const context=JSON.stringify([installationId,origin,config.environment,config.mode,config.flowApiOrigin,config.supabaseUrl,config.supabasePublishableKey,config.tenantId]);
 const recoveryKey=paymentRecoveryKey(config.flowApiOrigin??'',origin,installationId);
 const current=useRef(context);current.current=context;
 const epoch=useRef(0);
 const client=useMemo(()=>{try{
  if(config.environment!=='staging'||config.mode!=='supabase'||!config.flowApiOrigin||location.protocol!=='https:')return null;
  return createRuntimeClient({url:config.supabaseUrl,publishableKey:config.supabasePublishableKey,tenantId:config.tenantId,bookingApiOrigin:config.flowApiOrigin});
 }catch{return null;}},[context]);
 const [receipt,setReceipt]=useState<{context:string;render:PaidJourneyCustomerFieldRender}|null>(null);
 const [message,setMessage]=useState(''),[loading,setLoading]=useState(false),[reload,setReload]=useState(0);
 const [answers,setAnswers]=useState<Record<string,string>>({}),[stage,setStage]=useState(0);
 const heading=useRef<HTMLHeadingElement>(null);
 const attempted=useRef(false),actionBusy=useRef(false),actionController=useRef<AbortController|null>(null);
 const capability=useRef<{context:string;value:PaidJourneyCustomerFieldSession}|null>(null);
 const [sessionPhase,setSessionPhase]=useState<'idle'|'checking'|'issued'|'unknown'|'expired'|'blocked'>('idle');
 const [sessionExpiry,setSessionExpiry]=useState<string|null>(null),[scheduleMessage,setScheduleMessage]=useState('');
 const [day,setDay]=useState(()=>new Date(Date.now()+86400000).toISOString().slice(0,10));
 const [availability,setAvailability]=useState<{context:string;day:string;value:PaidJourneyCustomerFieldAvailability}|null>(null);
 const [chosen,setChosen]=useState<string|null>(null);
 const scheduleResult=useRef<HTMLDivElement>(null),holdResult=useRef<HTMLDivElement>(null);
 const holdAttempted=useRef(false),holdController=useRef<AbortController|null>(null),holdBusy=useRef(false);
 const [holdPhase,setHoldPhase]=useState<'idle'|'holding'|'held'|'unknown'|'expired'|'blocked'|'rejected'>('idle');
 const [holdMessage,setHoldMessage]=useState(''),[holdReceipt,setHoldReceipt]=useState<{context:string;value:PaidJourneyCustomerFieldHoldReceipt}|null>(null);
 const paymentCapability=useRef<{context:string;session:PaidJourneyCustomerFieldSession}|null>(null),paymentController=useRef<AbortController|null>(null),paymentBusy=useRef(false),paymentFence=useRef(false),paymentOccurred=useRef(false);
 const [paymentPhase,setPaymentPhaseState]=useState<'idle'|'preparing'|'paying'|'confirmed'|'unknown'|'blocked'|'rejected'|'expired'>('idle'),[paymentMessage,setPaymentMessage]=useState('');
 const [paymentReceipt,setPaymentReceipt]=useState<{context:string;value:PaidJourneyCustomerFieldPaymentReceipt}|null>(null),paymentResult=useRef<HTMLDivElement>(null);
 const paymentPhaseRef=useRef(paymentPhase);
 function setPaymentPhase(phase:typeof paymentPhase){
  paymentPhaseRef.current=phase;
  setPaymentPhaseState(phase);
 }
 function settleExpiredPaymentPreparation(){
  if(paymentPhaseRef.current!=='preparing')return;
  setPaymentPhase('expired');
  setPaymentMessage('The draft hold or session expired during preparation. No TEST payment was sent by this request.');
 }
 const [storageReadable,setStorageReadable]=useState(false);
 const paymentViewContext=useRef<string|null>(null);
 const statusTarget=useRef<{
  context:string;token:string;expiresAt:string;
  expected?:{reference:string;versionId:string;serviceId:string;amount:number;currency:string};
 }|null>(null);
 const statusController=useRef<AbortController|null>(null);
 const [statusCheck,setStatusCheck]=useState<'idle'|'checking'|'unverified'|'failed'|'timeout'|'not_ready'>('idle');
 const [recoveredPayment,setRecoveredPayment]=useState<{context:string;reference:string;amount:number;currency:string}|null>(null);
 function clearPaymentStatus(){
  statusController.current?.abort();
  statusController.current=null;
  statusTarget.current=null;
 }
 const reloadFailure=()=>paymentOccurred.current?'Published form could not be verified. An earlier test payment or confirmation may exist. No real payment was made.':holdAttempted.current?'Published form could not be verified. An earlier draft reservation may exist. No payment or confirmation was made.':'Published form could not be verified. No booking or payment was made.';
 const [customer,setCustomer]=useState({context,name:'',email:''});
 const holdLocked=holdAttempted.current||holdBusy.current;
 const clearPrivate=()=>{setCustomer({context:current.current,name:'',email:''});setAnswers({});};
 useEffect(()=>{
  const run=++epoch.current,captured=context,controller=new AbortController();let live=true;
  const active=()=>live&&run===epoch.current&&current.current===captured&&!controller.signal.aborted;
  clearPaymentStatus();setStatusCheck('idle');setRecoveredPayment(null);
  const retained=client?readStoredPaymentRecovery(recoveryKey):{state:'unavailable'} as const;
  const restored=retained.state==='ready'||retained.state==='terminal';
  paymentViewContext.current=captured;
  setStorageReadable(retained.state!=='unavailable');
  if(restored){
   attempted.current=true;holdAttempted.current=true;paymentOccurred.current=true;paymentFence.current=true;
  }
  if(retained.state==='ready')statusTarget.current={context:captured,...retained.credential};
  paymentController.current?.abort();paymentBusy.current=false;paymentCapability.current=null;setPaymentReceipt(null);
  if(retained.state==='ready'){
   setPaymentPhase('unknown');
   setPaymentMessage('An earlier TEST payment may have confirmed. Check its status here. No real payment was made.');
  }else if(retained.state==='terminal'){
   setPaymentPhase('expired');
   setPaymentMessage('The earlier TEST payment is unverified. Its recovery is unavailable. Do not repeat it. No real payment was made.');
  }else{
   setPaymentPhase(paymentOccurred.current?'blocked':'idle');
   setPaymentMessage(client&&retained.state==='unavailable'?'This tab could not read payment recovery storage. Reload the preview after allowing storage.':'');
  }
  holdController.current?.abort();holdBusy.current=false;setHoldReceipt(null);setHoldMessage('');setHoldPhase(holdAttempted.current?'blocked':'idle');setCustomer({context:captured,name:'',email:''});
  actionController.current?.abort();actionBusy.current=false;capability.current=null;setSessionExpiry(retained.state==='ready'?retained.credential.expiresAt:null);setAvailability(null);setChosen(null);setScheduleMessage('');setSessionPhase(attempted.current?'blocked':'idle');
  setReceipt(null);setAnswers({});setStage(0);setMessage('');setLoading(Boolean(client));
  if(!client){setMessage('This published preview requires connected HTTPS staging.');return;}
  const timer=setTimeout(()=>{if(active()){controller.abort();setLoading(false);setMessage(reloadFailure());}},30000);
  void client.loadPaidJourneyCustomerFieldRender(installationId,{origin,signal:controller.signal}).then(value=>{
   if(active()){const parsed=PaidJourneyCustomerFieldRender.safeParse(value);if(parsed.success)setReceipt({context:captured,render:parsed.data});else setMessage(reloadFailure());setLoading(false);}
  },()=>{if(active()){setLoading(false);setMessage(reloadFailure());}}).finally(()=>clearTimeout(timer));
  return()=>{live=false;epoch.current++;controller.abort();actionController.current?.abort();holdController.current?.abort();paymentController.current?.abort();clearPaymentStatus();paymentCapability.current=null;capability.current=null;clearTimeout(timer);};
 },[client,context,recoveryKey,reload]);
 const published=receipt?.context===context?receipt.render:null;
 const stages=published?.form.journey.stages.filter(value=>value.enabled)??[];
 const selected=stages[stage];
 const visible=published?resolvePaidJourneyCustomerFieldVisibility(published,answers):[];
 function change(id:string,value:string){
  if(!published||holdAttempted.current||holdBusy.current)return;
  // Rebuild in definition order so a hidden answer and all of its descendants are forgotten.
  const proposed={...answers,[id]:value},next:Record<string,string>={};
  try{for(const field of published.form.customerFields){
   if(resolvePaidJourneyCustomerFieldVisibility(published,next).includes(field.id)&&Object.hasOwn(proposed,field.id))next[field.id]=proposed[field.id]!;
  }
  resolvePaidJourneyCustomerFieldVisibility(published,next);setAnswers(next);}catch{/* Invalid local text never becomes a valid preview answer. */}
 }
 function move(index:number){setStage(index);requestAnimationFrame(()=>heading.current?.focus());}
 useEffect(()=>{
  if(!sessionExpiry)return;
  const timer=setTimeout(()=>{
   if(current.current!==context)return;
   readStoredPaymentRecovery(recoveryKey);
   capability.current=null;paymentCapability.current=null;
   paymentController.current?.abort();paymentBusy.current=false;
   clearPaymentStatus();setStatusCheck('idle');setRecoveredPayment(null);
   settleExpiredPaymentPreparation();
   if(paymentOccurred.current&&paymentPhaseRef.current!=='expired'){
    const previouslyConfirmed=paymentPhaseRef.current==='confirmed';
    setPaymentReceipt(null);setPaymentPhase('expired');
    setPaymentMessage(previouslyConfirmed
     ?'A TEST confirmation was previously verified. This session expired and its current state has not been rechecked. No real payment was made.'
     :'The test payment result is unverified after session expiry. It may have confirmed. Do not repeat it. No real payment was made.');
   }
   actionController.current?.abort();holdController.current?.abort();holdBusy.current=false;clearPrivate();
   if(holdAttempted.current){
    setHoldPhase('expired');setHoldReceipt(null);
    setHoldMessage(paymentOccurred.current?'The original session expired. No new session or real payment was started.':'The scheduling capability expired. A draft may exist; no automatic retry, payment or confirmation was made.');
   }
   actionBusy.current=false;setAvailability(null);setChosen(null);setSessionPhase('expired');
   setScheduleMessage(paymentOccurred.current?'The original session expired. Prior test payment state has not been rechecked. No new session was started.':holdAttempted.current?'The scheduling capability expired. An earlier draft reservation may exist. No new session was started.':'This scheduling session expired. No time was reserved and no new session was started.');
  },Math.max(0,Date.parse(sessionExpiry)-Date.now()));
  return()=>clearTimeout(timer);
 },[sessionExpiry,context,recoveryKey]);
 async function checkTimes(){
  if(!client||!storageReadable||!published||holdAttempted.current||holdBusy.current||actionBusy.current||!/^\d{4}-\d{2}-\d{2}$/.test(day))return;
  const from=new Date(day+'T00:00:00.000Z');if(!Number.isFinite(from.getTime())||from.toISOString().slice(0,10)!==day)return;
  const captured=context,run=epoch.current,selectedDay=day,controller=new AbortController();actionController.current=controller;actionBusy.current=true;
  const active=()=>current.current===captured&&epoch.current===run&&!controller.signal.aborted;
  setSessionPhase('checking');setScheduleMessage('');setAvailability(null);setChosen(null);
  const timer=setTimeout(()=>{if(active()){controller.abort();actionBusy.current=false;setSessionPhase(capability.current?'issued':'unknown');setScheduleMessage(capability.current?'Available times could not be read. You may explicitly check again using this same session.':'Session creation could not be verified. Do not repeat it. No booking or payment was made.');}},30000);
  try{
   let stored=capability.current?.context===captured?capability.current.value:null;
   if(!stored){
    if(attempted.current){if(active()){setSessionPhase('blocked');setScheduleMessage('A session was already started in this view. It will not be repeated or reconciled by reloading the preview.');}return;}
    attempted.current=true;
    stored=await client.issuePaidJourneyCustomerFieldSession(installationId,{origin,signal:controller.signal});
    if(!active())return;
    const parsed=PaidJourneyCustomerFieldRender.safeParse(stored.render);
    if(!parsed.success||JSON.stringify(parsed.data)!==JSON.stringify(published)||stored.installationId!==installationId)throw new Error('Incompatible session');
    capability.current={context:captured,value:stored};setSessionExpiry(stored.expiresAt);
   }
   if(Date.parse(stored.expiresAt)<=Date.now()){if(active()){setSessionPhase('expired');setScheduleMessage('This scheduling session expired. No time was reserved.');}return;}
   const value=await client.readPaidJourneyCustomerFieldAvailability(stored,{from:from.toISOString(),to:new Date(from.getTime()+86400000).toISOString()},{origin,signal:controller.signal});
   if(!active())return;
   setAvailability({context:captured,day:selectedDay,value});setSessionPhase('issued');setScheduleMessage(value.slots.length?'Available when checked. Choose a time locally; it is not reserved.':'No available times were returned for this UTC date.');requestAnimationFrame(()=>{if(active())scheduleResult.current?.focus();});
  }catch{if(active()){const stored=capability.current;setSessionPhase(stored?'issued':'unknown');setScheduleMessage(stored?'Available times could not be verified. You may explicitly check again using the same session. No time was reserved.':'Session creation could not be verified. Do not repeat it. No booking or payment was made.');}}
  finally{clearTimeout(timer);if(current.current===captured&&epoch.current===run){actionBusy.current=false;if(!controller.signal.aborted)actionController.current=null;}}
 }
 useEffect(()=>{
  const saved=holdReceipt?.context===context?holdReceipt.value:null;if(!saved||paymentPhase==='confirmed')return;
  const timer=setTimeout(()=>{
   if(current.current!==context)return;
   setHoldPhase('expired');setHoldReceipt(null);setAvailability(null);setChosen(null);
   capability.current=null;paymentCapability.current=null;
   paymentController.current?.abort();paymentBusy.current=false;clearPrivate();
   settleExpiredPaymentPreparation();
   if(paymentOccurred.current&&paymentPhaseRef.current!=='expired'){
    setPaymentReceipt(null);setPaymentPhase('unknown');
    setPaymentMessage('The test payment result is unverified after the original hold deadline. It may have confirmed. Do not repeat it. No real payment was made.');
   }
   setHoldMessage(paymentOccurred.current?'The original hold deadline passed. Test payment state has not been rechecked.':'The hold receipt expired. Current server status has not been rechecked. No payment or confirmation was made.');
  },Math.max(0,Date.parse(saved.expiresAt)-Date.now()));
  return()=>clearTimeout(timer);
 },[holdReceipt,context,paymentPhase]);
 async function requestHold(){
  const stored=capability.current?.context===context?capability.current.value:null,slot=availability?.context===context&&availability.day===day?availability.value.slots.find(value=>value.start===chosen):undefined;
  if(!client||!storageReadable||!published||!stored||!slot||holdAttempted.current||holdBusy.current||actionBusy.current)return;
  const details=customer.context===context?customer:{name:'',email:''};
  const clean=(value:string,max:number)=>value.length>0&&value.length<=max&&value===value.trim()&&!/[\u0000-\u001f\u007f-\u009f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/u.test(value);
  if(!clean(details.name,200)||!clean(details.email,254)||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(details.email)){setHoldMessage('Enter a name and valid email before requesting a draft reservation.');return;}
  let validated:Readonly<Record<string,string>>;try{validated=validatePaidJourneyCustomerFieldAnswers(published,answers);}catch{setHoldMessage('Complete the required published questions before requesting a draft reservation. Go back to review your answers.');return;}
  const captured=context,run=epoch.current,controller=new AbortController(),key='v9_checkout_'+crypto.randomUUID();
  holdAttempted.current=true;holdBusy.current=true;holdController.current=controller;setHoldPhase('holding');setHoldMessage('Requesting a draft reservation. Payment and confirmation remain unavailable.');
  const active=()=>current.current===captured&&epoch.current===run&&!controller.signal.aborted;
  const unknown=()=>{capability.current=null;setAvailability(null);setChosen(null);clearPrivate();setHoldPhase('unknown');setHoldMessage('Reservation response is unverified. A draft and hold may exist. Do not repeat this request. No payment or confirmation was made.');};
  const timer=setTimeout(()=>{if(active()){controller.abort();holdBusy.current=false;unknown();}},30000);
  try{
   const value=await client.holdPaidJourneyCustomerFieldSlot(stored,slot,{schemaVersion:2,idempotencyKey:key,requestedStart:slot.start,customer:{name:details.name,email:details.email},answers:validated},{origin,signal:controller.signal});
   if(!active())return;
   setHoldReceipt({context:captured,value});setHoldPhase('held');setHoldMessage('Draft reservation received. It is not confirmed. Only an explicit test payment can request simulated confirmation.');setScheduleMessage('The selected time has a verified draft hold receipt. It is not a confirmed booking.');capability.current=null;paymentCapability.current={context:captured,session:stored};clearPrivate();requestAnimationFrame(()=>{if(active())holdResult.current?.focus();});
  }catch(error){if(active()){if(error instanceof PaidJourneyCustomerFieldHoldError&&error.delivery==='rejected'){setAvailability(null);setChosen(null);clearPrivate();if(capability.current?.context===captured&&Date.parse(stored.expiresAt)>Date.now()){setHoldPhase('rejected');setHoldMessage('The reservation request was rejected. No verified hold was accepted. You may explicitly check other times using this same session.');}else{capability.current=null;setHoldPhase('expired');setHoldMessage('The reservation request was rejected and the session is no longer valid. This view will not start another session.');}}else unknown();}}
  finally{clearTimeout(timer);if(current.current===captured&&epoch.current===run){holdBusy.current=false;if(!controller.signal.aborted)holdController.current=null;}}
 }
 async function simulatePayment(){
  const stored=paymentCapability.current?.context===context?paymentCapability.current.session:null,held=holdReceipt?.context===context?holdReceipt.value:null;
  if(!client||!storageReadable||!stored||!held||holdPhase!=='held'||paymentBusy.current||paymentFence.current||!['idle','rejected'].includes(paymentPhase)||Date.parse(held.expiresAt)<=Date.now()||Date.parse(stored.expiresAt)<=Date.now())return;
  const captured=context,run=epoch.current,controller=new AbortController();paymentController.current=controller;paymentBusy.current=true;
  const retryPhase=paymentPhase;
  let dispatched=false;
  setStatusCheck('idle');setRecoveredPayment(null);
  setPaymentPhase('preparing');setPaymentMessage('Preparing recovery for this TEST payment.');setPaymentReceipt(null);
  const active=()=>current.current===captured&&epoch.current===run&&!controller.signal.aborted;
  const unknown=()=>{paymentCapability.current=null;paymentBusy.current=false;setHoldReceipt(null);setHoldPhase('unknown');setHoldMessage('The original draft status is unverified after the TEST payment attempt.');setAvailability(null);setChosen(null);setPaymentReceipt(null);setPaymentPhase('unknown');setPaymentMessage('TEST payment response is unverified. A simulated confirmation may exist. Do not repeat this request. No real payment was made.');clearPrivate();};
  const notSent=()=>{
   paymentBusy.current=false;setPaymentPhase(retryPhase);
   setPaymentMessage('Payment recovery could not be saved in this tab. No TEST payment was sent by this request.');
  };
  const timer=setTimeout(()=>{
   if(!active())return;
   controller.abort();
   if(dispatched)unknown();else notSent();
  },30000);
  try{
   const prepared=await client.preparePaidJourneyCustomerFieldPaymentRecovery(stored,{origin,signal:controller.signal});
   if(!active())return;
   if(prepared.installationId!==installationId||Date.parse(held.expiresAt)<=Date.now()||
      Date.parse(prepared.expiresAt)>Date.parse(stored.expiresAt)||!retainPaymentRecovery(recoveryKey,prepared)){
    notSent();return;
   }
   const {token,expiresAt}=prepared;
   const {amount,currency}=stored.render.service.price;
   statusTarget.current={context:captured,token,expiresAt,expected:{
    reference:held.reference,versionId:held.versionId,serviceId:held.serviceId,amount,currency,
   }};
   setSessionExpiry(expiresAt);
   paymentFence.current=true;paymentOccurred.current=true;dispatched=true;
   setPaymentPhase('paying');setPaymentMessage('Simulating TEST payment. No real money will move.');
   const value=await client.mockPayPaidJourneyCustomerField(stored,{origin,signal:controller.signal});if(!active())return;clearPaymentStatus();setPaymentReceipt({context:captured,value});setPaymentPhase('confirmed');setPaymentMessage('Confirmed TEST booking - SIMULATED payment. No real money moved.');setHoldReceipt(null);setAvailability(null);setChosen(null);paymentCapability.current=null;clearPrivate();setHoldMessage('The draft hold was consumed by the verified TEST confirmation.');setScheduleMessage('The server confirmed this TEST booking. No real payment was made.');requestAnimationFrame(()=>{if(active())paymentResult.current?.focus();});
  }catch(error){
   if(active()){
    if(!dispatched)notSent();
    else if(error instanceof PaidJourneyCustomerFieldPaymentError&&error.delivery==='rejected'&&Date.parse(held.expiresAt)>Date.now()&&Date.parse(stored.expiresAt)>Date.now()){
     clearPaymentStatus();paymentFence.current=false;setPaymentPhase('rejected');
     setPaymentMessage('TEST payment was rejected. No confirmed receipt was accepted. You may explicitly try again using this same active draft hold.');clearPrivate();
    }else unknown();
   }
  }
  finally{clearTimeout(timer);if(current.current===captured&&epoch.current===run){paymentBusy.current=false;if(!controller.signal.aborted)paymentController.current=null;}}
 }
 const canReadPaymentStatus=paymentPhase==='unknown'&&statusTarget.current?.context===context&&Date.parse(statusTarget.current.expiresAt)>Date.now();
 async function checkPaymentStatus(){
  const target=statusTarget.current;
  if(!client||paymentPhase!=='unknown'||target?.context!==context||Date.parse(target.expiresAt)<=Date.now()||statusController.current)return;
  const run=epoch.current,controller=new AbortController();
  statusController.current=controller;
  setStatusCheck('checking');
  const active=()=>statusTarget.current===target&&statusController.current===controller&&
   current.current===target.context&&epoch.current===run&&!controller.signal.aborted&&Date.parse(target.expiresAt)>Date.now();
  const timer=setTimeout(()=>{
   if(!active())return;
   controller.abort();
   statusController.current=null;
   setStatusCheck('timeout');
  },15000);
  const stopTimer=()=>clearTimeout(timer);
  controller.signal.addEventListener('abort',stopTimer,{once:true});
  try{
   const value=await client.readPaidJourneyCustomerFieldPaymentRecovery(installationId,{token:target.token,origin,expiresAt:target.expiresAt,signal:controller.signal});
   if(!active())return;
   const parsed=PaidJourneyCustomerFieldPaymentStatus.safeParse(value);
   const result=parsed.success?parsed.data:null, expected=target.expected;
   if(result?.status!=='confirmed'||result.installationId!==installationId||
      (expected&&(result.versionId!==expected.versionId||result.serviceId!==expected.serviceId||
       result.reference!==expected.reference||result.amount!==expected.amount||result.currency!==expected.currency))){
    setStatusCheck('unverified');
    return;
   }
   statusTarget.current=null;
   setStatusCheck('idle');
   setRecoveredPayment({context:target.context,reference:result.reference,amount:result.amount,currency:result.currency});
   setPaymentPhase('confirmed');
   setPaymentMessage('TEST confirmation verified. No real money moved.');
   setHoldMessage('');
   setScheduleMessage('The server confirmed this TEST booking. No real payment was made.');
   requestAnimationFrame(()=>{
    if(current.current===target.context&&epoch.current===run&&Date.parse(target.expiresAt)>Date.now())paymentResult.current?.focus();
   });
  }catch(error){
   if(active()){
    if(error instanceof PaidJourneyCustomerFieldPaymentError&&error.delivery==='not_sent'){
     setStatusCheck('not_ready');
    }else setStatusCheck('failed');
   }
  }finally{
   stopTimer();
   controller.signal.removeEventListener('abort',stopTimer);
   if(statusController.current===controller)statusController.current=null;
  }
 }
 const slots=availability?.context===context&&availability.day===day?availability.value.slots:[];
 const reviewSlot=slots.find(slot=>slot.start===chosen);
 const scheduleStep=stages.findIndex(step=>step.kind==='schedule');
 const canCheck=storageReadable&&!holdLocked&&(sessionPhase==='idle'||sessionPhase==='issued');
 const price=published?formatMoney(published.service.price):'';
 return <section aria-label="Published booking form preview" style={{...bounded,padding:'clamp(12px,3vw,24px)',margin:'0 auto',maxWidth:published?.form.presentation.layout==='compact'?560:760}}>
  <p role="status">STAGING � Published booking form - TEST payments only</p>
  <p>Questions and selected times stay in this view until you explicitly request a draft reservation. Availability is checked first. Only an explicit TEST payment can request simulated confirmation. Real payments are unavailable.</p>
  {loading&&<p role="status">Loading published form.</p>}
  {message&&<p role="alert">{message}</p>}
  {!loading&&<button type="button" disabled={sessionPhase==='checking'||holdPhase==='holding'||holdPhase==='held'||paymentPhase==='preparing'||paymentPhase==='paying'||paymentPhase==='confirmed'||canReadPaymentStatus} onClick={()=>setReload(value=>value+1)}>Reload published preview</button>}
  {published&&selected&&<>
   <h1 style={bounded}>{published.form.name}</h1>
   <p style={bounded}>{published.service.name} � {published.service.durationMinutes} minutes</p>
   <p>Published service price: <strong>{price}</strong></p>
   <p>This is the published service price, not a payment or booking total.</p>
   <ol aria-label="Published step order" style={{...bounded,paddingInlineStart:24}}>{stages.map((value,index)=><li key={value.id} aria-current={index===stage?'step':undefined}>{value.label}</li>)}</ol>
   <h2 ref={heading} tabIndex={-1} style={{...bounded,color:published.form.presentation.accentColor}}>{selected.label}</h2>
   {(selected.kind==='information'||selected.kind==='informational')&&<div style={bounded}>
    {published.form.customerFields.filter(field=>visible.includes(field.id)&&published.form.fieldBindings.some(binding=>binding.fieldId===field.id&&binding.stageId===selected.id)).map(field=><div key={field.id} style={{...bounded,marginBlock:12}}>
     <label htmlFor={fieldPrefix+'-'+field.id}>{field.label}{field.required?' (required in the published form)':''}</label>
     <input id={fieldPrefix+'-'+field.id} type="text" value={answers[field.id]??''} maxLength={field.maxLength} aria-describedby={fieldPrefix+'-local-'+field.id} disabled={holdLocked} onChange={event=>change(field.id,event.target.value)} style={bounded}/>
     <small id={fieldPrefix+'-local-'+field.id}>Sent only when you request a draft reservation</small>
    </div>)}
   </div>}
   {selected.kind==='service'&&<p>The service and price above come from this published version.</p>}
   {selected.kind==='options'&&<p>No selectable priced options are configured in this published preview.</p>}
   {selected.kind==='schedule'&&<div style={bounded}>
    <p>Check current available times. Times are shown in UTC. No availability or reservation is claimed until a successful check; selecting a time does not reserve it.</p>
    <label htmlFor={fieldPrefix+'-schedule-day'}>Date to check (UTC)</label>
    <input id={fieldPrefix+'-schedule-day'} type="date" value={day} disabled={sessionPhase==='checking'||holdLocked} onChange={event=>{setDay(event.target.value);setAvailability(null);setChosen(null);setScheduleMessage('');}} style={bounded}/>
    <button type="button" disabled={!canCheck||!day} onClick={()=>void checkTimes()}>{sessionPhase==='checking'?'Checking available times':capability.current?'Check available times again':'Check available times'}</button>
    <div ref={scheduleResult} tabIndex={-1} aria-label="Scheduling results" style={bounded}>
     {scheduleMessage&&<p role="status">{scheduleMessage}</p>}
     {(sessionPhase==='blocked'||sessionPhase==='unknown')&&<p>This view will not create another session. Reloading published information cannot resolve an uncertain session.</p>}
     {sessionPhase==='expired'&&<p>Session expired. This view will not renew it automatically.</p>}
     {slots.length>0&&<fieldset style={bounded}><legend>Available times (UTC) - local selection only</legend>{slots.map(slot=><label key={slot.start} style={{display:'block',...bounded}}><input type="radio" name={fieldPrefix+'-schedule-slot'} checked={chosen===slot.start} disabled={holdLocked} onChange={()=>setChosen(slot.start)}/>{slot.start.slice(0,10)+' '+slot.start.slice(11,16)+' to '+slot.end.slice(11,16)+' UTC'}{' - '+slot.remainingCapacity+' available when checked'}</label>)}</fieldset>}
     {chosen&&!holdLocked&&<p>Selected locally: {chosen}. No reservation, booking or payment was made.</p>}
    </div>
   </div>}
   {selected.kind==='review_payment'&&<form aria-label="Draft reservation details" onSubmit={event=>{event.preventDefault();void requestHold();}} style={bounded}>
    <h3>Customer details for a draft reservation</h3>
    {reviewSlot&&!holdLocked&&<p>Selected time (UTC): <time dateTime={reviewSlot.start}>{reviewSlot.start.slice(0,10)+' '+reviewSlot.start.slice(11,16)}</time> to <time dateTime={reviewSlot.end}>{reviewSlot.end.slice(11,16)}</time>.</p>}
    {!reviewSlot&&!holdLocked&&scheduleStep>=0&&<p>Choose an available time before requesting a draft reservation. <button type="button" onClick={()=>move(scheduleStep)}>Return to scheduling</button></p>}
    <label htmlFor={fieldPrefix+'-customer-name'}>Customer name</label><input id={fieldPrefix+'-customer-name'} autoComplete="name" required maxLength={200} disabled={holdLocked} value={customer.context===context?customer.name:''} onChange={event=>{if(!holdAttempted.current&&!holdBusy.current)setCustomer(value=>({...value,context,name:event.target.value}));}} style={bounded}/>
    <label htmlFor={fieldPrefix+'-customer-email'}>Customer email</label><input id={fieldPrefix+'-customer-email'} autoComplete="email" type="email" required maxLength={254} disabled={holdLocked} value={customer.context===context?customer.email:''} onChange={event=>{if(!holdAttempted.current&&!holdBusy.current)setCustomer(value=>({...value,context,email:event.target.value}));}} style={bounded}/>
    <p>Submitting sends these details and the visible published answers to create a temporary draft hold. It does not request payment or confirm a booking.</p>
    <button type="submit" disabled={holdLocked||!reviewSlot||sessionPhase!=='issued'}>{holdPhase==='holding'?'Requesting draft reservation':'Request draft reservation'}</button>
   </form>}
   {(holdMessage||holdPhase==='blocked')&&<div ref={holdResult} tabIndex={-1} aria-label="Draft reservation result" style={bounded}>
    {holdMessage&&<p role="status">{holdMessage}</p>}
    {holdPhase==='rejected'&&scheduleStep>=0&&<button type="button" onClick={()=>{if(holdPhase!=='rejected'||holdBusy.current||capability.current?.context!==context||Date.parse(capability.current.value.expiresAt)<=Date.now())return;holdAttempted.current=false;setHoldPhase('idle');setHoldMessage('');move(scheduleStep);void checkTimes();}}>Check other available times</button>}
    {holdPhase==='blocked'&&<p>An earlier reservation attempt remains blocked. Reloading information does not resolve or repeat it.</p>}
    {holdReceipt?.context===context&&<dl><dt>Draft booking reference</dt><dd>{holdReceipt.value.reference}</dd><dt>Status</dt><dd>Draft - not confirmed</dd><dt>Payment</dt><dd>TEST simulation available by explicit action only</dd><dt>Held time (UTC)</dt><dd>{holdReceipt.value.slot.start} to {holdReceipt.value.slot.end}</dd><dt>Hold receipt expires</dt><dd>{holdReceipt.value.expiresAt}</dd></dl>}
   </div>}
   {selected.kind==='review_payment'&&<div style={bounded}>
    <p>TEST payment only. This never uses a production provider or moves real money.</p>
    {!paymentOccurred.current&&!holdReceipt&&<p>A verified active draft hold is required. No payment has been requested or received.</p>}
    <button type="button" style={bounded} disabled={!storageReadable||!paymentCapability.current||paymentCapability.current.context!==context||holdPhase!=='held'||!holdReceipt||!['idle','rejected'].includes(paymentPhase)||paymentFence.current} onClick={()=>void simulatePayment()}>{paymentPhase==='preparing'?'Preparing test payment':paymentPhase==='paying'?'Simulating test payment':'Simulate test payment'}</button>
   </div>}
   {selected.kind==='confirmation'&&<p>{paymentOccurred.current?(paymentReceipt?.context===context||recoveredPayment?.context===context?'The server confirmed this TEST booking with a SIMULATED payment. No real money moved.':'A TEST payment or confirmation may exist. Its current result is unverified. No real payment was made.'):holdAttempted.current?'A draft reservation may exist. No booking confirmation or payment was made.':'No booking has been created or confirmed by this preview.'}</p>}
   <nav aria-label="Preview steps" style={{...bounded,display:'flex',gap:12,flexWrap:'wrap'}}>
    <button type="button" disabled={stage===0} onClick={()=>move(stage-1)}>Previous preview step</button>
    <button type="button" disabled={stage===stages.length-1} onClick={()=>move(stage+1)}>Next preview step</button>
   </nav>
  </>}
   {paymentViewContext.current===context&&(paymentMessage||paymentPhase==='blocked')&&<div ref={paymentResult} tabIndex={-1} aria-label="TEST payment result" style={bounded}>
    {paymentMessage&&<p role="status">{paymentMessage}</p>}
    {paymentPhase==='blocked'&&<p>An earlier TEST payment attempt remains blocked. Reloading cannot resolve or repeat it. No real payment was made.</p>}
    {canReadPaymentStatus&&<p>You can also check the original TEST payment after refreshing this tab.</p>}
    {canReadPaymentStatus&&<button type="button" style={bounded} disabled={statusCheck==='checking'} onClick={()=>void checkPaymentStatus()}>{statusCheck==='checking'?'Checking payment status…':'Check payment status'}</button>}
    {statusCheck==='unverified'&&<p role="status">The server did not verify a TEST confirmation. Do not submit another payment.</p>}
    {statusCheck==='failed'&&<p role="status">Unable to check payment status. You can check again before recovery expires.</p>}
    {statusCheck==='not_ready'&&<p role="status">Payment status is not available yet. You can check again before recovery expires.</p>}
    {statusCheck==='timeout'&&<p role="status">Payment status check took too long. You can check again before recovery expires.</p>}
    {recoveredPayment?.context===context&&<dl><dt>Booking reference</dt><dd>{recoveredPayment.reference}</dd><dt>Booking status</dt><dd>Confirmed TEST / SIMULATED</dd><dt>Simulated amount</dt><dd>{formatMoney({amount:recoveredPayment.amount,currency:recoveredPayment.currency})} {recoveredPayment.currency}</dd></dl>}
    {paymentReceipt?.context===context&&<dl><dt>Booking reference</dt><dd>{paymentReceipt.value.reference}</dd><dt>Server booking ID</dt><dd>{paymentReceipt.value.bookingId}</dd><dt>Booking status</dt><dd>Confirmed TEST / SIMULATED</dd><dt>Simulated amount</dt><dd>{formatMoney({amount:paymentReceipt.value.amount,currency:paymentReceipt.value.currency})} {paymentReceipt.value.currency}</dd><dt>Provider</dt><dd>staging_mock - simulated, no real payment</dd></dl>}
   </div>}
 </section>;
}

