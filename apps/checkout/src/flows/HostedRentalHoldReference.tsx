import {useEffect,useMemo,useRef,useState,type FormEvent} from 'react';
import {RentalReferenceHoldInput,RentalReferenceInterval,RentalReferenceToken,rentalReferenceAttemptBinding,type RentalReferenceOffer,type RentalReferenceHoldStatus} from '@lumin/contracts';
import {createRentalHoldReferenceClient,RentalHoldReferenceError} from '@lumin/runtime-client';

type Attempt={schemaVersion:1;versionId:string;key:string;interval:RentalReferenceInterval;requestHash:string};
type Props={installationId:string;apiOrigin:string};
const timestamp=(value:string)=>/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)?value+':00.000Z':'';
const sameInterval=(a:RentalReferenceInterval,b:RentalReferenceInterval)=>a.start===b.start&&a.end===b.end;
const utc=(iso:string)=>new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'}).format(new Date(iso))+' UTC';
async function attemptHash(key:string,input:RentalReferenceHoldInput){
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(rentalReferenceAttemptBinding(key,input)));
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}

function readAttempt(key:string):Attempt|null|'unavailable'{
  try{
    const raw=sessionStorage.getItem(key);
    if(raw===null)return null;
    const value=JSON.parse(raw);
    if(!value||Object.keys(value).sort().join(',')!=='interval,key,requestHash,schemaVersion,versionId'||
      value.schemaVersion!==1||typeof value.versionId!=='string'||typeof value.requestHash!=='string'||!/^[0-9a-f]{64}$/.test(value.requestHash)||
      !RentalReferenceToken.safeParse(value.key).success||!RentalReferenceInterval.safeParse(value.interval).success)return 'unavailable';
    return value;
  }catch{return 'unavailable';}
}

