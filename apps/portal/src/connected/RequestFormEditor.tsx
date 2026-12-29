import {useEffect,useRef,useState} from 'react';
import {requestPath,serviceQuestion,useStudioSource} from './V5Sources';
import {QuestionForm,type Answers} from '@lumin/flow-ui';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {configuredStagingCheckoutOrigin as checkout} from './stagingCheckoutOrigin';
import './RequestFormEditor.css';

type Props={client:RuntimeClient;tenantId:string};
type Forms=RuntimeClient['requestForms'];
type Catalog=Awaited<ReturnType<Forms['catalog']>>;
type Draft=Awaited<ReturnType<Forms['load']>>;
type Receipt=Awaited<ReturnType<Forms['publish']>>;
type Action='Checking forms'|'Opening draft'|'Saving draft'|'Publishing';
const errors={
  stale:'The form changed in another window. Reload the saved draft before editing.',
  invalid:'Check the form name, service and questions.',
  session:'Your session changed. Sign in again to continue.',
  forbidden:'Only the business owner can manage this form.',
  unsupported:'This form or service is unavailable. Check the current catalog.',
  dependency:'The saved information could not be verified. Check your connection and try again.',
  unknown:'The result is uncertain. Check the saved form before trying again.',
};

function Preview({draft}:{draft:Draft}){
  const [answers,setAnswers]=useState<Answers>({});
  const config={key:'request',steps:draft.order.map((questionKey,index)=>({
    key:'question-'+index,kind:'question' as const,questionKey,
    required:draft.service.questions.find(q=>q.id===questionKey)!.required,
  }))};
  return <section className="request-form-sample" aria-label="Request preview">
    <header><strong>Current service preview</strong><span>Draft</span></header>
    <h3>{draft.service.name}</h3>
    <p>Answer the questions and choose an available time to request. The business must confirm your request.</p>
    <QuestionForm service={draft.service} config={config} answers={answers} onChange={setAnswers}/>
    <fieldset disabled><legend>Contact and preferred time</legend>
      <label>Your name<input autoComplete="off"/></label>
      <label>Email<input type="email" autoComplete="off"/></label>
      <label>Date<input type="date"/></label>
      <label>Available time<select><option>Choose an available time</option></select></label>
      <button type="button">Send unconfirmed request</button>
    </fieldset>
    <p>Available times load on the published form. Sending is disabled in preview.</p>
  </section>;
}

function Installation({receipt}:{receipt:Receipt}){
  const link=checkout+receipt.hostedPath;
  const [message,setMessage]=useState('');
  const code='<iframe src="'+link+'" title="Request a time" width="100%" height="820" loading="lazy" referrerpolicy="no-referrer"></iframe>';
  async function copy(){
    try{await navigator.clipboard.writeText(code);setMessage('Embed code copied.');}
    catch{setMessage('Select the code and copy it manually.');}
  }
  return <section className="request-install" aria-label="Published request form">
    <h3>Request form published</h3>
    <p>The published form keeps the service name and questions from when it was published. Open it to see what guests get.</p>
    <a href={link} target="_blank" rel="noopener noreferrer">Open request form ↗</a>
    <details><summary>Embed on a test page</summary>
      <p>Paste this into an HTML block on your staging site. Test the result before sharing.</p>
      <textarea aria-label="Request form embed code" readOnly value={code} onFocus={event=>event.currentTarget.select()}/>
      <button type="button" onClick={()=>void copy()}>Copy embed code</button>
      {message&&<p role="status">{message}</p>}
    </details>
  </section>;
}

export function RequestFormEditor({client,tenantId}:Props){
  if(!checkout||!client.requestForms)return <p role="alert">Request forms need a connected staging Checkout.</p>;
  return <RequestWorkspace key={tenantId+':'+client.authContextRevision()} client={client} tenantId={tenantId}/>;
}

