import {useEffect,useRef,useState,type FormEvent} from 'react';
import {CreateBusinessImportDraft} from '@lumin/contracts';
import {BusinessImportDraftError,type BusinessImportDraftDetails,type BusinessImportDraftInput,type BusinessImportDraftReceipt,type RuntimeClient} from '@lumin/runtime-client';

export type BusinessImportClient=Pick<RuntimeClient,'authContextRevision'|'businessImportActor'|'saveBusinessImportDraft'|'readBusinessImportDraft'>;
type Props={client:BusinessImportClient;tenantId:string;role?:string;staging:boolean;apiConfigured:boolean;capabilityConfigured:boolean;contextBusy?:boolean};
type Review={client:BusinessImportClient;tenantId:string;actorId:string;authRevision:number;attempt:BusinessImportDraftInput};
type Phase='ready'|'saving'|'unknown'|'saved'|'unavailable'|'conflict';
type Recovery={schemaVersion:1;tenantId:string;actorId:string;sourceUrl:string;attempt:BusinessImportDraftInput;draftId?:string};
const recoveryPrefix='booking-lumin-business-import-v1:';
const recoveryKey=(tenantId:string,actorId:string)=>recoveryPrefix+actorId.toLowerCase()+':'+tenantId.toLowerCase();
const draftIdPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readRecovery(tenantId:string,actorId:string):Recovery|null|'fault'{
 try{
  const raw=window.sessionStorage.getItem(recoveryKey(tenantId,actorId));if(!raw)return null;
  const value:unknown=JSON.parse(raw);
  if(!value||typeof value!=='object'||Array.isArray(value))return 'fault';
  const row=value as Record<string,unknown>,fields=Object.keys(row).sort().join(',');
  if(!['actorId,attempt,schemaVersion,sourceUrl,tenantId','actorId,attempt,draftId,schemaVersion,sourceUrl,tenantId'].includes(fields)||row.schemaVersion!==1||row.tenantId!==tenantId.toLowerCase()||row.actorId!==actorId.toLowerCase()||typeof row.sourceUrl!=='string'||!row.attempt||typeof row.attempt!=='object'||Array.isArray(row.attempt))return 'fault';
  const attempt=row.attempt as Record<string,unknown>,parsed=CreateBusinessImportDraft.safeParse(attempt.draft);
  if(Object.keys(attempt).sort().join(',')!=='draft,idempotencyKey'||typeof attempt.idempotencyKey!=='string'||!/^[A-Za-z0-9_-]{16,128}$/.test(attempt.idempotencyKey)||!parsed.success||parsed.data.websiteUrl!==row.sourceUrl||(row.draftId!==undefined&&(!draftIdPattern.test(String(row.draftId))||row.draftId!==String(row.draftId).toLowerCase())))return 'fault';
  return {schemaVersion:1,tenantId:row.tenantId,actorId:row.actorId,sourceUrl:row.sourceUrl,attempt:{idempotencyKey:attempt.idempotencyKey,draft:parsed.data},...(row.draftId?{draftId:String(row.draftId)}:{})};
 }catch{return 'fault';}
}
function writeRecovery(next:Recovery):boolean{
 try{
  const prior=readRecovery(next.tenantId,next.actorId);
  if(prior==='fault'||prior&&JSON.stringify(prior.attempt)!==JSON.stringify(next.attempt))return false;
  const serialized=JSON.stringify(next),storage=window.sessionStorage,key=recoveryKey(next.tenantId,next.actorId);
  storage.setItem(key,serialized);return storage.getItem(key)===serialized;
 }catch{return false;}
}
function clearRecovery(value:Recovery):boolean{
 try{
  const storage=window.sessionStorage,key=recoveryKey(value.tenantId,value.actorId),prior=readRecovery(value.tenantId,value.actorId);
  if(prior==='fault'||!prior||JSON.stringify(prior.attempt)!==JSON.stringify(value.attempt))return false;
  storage.removeItem(key);return storage.getItem(key)===null;
 }catch{return false;}
}
function CandidateFacts({draft}:{draft:CreateBusinessImportDraft}){
 return <ul>{draft.candidates.map(candidate=><li key={candidate.id} style={{minWidth:0,overflowWrap:'anywhere'}}>
  <strong>{candidate.kind}</strong> — {candidate.kind==='price'?candidate.value.quotedText+' (proposed '+(candidate.value.proposedMinorUnits??'unknown')+' minor units '+(candidate.value.currency??'unknown currency')+' for '+candidate.value.subjectKey+')':candidate.value}
  <dl><dt>Fact key</dt><dd>{candidate.fieldKey}</dd><dt>Source</dt><dd>{candidate.source.url}</dd><dt>Observed</dt><dd>{candidate.source.observedAt}</dd><dt>Source excerpt</dt><dd>{candidate.source.excerpt??'No excerpt supplied'}</dd><dt>Confidence</dt><dd>{Math.round(candidate.confidence*100)}%</dd><dt>Validation</dt><dd>{candidate.validation.state}{candidate.validation.reason?': '+candidate.validation.reason:''}</dd><dt>Decision</dt><dd>pending</dd></dl>
 </li>)}</ul>;
}
export function ConnectedBusinessImportDraft({client,tenantId,role,staging,apiConfigured,capabilityConfigured,contextBusy=false}:Props){
 const [raw,setRaw]=useState(''),[lookupId,setLookupId]=useState(''),[review,setReview]=useState<Review|null>(null),[phase,setPhase]=useState<Phase>('ready');
 const [receipt,setReceipt]=useState<BusinessImportDraftReceipt|null>(null),[details,setDetails]=useState<BusinessImportDraftDetails|null>(null),[checking,setChecking]=useState(false),[error,setError]=useState('');
 const [recovery,setRecovery]=useState<Recovery|null>(null),[storageFault,setStorageFault]=useState(false);
 const generation=useRef(0),inFlight=useRef(false);
 const authRevision=client.authContextRevision(),actorId=client.businessImportActor();
 const scope=useRef({client,tenantId,role,staging,apiConfigured,capabilityConfigured,authRevision,actorId});
 scope.current={client,tenantId,role,staging,apiConfigured,capabilityConfigured,authRevision,actorId};
 useEffect(()=>{
  generation.current++;inFlight.current=false;setRaw('');setLookupId('');setReview(null);setPhase('ready');setReceipt(null);setDetails(null);setChecking(false);setError('');setRecovery(null);setStorageFault(false);
  if(staging&&apiConfigured&&capabilityConfigured&&role==='BUSINESS_OWNER'&&draftIdPattern.test(tenantId)&&actorId&&draftIdPattern.test(actorId)){
   const prior=readRecovery(tenantId,actorId);
   if(prior==='fault')setStorageFault(true);
   else if(prior){setRecovery(prior);setReview({client,tenantId,actorId,authRevision,attempt:prior.attempt});setRaw(JSON.stringify(prior.attempt.draft));setLookupId(prior.draftId??'');setPhase('unknown');setError('A prior pending import attempt was recovered for this exact business, account and website. Verify its facts before using the same key again.');}
  }
  return()=>{generation.current++;};
 },[client,tenantId,role,staging,apiConfigured,capabilityConfigured,authRevision,actorId]);
 const enabled=staging&&apiConfigured&&capabilityConfigured&&role==='BUSINESS_OWNER'&&draftIdPattern.test(tenantId)&&!!actorId&&draftIdPattern.test(actorId);
 const current=(at:number,auth:number)=>at===generation.current&&auth===client.authContextRevision()&&enabled&&scope.current.client===client&&scope.current.tenantId===tenantId&&scope.current.role==='BUSINESS_OWNER'&&scope.current.staging&&scope.current.apiConfigured&&scope.current.capabilityConfigured&&scope.current.authRevision===auth&&scope.current.actorId===actorId;
 const frozen=phase==='saving'||phase==='unknown'||phase==='saved';

 function prepare(event:FormEvent){
  event.preventDefault();if(!enabled||!actorId||contextBusy||inFlight.current||frozen||storageFault)return;
  const prior=readRecovery(tenantId,actorId);
  if(prior==='fault'){setStorageFault(true);return;}
  if(prior){setError('Recover the prior attempt for this business and website before preparing a replacement.');return;}
  if(new TextEncoder().encode(raw).length>3*1024*1024){setError('The structured website draft exceeds the staging intake size limit.');return;}
  let data:unknown;try{data=JSON.parse(raw);}catch{setError('Enter valid structured JSON before reviewing website facts.');return;}
  const parsed=CreateBusinessImportDraft.safeParse(data);
  if(!parsed.success){setError('The website draft is invalid. Each fact needs a same-origin HTTPS source, confidence, validation state and pending decision. Contradictory or incomplete facts need explicit review.');return;}
  setError('');setDetails(null);setReceipt(null);
  setReview({client,tenantId,actorId,authRevision:client.authContextRevision(),attempt:{idempotencyKey:crypto.randomUUID(),draft:parsed.data}});
 }
 async function verifySaved(at:number,auth:number,saved:BusinessImportDraftReceipt,expected?:CreateBusinessImportDraft){
  setChecking(true);setError('');
  try{
   const result=await client.readBusinessImportDraft(tenantId,saved.draftId);
   if(!current(at,auth))return;
   if(result.tenantId!==tenantId.toLowerCase()||result.draftId!==saved.draftId||result.status!=='pending'||result.candidateCount!==saved.candidateCount||(expected&&JSON.stringify(result.draft)!==JSON.stringify(expected))){setError('The saved facts could not be matched to the reviewed draft. Keep the receipt for investigation.');return;}
   setDetails(result);
  }catch(e){if(current(at,auth))setError(e instanceof BusinessImportDraftError?e.message:'Saved website facts could not be verified. Keep the draft ID and retry the read.');}
  finally{if(current(at,auth))setChecking(false);}
 }
 async function save(){
  if(!enabled||!actorId||storageFault||contextBusy||inFlight.current||!review||review.client!==client||review.tenantId!==tenantId||review.actorId!==actorId||review.authRevision!==client.authContextRevision()||!['ready','unknown'].includes(phase))return;
  const frozenAttempt:Recovery={schemaVersion:1,tenantId:tenantId.toLowerCase(),actorId,sourceUrl:review.attempt.draft.websiteUrl,attempt:review.attempt,...(recovery?.draftId?{draftId:recovery.draftId}:{})};
  if(!writeRecovery(frozenAttempt)){setStorageFault(true);setError('Recovery storage could not preserve this exact attempt. No save was sent.');return;}
  setRecovery(frozenAttempt);
  const at=generation.current,auth=review.authRevision;inFlight.current=true;setPhase('saving');setError('');
  try{
   const saved=await client.saveBusinessImportDraft(tenantId,review.attempt);
   if(!current(at,auth))return;
   if(saved.tenantId!==tenantId.toLowerCase()||saved.candidateCount!==review.attempt.draft.candidates.length||saved.status!=='pending')throw new BusinessImportDraftError('UNKNOWN','The save receipt did not match the reviewed business and facts. Keep this exact attempt for recovery.');
   const withId={...frozenAttempt,draftId:saved.draftId};
   if(writeRecovery(withId))setRecovery(withId);
   setReceipt(saved);setLookupId(saved.draftId);setPhase('saved');
   await verifySaved(at,auth,saved,review.attempt.draft);
  }catch(e){if(current(at,auth)){
   const code=e instanceof BusinessImportDraftError?e.code:'UNKNOWN';
   if(['UNAVAILABLE','INVALID_REQUEST','FORBIDDEN'].includes(code)){if(clearRecovery(frozenAttempt))setRecovery(null);else setStorageFault(true);}
   setPhase(code==='UNAVAILABLE'?'unavailable':code==='INVALID_REQUEST'||code==='FORBIDDEN'?'ready':code==='CONFLICT'?'conflict':'unknown');
   setError(e instanceof BusinessImportDraftError?e.message:'Save outcome is unverified. Retry only this same reviewed attempt.');
  }}finally{if(current(at,auth))inFlight.current=false;}
 }
 async function readExisting(event:FormEvent){
  event.preventDefault();const knownId=receipt?.draftId??recovery?.draftId;
  if(!enabled||contextBusy||inFlight.current||checking||!draftIdPattern.test(lookupId)||(review&&knownId!==lookupId.toLowerCase()))return;
  const at=generation.current,auth=client.authContextRevision(),id=lookupId.toLowerCase();setChecking(true);setError('');setDetails(null);
  try{const result=await client.readBusinessImportDraft(tenantId,id);if(!current(at,auth))return;
   if(result.tenantId!==tenantId.toLowerCase()||result.draftId!==id||result.status!=='pending'||(review&&JSON.stringify(result.draft)!==JSON.stringify(review.attempt.draft)))throw Error('mismatch');
   setReceipt({schemaVersion:1,tenantId:result.tenantId,draftId:result.draftId,status:result.status,candidateCount:result.candidateCount});setDetails(result);setPhase('saved');
   if(recovery){const withId={...recovery,draftId:id};if(writeRecovery(withId))setRecovery(withId);}
  }catch(e){if(current(at,auth))setError(e instanceof BusinessImportDraftError?e.message:'Saved website facts could not be verified.');}
  finally{if(current(at,auth))setChecking(false);}
 }
 function finishRecoveredAttempt(){
  if(!recovery||!receipt||!details||receipt.draftId!==details.draftId||JSON.stringify(details.draft)!==JSON.stringify(recovery.attempt.draft))return;
  if(!clearRecovery(recovery)){setStorageFault(true);setError('The saved attempt could not be cleared from this browser session. Keep its exact key and draft ID for recovery.');return;}
  setRecovery(null);setReview(null);setRaw('');setLookupId('');setReceipt(null);setDetails(null);setPhase('ready');setError('');
 }

 return <section className="business-import-draft" aria-label="Pending website import drafts" style={{minWidth:0,maxWidth:'100%',overflowWrap:'anywhere'}}>
  <h2>Website import draft</h2><p>Paste structured facts gathered from an AI-built website. Booking Lumin does not fetch the website here. Every fact remains pending until a separate owner review. Saving cannot create services, change prices, publish a form or accept a booking.</p>
  {!staging||!apiConfigured||!capabilityConfigured?<p role="status">Pending website import is unavailable in this workspace. The isolated staging API and Portal capability must both be enabled before owner saves can be attempted.</p>:
   phase==='unavailable'?<p role="status">The server import capability is disabled. No pending draft was confirmed. Owner import controls are unavailable until staging configuration is enabled.</p>:
   role!=='BUSINESS_OWNER'||!draftIdPattern.test(tenantId)||!actorId||!draftIdPattern.test(actorId)?<p role="alert">Only the authenticated owner of the selected business can review or save pending website facts.</p>:
   storageFault?<p role="alert">Browser session recovery is unavailable or contains an invalid pending attempt. No new import write will be sent from this tab. Keep any previously copied attempt key and draft ID for owner support.</p>:<>
    <form onSubmit={prepare}><label>Structured website draft JSON<textarea maxLength={1024*1024} rows={8} spellCheck={false} value={raw} disabled={contextBusy||frozen||!!review} onChange={event=>{setRaw(event.target.value);setError('');}}/></label>
     <p>The JSON must follow the pending import contract: one canonical HTTPS website URL and 1–100 sourced candidates. Monetary values are proposals only.</p>
     <button type="submit" disabled={contextBusy||frozen||!!review||!raw.trim()}>Review pending website facts</button>
    </form>
    {review&&review.client===client&&review.tenantId===tenantId&&review.authRevision===client.authContextRevision()&&<div role="region" aria-label="Reviewed pending website facts">
     <h3>Review before saving</h3><p>Business: {tenantId}. Website: {review.attempt.draft.websiteUrl}. {review.attempt.draft.candidates.length} proposed facts. All decisions: pending.</p>
     <CandidateFacts draft={review.attempt.draft}/>
     {recovery&&<p role="status">Recovery for {recovery.sourceUrl}: exact attempt key {recovery.attempt.idempotencyKey}. {recovery.draftId?'Known server draft ID '+recovery.draftId:'No server draft ID was captured.'} This tab retains the attempt through reload and re-login. Copy the identifiers before closing the tab.</p>}
     {phase==='ready'&&<><button type="button" disabled={contextBusy} onClick={()=>{setReview(null);setError('');}}>Edit structured draft</button><button type="button" disabled={contextBusy} onClick={()=>void save()}>Save pending import draft</button></>}
     {phase==='saving'&&<p role="status">Saving this reviewed pending draft...</p>}
     {phase==='unknown'&&<><p role="alert">Save outcome is unverified. The reviewed facts and attempt key are frozen. Retry only the same attempt; do not paste or save a replacement.</p><button type="button" disabled={contextBusy} onClick={()=>void save()}>Retry exact pending draft attempt</button></>}
     {phase==='conflict'&&<p role="alert">This exact attempt key conflicts with different saved facts. Do not retry or create another import until the owner can reconcile this key and source.</p>}
    </div>}
    {receipt&&<p role="status">Server receipt: pending draft {receipt.draftId} for this business, {receipt.candidateCount} facts. This is not an approved business record.</p>}
    <form onSubmit={event=>void readExisting(event)}><label>Read saved pending draft ID<input value={lookupId} onChange={event=>setLookupId(event.target.value)} disabled={contextBusy||checking||phase==='saving'||!!review&&!receipt&&!recovery?.draftId} placeholder="Draft UUID"/></label><button type="submit" disabled={contextBusy||checking||phase==='saving'||!draftIdPattern.test(lookupId)||!!review&&(receipt?.draftId??recovery?.draftId)!==lookupId.toLowerCase()}>Read saved pending draft</button></form>
    {checking&&<p role="status">Checking saved facts with the owner API...</p>}
    {details&&<section aria-label="Saved pending website facts"><h3>Saved pending facts</h3><p role="status">Saved facts verified: {details.candidateCount} pending candidates from {details.draft.websiteUrl}. No catalog or price change was made.</p><CandidateFacts draft={details.draft}/></section>}
    {recovery&&receipt&&details&&<button type="button" onClick={finishRecoveredAttempt}>Finish verified import and start another</button>}
    {error&&<p role="alert">{error}</p>}
   </>}
 </section>;
}