export function HostedRentalHoldReference({installationId,apiOrigin}:Props){
  const client=useMemo(()=>{
    try{return createRentalHoldReferenceClient(apiOrigin,installationId);}
    catch{return null;}
  },[apiOrigin,installationId]);
  const storageKey='booking-lumin-rental-hold-v1:'+JSON.stringify([location.origin,apiOrigin,installationId]);
  const [attempt,setAttempt]=useState(()=>readAttempt(storageKey));
  const [offer,setOffer]=useState<RentalReferenceOffer>();
  const [start,setStart]=useState('');
  const [end,setEnd]=useState('');
  const [contact,setContact]=useState({name:'',email:''});
  const [available,setAvailable]=useState<RentalReferenceInterval>();
  const [receipt,setReceipt]=useState<RentalReferenceHoldStatus>();
  const [elapsed,setElapsed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const pending=useRef<AbortController|null>(null);
  const interval=RentalReferenceInterval.safeParse({start:timestamp(start),end:timestamp(end)});

  useEffect(()=>{
    if(!client)return;
    const abort=new AbortController();
    void client.offer(abort.signal).then(value=>{
      if(!abort.signal.aborted)setOffer(value);
    }).catch(()=>{
      if(!abort.signal.aborted)setError('This rental link is unavailable. Ask the business for its current link.');
    });
    return ()=>{abort.abort();pending.current?.abort();};
  },[client]);

  useEffect(()=>{
    if(!receipt||receipt.status!=='held')return;
    const delay=Date.parse(receipt.expiresAt)-Date.now();
    setElapsed(delay<=0);
    if(delay<=0)return;
    const timer=setTimeout(()=>setElapsed(true),delay);
    return ()=>clearTimeout(timer);
  },[receipt]);

  function run(action:(signal:AbortSignal)=>Promise<void>,handleFailure:(error:unknown)=>void){
    if(pending.current)return;
    const abort=new AbortController();
    pending.current=abort;
    setBusy(true);
    setNotice('');
    setError('');
    void action(abort.signal).catch(error=>{
      if(!abort.signal.aborted)handleFailure(error);
    }).finally(()=>{
      if(pending.current===abort){
        pending.current=null;
        if(!abort.signal.aborted)setBusy(false);
      }
    });
  }

  function checkAvailability(event:FormEvent){
    event.preventDefault();
    if(!client||!offer||!interval.success||attempt)return;
    setAvailable(undefined);
    run(async signal=>{
      const result=await client.availability(offer.versionId,interval.data,signal);
      if(signal.aborted)return;
      if(result.status==='available'){
        setAvailable(result.interval);
        setNotice('The vehicle is available for this interval.');
      }else setNotice('The vehicle is not available for this interval. Try different times.');
    },()=>setError('Availability could not be verified. Check again.'));
  }

  function clearAttempt(expected:Attempt){
    try{
      const saved=readAttempt(storageKey);
      if(!saved||saved==='unavailable'||saved.key!==expected.key)return false;
      sessionStorage.removeItem(storageKey);
      return sessionStorage.getItem(storageKey)===null;
    }catch{return false;}
  }

  function hold(event:FormEvent){
    event.preventDefault();
    if(!client||!offer||!available||!interval.success||!sameInterval(available,interval.data)||attempt||pending.current)return;
    const input=RentalReferenceHoldInput.safeParse({interval:available,customer:contact});
    if(!input.success){
      setError('Enter your name and a valid email address.');
      return;
    }
    run(async signal=>{
      let request:Attempt;
      try{
        const key='rhr_'+crypto.randomUUID();
        request={schemaVersion:1,versionId:offer.versionId,key,interval:available,requestHash:await attemptHash(key,input.data)};
        if(signal.aborted)return;
        if(readAttempt(storageKey)!==null)throw Error('Unresolved prior attempt');
        const stored=JSON.stringify(request);
        sessionStorage.setItem(storageKey,stored);
        if(sessionStorage.getItem(storageKey)!==stored)throw Error('Hold recovery storage unavailable');
      }catch{
        if(!signal.aborted)setError('This tab could not retain the hold request. No hold was submitted.');
        return;
      }
      setAttempt(request);
      setAvailable(undefined);
      await sendHold(request,input.data,signal);
    },unverified);
  }

  function unverified(){
    setError('The hold result could not be verified. Check this request before starting another.');
  }

  async function sendHold(request:Attempt,input:RentalReferenceHoldInput,signal:AbortSignal){
    if(!client)return;
    setContact({name:'',email:''});
    try{
      const result=await client.hold(request.versionId,request.key,input,signal);
      if(!signal.aborted)setReceipt(result);
    }catch(error){
      if(signal.aborted)return;
      if(error instanceof RentalHoldReferenceError&&error.definitivelyUnavailable)
        setReceipt({schemaVersion:1,installationId,versionId:request.versionId,status:'unavailable'});
      else unverified();
    }
  }

  function retryHold(event:FormEvent){
    event.preventDefault();
    if(!client||!offer||!attempt||attempt==='unavailable'||attempt.versionId!==offer.versionId||receipt?.status!=='unverified')return;
    const request=attempt;
    const input=RentalReferenceHoldInput.safeParse({interval:request.interval,customer:contact});
    if(!input.success){
      setError('Enter your original name and email address.');
      return;
    }
    run(async signal=>{
      const requestHash=await attemptHash(request.key,input.data);
      if(signal.aborted)return;
      const stored=readAttempt(storageKey);
      if(!stored||stored==='unavailable'||stored.versionId!==request.versionId||stored.key!==request.key||
        !sameInterval(stored.interval,request.interval)||stored.requestHash!==request.requestHash||requestHash!==request.requestHash){
        setError('Enter the same name and email used for the original request.');
        return;
      }
      await sendHold(request,input.data,signal);
    },unverified);
  }

  function checkHold(){
    if(!client||!offer||!attempt||attempt==='unavailable'||attempt.versionId!==offer.versionId)return;
    run(async signal=>{
      const result=await client.read(offer.versionId,attempt.key,signal);
      if(signal.aborted)return;
      if('interval' in result&&!sameInterval(result.interval,attempt.interval)){
        setError('The server result did not match this request.');
        return;
      }
      setReceipt(result);
      if(result.status==='unverified')setNotice('The hold has not been verified. Keep this request and check again.');
    },()=>setError('The hold could not be checked. Keep this request and try again.'));
  }

  function startAgain(){
    if(!attempt||attempt==='unavailable'||!receipt||!['expired','ended','unavailable'].includes(receipt.status))return;
    if(!clearAttempt(attempt)){
      setError('This tab could not clear the previous request. Ask the business for help.');
      return;
    }
    setAttempt(null);
    setReceipt(undefined);
    setNotice('');
    setError('');
  }

  return <main className="checkout-card" style={{minWidth:0,overflowWrap:'anywhere'}}>
    <h1>{offer?.vehicleName??'Vehicle rental'}</h1>
    {offer&&<p>{offer.serviceName}</p>}
    <p>Staging test. A temporary hold does not confirm a booking or charge a payment.</p>
    {(!client||error)&&<p role="alert">{error||'This rental link is unavailable.'}</p>}
    {notice&&<p role="status">{notice}</p>}
    {busy&&<p role="status">Checking with the booking server…</p>}
    {attempt&&attempt!=='unavailable'&&offer&&attempt.versionId!==offer.versionId&&
      <p role="alert">This publication changed. Ask the business about the earlier hold request.</p>}
    {attempt==='unavailable'&&<p role="alert">This tab cannot verify its previous hold state.</p>}
    {offer&&attempt===null&&<>
      <form onSubmit={checkAvailability}>
        <fieldset disabled={busy} style={{minWidth:0}}>
          <legend>Choose pickup and return on the same UTC date</legend>
          <label>Pickup time (UTC)<input type="datetime-local" required value={start} onChange={event=>{setStart(event.target.value);setAvailable(undefined);setNotice('');setError('');}}/></label>
          <label>Return time (UTC)<input type="datetime-local" required value={end} onChange={event=>{setEnd(event.target.value);setAvailable(undefined);setNotice('');setError('');}}/></label>
          <button type="submit" disabled={!interval.success}>Check vehicle availability</button>
        </fieldset>
      </form>
      {available&&<form onSubmit={hold}>
        <fieldset disabled={busy} style={{minWidth:0}}>
          <legend>Contact details for this hold</legend>
          <p>{utc(available.start)} to {utc(available.end)}</p>
          <label>Name<input autoComplete="name" required maxLength={120} value={contact.name} onChange={event=>setContact({...contact,name:event.target.value})}/></label>
          <label>Email<input autoComplete="email" type="email" required maxLength={254} value={contact.email} onChange={event=>setContact({...contact,email:event.target.value})}/></label>
          <button type="submit">Hold this vehicle</button>
        </fieldset>
      </form>}
    </>}
    {attempt&&attempt!=='unavailable'&&offer?.versionId===attempt.versionId&&<section aria-label="Vehicle hold status">
      {receipt?.status==='held'&&!elapsed?<><h2>Vehicle held temporarily</h2><p>Hold reference: {receipt.reference}</p>
        <p>Pickup {utc(receipt.interval.start)}. Return {utc(receipt.interval.end)}.</p>
        <p>Hold expires {utc(receipt.expiresAt)}.</p></>:
        receipt?.status==='expired'||receipt?.status==='ended'?<h2>This hold has ended</h2>:
          receipt?.status==='unavailable'?<h2>The vehicle could not be held for these times.</h2>:
          <p>The current hold is unverified. Check this request before starting another.</p>}
      <button type="button" disabled={busy} onClick={checkHold}>Check hold status</button>
      {receipt?.status==='unverified'&&<form onSubmit={retryHold}>
        <fieldset disabled={busy} style={{minWidth:0}}>
          <legend>Re-enter the original contact for this request</legend>
          <p>{utc(attempt.interval.start)} to {utc(attempt.interval.end)}</p>
          <label>Name<input autoComplete="name" required maxLength={120} value={contact.name} onChange={event=>setContact({...contact,name:event.target.value})}/></label>
          <label>Email<input autoComplete="email" type="email" required maxLength={254} value={contact.email} onChange={event=>setContact({...contact,email:event.target.value})}/></label>
          <button type="submit">Retry the same hold request</button>
        </fieldset>
      </form>}
      {receipt&&['expired','ended','unavailable'].includes(receipt.status)&&<button type="button" disabled={busy} onClick={startAgain}>Choose new times</button>}
    </section>}
  </main>;
}
