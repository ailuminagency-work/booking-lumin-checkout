import {useEffect,useRef,useState,type FormEvent} from 'react';
import {BusinessImportWebsiteUrl} from '@lumin/contracts';
import {BusinessImportDraftError,type BusinessImportDiscoveryInput,type BusinessImportDraftDetails,type BusinessImportDraftReceipt,type RuntimeClient} from '@lumin/runtime-client';

export type WebsiteDiscoveryClient=Pick<RuntimeClient,'authContextRevision'|'businessImportActor'|'discoverBusinessImportDraft'|'readBusinessImportDraft'>;
type Props={client:WebsiteDiscoveryClient;tenantId:string;role?:string;staging:boolean;apiConfigured:boolean;capabilityConfigured:boolean;contextBusy?:boolean};
type Attempt={schemaVersion:1;tenantId:string;actorId:string;input:BusinessImportDiscoveryInput;draftId?:string};
type Phase='ready'|'checking'|'unknown'|'saved'|'unavailable'|'conflict';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const key=(actor:string,tenant:string)=>`booking-lumin-website-discovery-v1:${actor.toLowerCase()}:${tenant.toLowerCase()}`;

function readAttempt(actor:string,tenant:string):Attempt|null|'fault'{
 try{
  const raw=sessionStorage.getItem(key(actor,tenant));if(!raw)return null;
  const value=JSON.parse(raw) as Record<string,unknown>;
  if(value.schemaVersion!==1||value.actorId!==actor.toLowerCase()||value.tenantId!==tenant.toLowerCase()||!value.input||typeof value.input!=='object')return 'fault';
  const input=value.input as Record<string,unknown>,parsed=BusinessImportWebsiteUrl.safeParse(input.websiteUrl);
  if(Object.keys(input).sort().join(',')!=='idempotencyKey,websiteUrl'||!parsed.success||parsed.data!==input.websiteUrl||new URL(parsed.data).port||new URL(parsed.data).search
    ||typeof input.idempotencyKey!=='string'||!/^[A-Za-z0-9_-]{16,128}$/.test(input.idempotencyKey)
    ||(value.draftId!==undefined&&(!uuid.test(String(value.draftId))||value.draftId!==String(value.draftId).toLowerCase())))return 'fault';
  return {schemaVersion:1,actorId:actor.toLowerCase(),tenantId:tenant.toLowerCase(),input:{idempotencyKey:input.idempotencyKey,websiteUrl:parsed.data},...(value.draftId?{draftId:String(value.draftId)}:{})};
 }catch{return 'fault';}
}
function writeAttempt(value:Attempt):boolean{
 try{
  const prior=readAttempt(value.actorId,value.tenantId);
  if(prior==='fault'||prior&&(prior.input.idempotencyKey!==value.input.idempotencyKey||prior.input.websiteUrl!==value.input.websiteUrl))return false;
  const stored=JSON.stringify(value),storage=sessionStorage,k=key(value.actorId,value.tenantId);
  storage.setItem(k,stored);return storage.getItem(k)===stored;
 }catch{return false;}
}
function clearAttempt(value:Attempt):boolean{
 try{
  const prior=readAttempt(value.actorId,value.tenantId);
  if(prior==='fault'||!prior||prior.input.idempotencyKey!==value.input.idempotencyKey||prior.input.websiteUrl!==value.input.websiteUrl)return false;
  const storage=sessionStorage,k=key(value.actorId,value.tenantId);storage.removeItem(k);return storage.getItem(k)===null;
 }catch{return false;}
}

