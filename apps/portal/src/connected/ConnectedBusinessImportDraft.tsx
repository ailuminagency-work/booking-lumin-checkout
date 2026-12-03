import {useEffect,useRef,useState,type FormEvent} from 'react';
import {CreateBusinessImportDraft} from '@lumin/contracts';
import {BusinessImportDraftError,type BusinessImportDraftDetails,type BusinessImportDraftInput,type BusinessImportDraftReceipt,type RuntimeClient} from '@lumin/runtime-client';

export type BusinessImportClient=Pick<RuntimeClient,'authContextRevision'|'saveBusinessImportDraft'|'readBusinessImportDraft'>;
type Props={client:BusinessImportClient;tenantId:string;role?:string;staging:boolean;apiConfigured:boolean;capabilityConfigured:boolean;contextBusy?:boolean};
type Review={client:BusinessImportClient;tenantId:string;authRevision:number;attempt:BusinessImportDraftInput};
type Phase='ready'|'saving'|'unknown'|'saved'|'unavailable';
const draftIdPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function ConnectedBusinessImportDraft({client,tenantId,role,staging,apiConfigured,capabilityConfigured,contextBusy=false}:Props){
 const [raw,setRaw]=useState(''),[lookupId,setLookupId]=useState(''),[review,setReview]=useState<Review|null>(null),[phase,setPhase]=useState<Phase>('ready');
 const [receipt,setReceipt]=useState<BusinessImportDraftReceipt|null>(null),[details,setDetails]=useState<BusinessImportDraftDetails|null>(null),[checking,setChecking]=useState(false),[error,setError]=useState('');
 const generation=useRef(0),inFlight=useRef(false);
 const authRevision=client.authContextRevision();
 const scope=useRef({client,tenantId,role,staging,apiConfigured,capabilityConfigured,authRevision});
 scope.current={client,tenantId,role,staging,apiConfigured,capabilityConfigured,authRevision};
 useEffect(()=>{generation.current++;inFlight.current=false;setRaw('');setLookupId('');setReview(null);setPhase('ready');setReceipt(null);setDetails(null);setChecking(false);setError('');return()=>{generation.current++;};},[client,tenantId,role,staging,apiConfigured,capabilityConfigured,authRevision]);
 const enabled=staging&&apiConfigured&&capabilityConfigured&&role==='BUSINESS_OWNER'&&draftIdPattern.test(tenantId);
 const current=(at:number,auth:number)=>at===generation.current&&auth===client.authContextRevision()&&enabled&&scope.current.client===client&&scope.current.tenantId===tenantId&&scope.current.role==='BUSINESS_OWNER'&&scope.current.staging&&scope.current.apiConfigured&&scope.current.capabilityConfigured&&scope.current.authRevision===auth;
 const frozen=phase==='saving'||phase==='unknown'||phase==='saved';

 function prepare(event:FormEvent){
  event.preventDefault();if(!enabled||contextBusy||inFlight.current||frozen)return;
  if(new TextEncoder().encode(raw).length>3*1024*1024){setError('The structured website draft exceeds the staging intake size limit.');return;}
  let data:unknown;try{data=JSON.parse(raw);}catch{setError('Enter valid structured JSON before reviewing website facts.');return;}
  const parsed=CreateBusinessImportDraft.safeParse(data);
  if(!parsed.success){setError('The website draft is invalid. Each fact needs a same-origin HTTPS source, confidence, validation state and pending decision. Contradictory or incomplete facts need explicit review.');return;}
  setError('');setDetails(null);setReceipt(null);
  setReview({client,tenantId,authRevision:client.authContextRevision(),attempt:{idempotencyKey:crypto.randomUUID(),draft:parsed.data}});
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
  if(!enabled||contextBusy||inFlight.current||!review||review.client!==client||review.tenantId!==tenantId||review.authRevision!==client.authContextRevision()||!['ready','unknown'].includes(phase))return;
  const at=generation.current,auth=review.authRevision;inFlight.current=true;setPhase('saving');setError('');
  try{
   const saved=await client.saveBusinessImportDraft(tenantId,review.attempt);
   if(!current(at,auth))return;
   if(saved.tenantId!==tenantId.toLowerCase()||saved.candidateCount!==review.attempt.draft.candidates.length||saved.status!=='pending')throw new BusinessImportDraftError('UNKNOWN','The save receipt did not match the reviewed business and facts. Keep this exact attempt for recovery.');
   setReceipt(saved);setLookupId(saved.draftId);setPhase('saved');
   await verifySaved(at,auth,saved,review.attempt.draft);
  }catch(e){if(current(at,auth)){
   const code=e instanceof BusinessImportDraftError?e.code:'UNKNOWN';
   setPhase(code==='UNAVAILABLE'?'unavailable':code==='INVALID_REQUEST'||code==='FORBIDDEN'?'ready':'unknown');
   setError(e instanceof BusinessImportDraftError?e.message:'Save outcome is unverified. Retry only this same reviewed attempt.');
  }}finally{if(current(at,auth))inFlight.current=false;}
 }
 async function readExisting(event:FormEvent){
  event.preventDefault();if(!enabled||contextBusy||inFlight.current||checking||!draftIdPattern.test(lookupId)||(review&&receipt?.draftId!==lookupId.toLowerCase()))return;
  const at=generation.current,auth=client.authContextRevision(),id=lookupId.toLowerCase();setChecking(true);setError('');setDetails(null);
  try{const result=await client.readBusinessImportDraft(tenantId,id);if(!current(at,auth))return;
   if(result.tenantId!==tenantId.toLowerCase()||result.draftId!==id||result.status!=='pending')throw Error('mismatch');
   setReceipt({schemaVersion:1,tenantId:result.tenantId,draftId:result.draftId,status:result.status,candidateCount:result.candidateCount});setDetails(result);
  }catch(e){if(current(at,auth))setError(e instanceof BusinessImportDraftError?e.message:'Saved website facts could not be verified.');}
  finally{if(current(at,auth))setChecking(false);}
 }

 return <section aria-label="Pending website import drafts" style={{minWidth:0,maxWidth:'100%',overflowWrap:'anywhere'}}>
  <h2>Website import draft</h2><p>Paste structured facts gathered from an AI-built website. Booking Lumin does not fetch the website here. Every fact remains pending until a separate owner review. Saving cannot create services, change prices, publish a form or accept a booking.</p>
  {!staging||!apiConfigured||!capabilityConfigured?<p role="status">Pending website import is unavailable in this workspace. The isolated staging API and Portal capability must both be enabled before owner saves can be attempted.</p>:
   phase==='unavailable'?<p role="status">The server import capability is disabled. No pending draft was confirmed. Owner import controls are unavailable until staging configuration is enabled.</p>:
   role!=='BUSINESS_OWNER'||!draftIdPattern.test(tenantId)?<p role="alert">Only the authenticated owner of the selected business can review or save pending website facts.</p>:<>
    <form onSubmit={prepare}><label>Structured website draft JSON<textarea maxLength={1024*1024} rows={8} spellCheck={false} value={raw} disabled={contextBusy||frozen||!!review} onChange={event=>{setRaw(event.target.value);setError('');}}/></label>
     <p>The JSON must follow the pending import contract: one canonical HTTPS website URL and 1–100 sourced candidates. Monetary values are proposals only.</p>
     <button type="submit" disabled={contextBusy||frozen||!!review||!raw.trim()}>Review pending website facts</button>
    </form>
    {review&&review.client===client&&review.tenantId===tenantId&&review.authRevision===client.authContextRevision()&&<div role="region" aria-label="Reviewed pending website facts">
     <h3>Review before saving</h3><p>Business: {tenantId}. Website: {review.attempt.draft.websiteUrl}. {review.attempt.draft.candidates.length} proposed facts. All decisions: pending.</p>
     <ul>{review.attempt.draft.candidates.map(candidate=><li key={candidate.id} style={{minWidth:0,overflowWrap:'anywhere'}}>
      <strong>{candidate.kind}</strong> — {candidate.kind==='price'?`${candidate.value.quotedText} (proposed ${candidate.value.proposedMinorUnits??'unknown'} minor units ${candidate.value.currency??'unknown currency'} for ${candidate.value.subjectKey})`:candidate.value}
      <dl><dt>Fact key</dt><dd>{candidate.fieldKey}</dd><dt>Source</dt><dd>{candidate.source.url}</dd><dt>Observed</dt><dd>{candidate.source.observedAt}</dd><dt>Source excerpt</dt><dd>{candidate.source.excerpt??'No excerpt supplied'}</dd><dt>Confidence</dt><dd>{Math.round(candidate.confidence*100)}%</dd><dt>Validation</dt><dd>{candidate.validation.state}{candidate.validation.reason?`: ${candidate.validation.reason}`:''}</dd><dt>Decision</dt><dd>pending</dd></dl>
     </li>)}</ul>
     {phase==='ready'&&<><button type="button" disabled={contextBusy} onClick={()=>{setReview(null);setError('');}}>Edit structured draft</button><button type="button" disabled={contextBusy} onClick={()=>void save()}>Save pending import draft</button></>}
     {phase==='saving'&&<p role="status">Saving this reviewed pending draft...</p>}
     {phase==='unknown'&&<><p role="alert">Save outcome is unverified. The reviewed facts and attempt key are frozen. Retry only the same attempt; do not paste or save a replacement.</p><button type="button" disabled={contextBusy} onClick={()=>void save()}>Retry exact pending draft attempt</button></>}
    </div>}
    {receipt&&<p role="status">Server receipt: pending draft {receipt.draftId} for this business, {receipt.candidateCount} facts. This is not an approved business record.</p>}
    <form onSubmit={event=>void readExisting(event)}><label>Read saved pending draft ID<input value={lookupId} onChange={event=>setLookupId(event.target.value)} disabled={contextBusy||checking||phase==='saving'||!!review&&!receipt} placeholder="Draft UUID"/></label><button type="submit" disabled={contextBusy||checking||phase==='saving'||!draftIdPattern.test(lookupId)||!!review&&receipt?.draftId!==lookupId.toLowerCase()}>Read saved pending draft</button></form>
    {checking&&<p role="status">Checking saved facts with the owner API...</p>}
    {details&&<p role="status">Saved facts verified: {details.candidateCount} pending candidates from {details.draft.websiteUrl}. No catalog or price change was made.</p>}
    {error&&<p role="alert">{error}</p>}
   </>}
 </section>;
}