function RequestWorkspace({client,tenantId}:Props){
  const forms=client.requestForms;
  const [catalog,setCatalog]=useState<Catalog>();
  const [draft,setDraft]=useState<Draft>();
  const [baseline,setBaseline]=useState<Draft>();
  const [receipt,setReceipt]=useState<Receipt>();
  const [busy,setBusy]=useState<Action>();
  const [issue,setIssue]=useState('');
  const [notice,setNotice]=useState('');
  const [confirm,setConfirm]=useState(false);
  const [recovery,setRecovery]=useState<'save'|'publish'|'uncertain'>();
  const pending=useRef(false),sequence=useRef(0);
  const [mountedClient]=useState(client);
  const dirty=!!draft&&(!baseline||baseline.name!==draft.name.trim()||baseline.service.id!==draft.service.id||
    JSON.stringify(baseline.order)!==JSON.stringify(draft.order));
  const locked=!!busy||!!recovery;
  const valid=!!draft&&!!draft.name.trim()&&draft.name.length<=200;
  useStudioSource('request',catalog?{
    selected:draft?.service.id, steps:requestPath, flowId:draft?.flowId,
    revision:!dirty?baseline?.revision:undefined,pending:locked,
    services:catalog.services.map(service=>({id:service.id,name:service.name,duration:service.durationMinutes,
      questions:(draft?.service.id===service.id?draft.order:service.questions.map(q=>q.id))
        .flatMap(id=>service.questions.filter(q=>q.id===id).map(serviceQuestion))
    })),
    url:receipt&&!dirty&&!locked&&baseline?checkout+receipt.hostedPath:undefined,
  }:undefined);
  async function run(action:Action,operation:(current:()=>boolean)=>Promise<void>){
    if(pending.current)return;
    pending.current=true;
    const ticket=++sequence.current;
    const revision=client.authContextRevision();
    const current=()=>ticket===sequence.current&&client.authContextRevision()===revision;
    setBusy(action);setIssue('');setNotice('');setConfirm(false);
    try{await operation(current);}
    catch(error){
      if(ticket!==sequence.current)return;
      const kind=!current()?'session':error instanceof SettingsError?error.kind:'dependency';
      setIssue(errors[kind]);
      if(kind==='unknown'||kind==='stale'){
        if(action==='Publishing')setRecovery('publish');
        if(action==='Saving draft')setRecovery(kind==='unknown'?'uncertain':'save');
      }
    }finally{
      if(ticket===sequence.current){pending.current=false;setBusy(undefined);}
    }
  }
  function refresh(){
    void run('Checking forms',async current=>{
      const next=await forms.catalog(tenantId);
      if(current())setCatalog(next);
    });
  }
  useEffect(()=>{
    refresh();
    return ()=>{sequence.current++;pending.current=false;};
  },[client,tenantId]);

  function adopt(saved:Draft){
    setBaseline(saved);setDraft(saved);setReceipt(undefined);setRecovery(undefined);
    // A draft read can contain newer service details than the initial catalog.
    setCatalog(previous=>previous&&({...previous,
      services:previous.services.map(s=>s.id===saved.service.id?saved.service:s),
      flows:[
      {flowId:saved.flowId,name:saved.name,serviceId:saved.service.id,revision:saved.revision,publishedVersionId:null},
      ...previous.flows.filter(f=>f.flowId!==saved.flowId),
    ]}));
  }
  function load(flow:string){
    void run('Opening draft',async current=>{
      const saved=await forms.load(tenantId,flow);
      if(!current())return;
      adopt(saved);
      setRecovery('publish');
      const result=await forms.verifyPublication(tenantId,saved,checkout);
      if(!current())return;
      setReceipt(result??undefined);setRecovery(undefined);
      setNotice('Loaded revision '+saved.revision+'.');
    });
  }
  function edit(next:Draft){
    setDraft(next);setIssue('');setNotice('');setConfirm(false);
  }
  function choose(serviceId:string){
    const service=catalog?.services.find(s=>s.id===serviceId);
    if(!service)return;
    edit({flowId:draft?.flowId??crypto.randomUUID(),revision:draft?.revision??0,name:draft?.name??service.name,
      service,order:service.questions.map(q=>q.id)});
  }
  function move(index:number,offset:number){
    if(!draft||index+offset<0||index+offset>=draft.order.length)return;
    const order=[...draft.order];
    order.splice(index+offset,0,...order.splice(index,1));
    edit({...draft,order});
  }
  function save(){
    // An unacknowledged save may be repeated only with its original flow ID,
    // revision and frozen edits. The server rejects an already applied revision.
    if(!draft||!dirty||!valid||busy||(recovery&&recovery!=='uncertain'))return;
    void run('Saving draft',async current=>{
      const saved=await forms.save(tenantId,draft);
      if(!current())return;
      adopt(saved);setNotice('Draft saved · revision '+saved.revision);
    });
  }
  function publish(){
    if(!baseline||dirty||locked||receipt||!confirm)return;
    void run('Publishing',async current=>{
      const result=await forms.publish(tenantId,baseline,checkout);
      if(!current())return;
      setReceipt(result);
    });
  }
  function reset(next?:Draft){
    setBaseline(next);setDraft(next);setNotice('');setConfirm(false);setIssue('');setRecovery(undefined);
    if(!next)setReceipt(undefined);
  }
  if(mountedClient!==client)return <p role="alert">Your account changed. Reopen Booking Form to continue.</p>;
  return <section className="request-form-editor" aria-label="Request form editor" aria-busy={!!busy}>
    <header><h2>Request a time</h2><p>Guests send a preferred time for approval. Sending a request takes no payment and leaves the time unreserved.</p></header>
    {busy&&<p role="status">{busy}…</p>}
    {notice&&<p role="status">{notice}</p>}
    {issue&&<p role="alert">{issue}</p>}
    {recovery&&draft&&<button type="button" disabled={!!busy} onClick={()=>load(draft.flowId)}>
      {recovery==='publish'?'Check publication':'Reload saved draft'}
    </button>}
    {recovery==='uncertain'&&draft&&<button type="button" disabled={!!busy} onClick={save}>Retry the same save</button>}
    {recovery==='publish'&&!busy&&baseline&&!dirty&&<button type="button" onClick={()=>reset()}>Back to forms</button>}
    {!draft&&<button type="button" disabled={!!busy} onClick={refresh}>{catalog?'Refresh forms':'Retry loading forms'}</button>}
    {catalog&&<>
      {!!catalog.flows.length&&<label>Saved request forms
        <select value={baseline?.flowId??''} disabled={locked||dirty} onChange={e=>e.target.value?load(e.target.value):reset()}>
          <option value="">New request form</option>
          {catalog.flows.map(flow=><option key={flow.flowId} value={flow.flowId}>{flow.name} · v{flow.revision}</option>)}
        </select>
      </label>}
      {!catalog.services.length&&!draft?<p>No eligible services yet. Requests need an active, untaxed, zero-price simple service with at least one unpriced question and no extras.</p>:
      <div className="request-columns">
        <div className="request-options">
          <fieldset disabled={locked}>
            <legend>Form details</legend>
            <label>Request service
              <select value={draft?.service.id??''} onChange={e=>choose(e.target.value)}>
                <option value="" disabled>Select a service</option>
                {catalog.services.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
                {draft&&!catalog.services.some(s=>s.id===draft.service.id)&&<option value={draft.service.id}>{draft.service.name}</option>}
              </select>
            </label>
            {draft&&<>
              <label>Request form name<input value={draft.name} maxLength={200} required onChange={e=>edit({...draft,name:e.target.value})}/></label>
              <small>For your list only. Guests see the service name.</small>
              {!valid&&<p role="alert">Enter a name for this form.</p>}
              <h3>Question order</h3>
              <ol>{draft.order.map((id,i)=>{
                const q=draft.service.questions.find(entry=>entry.id===id)!;
                return <li key={id}><span>{q.prompt}{q.required?' *':''}</span>
                  {draft.order.length>1&&<>
                    <button type="button" aria-label={'Move '+q.prompt+' up'} disabled={!i} onClick={()=>move(i,-1)}>↑</button>
                    <button type="button" aria-label={'Move '+q.prompt+' down'} disabled={i===draft.order.length-1} onClick={()=>move(i,1)}>↓</button>
                  </>}
                </li>;
              })}</ol>
              <small>Questions and required answers come from the service.</small>
            </>}
          </fieldset>
          {draft&&<div className="request-actions">
            {dirty&&<button type="button" disabled={locked} onClick={()=>reset(baseline)}>Discard changes</button>}
            <button className="request-primary" type="button" disabled={locked||!dirty||!valid} onClick={save}>Save request draft</button>
            {baseline&&!dirty&&!receipt&&!confirm&&!recovery&&<button type="button" disabled={locked} onClick={()=>setConfirm(true)}>Publish request form</button>}
          </div>}
          {baseline&&!dirty&&!receipt&&confirm&&<div className="request-install">
            <p>Publish revision {baseline.revision} for {baseline.service.name}? Guests can send requests without payment.</p>
            <button type="button" onClick={()=>setConfirm(false)}>Cancel</button>
            <button className="request-primary" type="button" onClick={publish}>Confirm publication</button>
          </div>}
          {receipt&&!dirty&&!recovery&&<Installation receipt={receipt}/>}
        </div>
        {draft&&<Preview key={draft.flowId+':'+draft.service.id} draft={draft}/>}
      </div>}
    </>}
  </section>;
}