export function ConnectedWebsiteDiscovery({client,tenantId,role,staging,apiConfigured,capabilityConfigured,contextBusy=false}:Props){
 const [url,setUrl]=useState(''),[attempt,setAttempt]=useState<Attempt|null>(null),[phase,setPhase]=useState<Phase>('ready');
 const [receipt,setReceipt]=useState<BusinessImportDraftReceipt|null>(null),[details,setDetails]=useState<BusinessImportDraftDetails|null>(null),[error,setError]=useState(''),[storageFault,setStorageFault]=useState(false);
 const generation=useRef(0),inFlight=useRef(false);
 const actorId=client.businessImportActor(),authRevision=client.authContextRevision();
 const enabled=staging&&apiConfigured&&capabilityConfigured&&role==='BUSINESS_OWNER'&&uuid.test(tenantId)&&!!actorId&&uuid.test(actorId);
 const scope=useRef({client,tenantId,actorId,authRevision,enabled});scope.current={client,tenantId,actorId,authRevision,enabled};
 useEffect(()=>{
  generation.current++;inFlight.current=false;setUrl('');setAttempt(null);setPhase('ready');setReceipt(null);setDetails(null);setError('');setStorageFault(false);
  if(enabled&&actorId){
   const prior=readAttempt(actorId,tenantId);
   if(prior==='fault')setStorageFault(true);
   else if(prior){setAttempt(prior);setUrl(prior.input.websiteUrl);setPhase('unknown');setError('A previous website check is frozen for this account and business. Retry the exact attempt or read its known draft ID.');}
  }
  return()=>{generation.current++;};
 },[client,tenantId,actorId,authRevision,enabled]);
 const current=(at:number,auth:number)=>at===generation.current&&auth===client.authContextRevision()&&scope.current.client===client&&scope.current.tenantId===tenantId&&scope.current.actorId===actorId&&scope.current.enabled;
 async function readSaved(saved:BusinessImportDraftReceipt,pending:Attempt,at:number,auth:number){
  try{
   const found=await client.readBusinessImportDraft(tenantId,saved.draftId);
   if(!current(at,auth))return;
   if(found.tenantId!==tenantId.toLowerCase()||found.draftId!==saved.draftId||found.status!=='pending'||found.candidateCount!==saved.candidateCount||found.draft.websiteUrl!==pending.input.websiteUrl||found.draft.candidates.some(candidate=>candidate.decision!=='pending')){
    setError('Saved website facts did not match this business, page and pending receipt. Keep the draft ID for investigation.');return;
   }
   setDetails(found);setError('');
  }catch(e){if(current(at,auth))setError(e instanceof BusinessImportDraftError?e.message:'Saved website facts could not be read. Keep the draft ID and retry.');}
 }
 async function readKnown(pending:Attempt){
  if(!enabled||!pending.draftId||contextBusy||inFlight.current)return;
  const at=generation.current,auth=client.authContextRevision();inFlight.current=true;setError('');
  try{
   const found=await client.readBusinessImportDraft(tenantId,pending.draftId);
   if(!current(at,auth))return;
   if(found.tenantId!==tenantId.toLowerCase()||found.draftId!==pending.draftId||found.status!=='pending'||found.draft.websiteUrl!==pending.input.websiteUrl||found.candidateCount!==found.draft.candidates.length||found.draft.candidates.some(candidate=>candidate.decision!=='pending')){
    setError('Saved website facts did not match this business and page. Keep the draft ID for investigation.');return;
   }
   setReceipt({schemaVersion:1,tenantId:found.tenantId,draftId:found.draftId,status:'pending',candidateCount:found.candidateCount});setDetails(found);setPhase('saved');
  }catch(e){if(current(at,auth))setError(e instanceof BusinessImportDraftError?e.message:'Saved website facts could not be read. Keep the draft ID and retry.');}
  finally{if(current(at,auth))inFlight.current=false;}
 }
 async function run(pending:Attempt,replay=false){
  if(!enabled||!actorId||contextBusy||storageFault||inFlight.current||pending.actorId!==actorId.toLowerCase()||pending.tenantId!==tenantId.toLowerCase())return;
  if(!writeAttempt(pending)){setStorageFault(true);setError('Browser session recovery is unavailable. No new website request was sent.');return;}
  const at=generation.current,auth=client.authContextRevision();inFlight.current=true;setPhase('checking');setError('');
  try{
   const saved=await client.discoverBusinessImportDraft(tenantId,pending.input);
   if(!current(at,auth))return;
   if(saved.tenantId!==tenantId.toLowerCase()||saved.status!=='pending')throw new BusinessImportDraftError('UNKNOWN','The website check receipt did not match the selected business. Keep this exact attempt.');
   const withId={...pending,draftId:saved.draftId};
   if(!writeAttempt(withId)){setStorageFault(true);setError('The draft ID could not be retained in this browser session. Copy it before leaving this page.');}
   setAttempt(withId);setReceipt(saved);setPhase('saved');await readSaved(saved,withId,at,auth);
  }catch(e){if(current(at,auth)){
   const code=e instanceof BusinessImportDraftError?e.code:'UNKNOWN';
   if(!replay&&['INVALID_REQUEST','FORBIDDEN','UNAVAILABLE','NOT_AVAILABLE','RATE_LIMITED'].includes(code)){
    if(clearAttempt(pending)){setAttempt(null);setPhase(code==='UNAVAILABLE'?'unavailable':'ready');}
    else{setStorageFault(true);setPhase('unknown');}
   }else setPhase(code==='CONFLICT'?'conflict':'unknown');
   setError(e instanceof BusinessImportDraftError?e.message:'Website check outcome is unverified. Retry only this exact attempt.');
  }}finally{if(current(at,auth))inFlight.current=false;}
 }
 function submit(event:FormEvent){
  event.preventDefault();if(!enabled||!actorId||contextBusy||inFlight.current||attempt||storageFault)return;
  const parsed=BusinessImportWebsiteUrl.safeParse(url);
  if(!parsed.success||new URL(parsed.data).port||new URL(parsed.data).search){setError('Enter one public HTTPS page URL without a query or custom port.');return;}
  const pending:Attempt={schemaVersion:1,actorId:actorId.toLowerCase(),tenantId:tenantId.toLowerCase(),input:{idempotencyKey:crypto.randomUUID(),websiteUrl:parsed.data}};
  if(!writeAttempt(pending)){setStorageFault(true);setError('Browser session recovery is unavailable. No website request was sent.');return;}
  setAttempt(pending);setUrl(parsed.data);setDetails(null);setReceipt(null);void run(pending);
 }
 function finish(){
  if(!attempt||!receipt||!details||receipt.draftId!==details.draftId||details.draft.websiteUrl!==attempt.input.websiteUrl)return;
  if(!clearAttempt(attempt)){setStorageFault(true);setError('The verified attempt could not be cleared from this browser session. Keep its draft ID for support.');return;}
  setAttempt(null);setReceipt(null);setDetails(null);setPhase('ready');setError('');
 }
 return <section aria-label="Discover pending website facts" className="business-import-draft" style={{minWidth:0,maxWidth:'100%',overflowWrap:'anywhere'}}>
  <h2>Check a website</h2><p>Read one public HTTPS page and save its site name as an unverified pending fact. Review the source below. This does not change services, prices, bookings or payments.</p>
  {!enabled?<p role="status">Website discovery is available only to a connected staging business owner when the separate discovery capability is enabled.</p>:
   storageFault?<><p role="alert">Browser session recovery is unavailable or contains an invalid attempt. No new website check will be sent from this tab.</p>
    {receipt&&<p role="status">Saved pending draft ID: {receipt.draftId}. Copy this ID before leaving the page.</p>}
    {details&&<p>Saved website page: {details.draft.websiteUrl}. {details.candidateCount} facts remain pending owner review. No catalog or price change was made.</p>}
   </>:<>
    <form onSubmit={submit}><label>Public website page URL<input type="url" maxLength={2048} value={url} disabled={contextBusy||!!attempt} onChange={event=>{setUrl(event.target.value);setError('');}} placeholder="https://business.example/services"/></label>
     <button type="submit" disabled={contextBusy||!!attempt||!url.trim()}>Check website and save pending fact</button></form>
    {phase==='checking'&&<p role="status">Checking this public page and saving pending evidence...</p>}
    {attempt&&<p role="status">Page: {attempt.input.websiteUrl}. Attempt key: {attempt.input.idempotencyKey}. {attempt.draftId?'Draft ID: '+attempt.draftId:'No draft ID was captured.'} This tab retains the attempt through reload and re-login.</p>}
    {phase==='unknown'&&attempt&&<><p role="alert">The result is unverified. Retry this exact page and key; do not start another check.</p><button type="button" disabled={contextBusy} onClick={()=>void run(attempt,true)}>Retry exact website check</button></>}
    {phase==='conflict'&&<p role="alert">This key conflicts with different website facts. Keep the key and ask for support before starting another check.</p>}
    {receipt&&attempt&&<p role="status">Server receipt: pending draft {receipt.draftId}, {receipt.candidateCount} unverified facts.</p>}
    {attempt?.draftId&&<button type="button" disabled={contextBusy||inFlight.current} onClick={()=>void readKnown(attempt)}>Read saved pending facts</button>}
    {details&&<section aria-label="Discovered pending facts"><h3>Facts for owner review</h3><ul>{details.draft.candidates.map(candidate=><li key={candidate.id}><strong>{candidate.kind}</strong>: {candidate.kind==='price'?candidate.value.quotedText:candidate.value}<br/>Source: {candidate.source.url}<br/>Confidence: {Math.round(candidate.confidence*100)}% · {candidate.validation.state} · pending</li>)}</ul><p>No catalog, price or payment change was made.</p></section>}
    {attempt&&receipt&&details&&<button type="button" onClick={finish}>Finish this verified check</button>}
    {error&&<p role="alert">{error}</p>}
   </>}
 </section>;
}
