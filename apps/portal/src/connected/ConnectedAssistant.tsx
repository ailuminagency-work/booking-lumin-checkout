import {useEffect,useRef,useState} from 'react';
import {StartAssistantTurn,ASSISTANT_LIMITS,ASSISTANT_RISK,type AssistantConversation,type AssistantOverview,type AssistantProposal} from '@lumin/contracts';
import {mergeById,type AssistantClient} from '@lumin/runtime-client';
import {Receipt,Review} from './AssistantProposalCard';
import {Chat,type PendingQuestion} from './AssistantChat';
import {assistantDraftKey} from './assistant-draft';
import {AssistantTools} from './AssistantTools';
import type {useAssistantAccess} from './useAssistantAccess';
import './assistant.css';

type API={assistant:AssistantClient;tenant:string};
type Panel='chat'|'waiting'|'history'|'setup'|'settings'|'notes'|'messages'|'access';
const panels:Record<Panel,string>={chat:'Conversations',waiting:'Waiting',history:'Decisions',setup:'Checklist',settings:'Settings',notes:'Notes',messages:'Sent messages',access:'Permissions & usage'};

// Recover unsent input only for the same authenticated owner and business.
// There is no shared, tenant-only storage key when identity is unavailable.
function draftFor(tenant:string,actor?:string){
  const key=assistantDraftKey(actor,tenant);
  let local='';
  try{if(key)local=sessionStorage.getItem(key)??'';}catch{/* Private browsing. */}
  const recovery=key&&key+':pending';
  let pending:PendingQuestion|undefined;
  try{
    if(recovery){
      const saved=JSON.parse(sessionStorage.getItem(recovery)??'null');
      const requiresFile=saved?.requiresFile===true;
      if(requiresFile)delete saved.requiresFile;
      const parsed=StartAssistantTurn.safeParse(saved);
      if(parsed.success&&!parsed.data.catalogSource)pending=requiresFile?{...parsed.data,requiresFile:true}:parsed.data;
    }
  }catch{/* Ignore invalid or inaccessible data, never submit it. */}
  return {
    get pending(){return pending;},
    set pending(value:PendingQuestion|undefined){
      pending=value;
      // Retain the turn ID for readback, never the file. A reload may check
      // delivery but cannot silently resend a different, text-only request.
      try{if(recovery){
        if(!value)sessionStorage.removeItem(recovery);
        else{
          const {catalogSource,...question}=value;
          sessionStorage.setItem(recovery,JSON.stringify(catalogSource?{...question,requiresFile:true}:question));
        }
      }}catch{/* Keep this session's in-memory copy. */}
    },
    get current(){return local;},
    set current(value:string){
      local=value;
      try{if(key){if(value)sessionStorage.setItem(key,value);else sessionStorage.removeItem(key);}}catch{/* Keep the in-memory copy. */}
    }
  };
}
export function ConnectedAssistant({assistant,tenant,access,actor}:API&{actor?:string;access:ReturnType<typeof useAssistantAccess>}){
  const [panel,setPanel]=useState<Panel>('chat');
  const [threads,setThreads]=useState<AssistantConversation[]>();
  const [chosen,setChosen]=useState<{id?:string;key:number}>();
  const [more,setMore]=useState<string|null>(null);
  const [manage,setManage]=useState<{thread:AssistantConversation;name:string;remove:boolean}>();
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [draft]=useState(()=>draftFor(tenant,actor));
  const [pending,setPending]=useState(draft.pending);
  const [refresh,setRefresh]=useState(0);
  function remember(question:StartAssistantTurn){
    draft.pending=question;
    setPending(question);
  }
  function resolve(turnId:string){
    if(draft.pending?.turnId!==turnId||!mounted.current)return;
    draft.pending=undefined;
    setPending(undefined);
  }
  const serial=useRef(0),mounted=useRef(false);
  const [updates,setUpdates]=useState(0);
  const overview=access.data;
  async function list(cursor?:string){
    const run=++serial.current;
    setBusy(true);setError('');
    try{
      const data=await assistant.conversations(tenant,cursor);
      if(run!==serial.current)return;
      setThreads(old=>cursor?mergeById(old??[],data.conversations):data.conversations);
      setChosen(old=>old??{id:draft.pending?.conversationId??data.conversations[0]?.id,key:1});
      setMore(data.nextCursor);
    }catch(err){if(run===serial.current)setError((err as Error).message);}
    finally{if(run===serial.current)setBusy(false);}
  }
  useEffect(()=>{
    mounted.current=true;
    if(overview)void list();
    return ()=>{mounted.current=false;serial.current++;};
  },[assistant,tenant,!!overview]);
  const changed=()=>{if(mounted.current){setUpdates(n=>n+1);access.refresh();void list();}};
  const open=(id?:string)=>{setManage(undefined);setChosen(old=>({id,key:(old?.key??0)+1}));setPanel('chat');};
  async function save(){
    if(!manage||busy)return;
    const {thread,remove,name}=manage;
    setBusy(true);setError('');
    try{
      if(remove)await assistant.deleteConversation(tenant,thread.id);
      else await assistant.renameConversation(tenant,thread.id,name.trim());
      if(!mounted.current)return;
      if(remove){setChosen(undefined);setThreads(undefined);}
      setManage(undefined);changed();
    }catch(err){
      setBusy(false);setError((err as Error).message);setManage(undefined);
    }
  }
  return <div className="owner-assistant">
    <h1>Operator AI</h1>
    {access.error&&<p role="alert">{access.error.message} <button onClick={access.refresh}>Load again</button></p>}
    {overview&&<>
      <p><strong dir="auto">{overview.business.name}</strong> · {overview.status.replaceAll('_',' ')} · {overview.business.timezone}</p>
      {overview.notice&&<p role="status">{overview.notice}</p>}
      {overview.connections.model==='simulated'&&<p role="note">Simulated AI responses. No live AI provider is connected.</p>}
      <nav aria-label="Assistant views">{(Object.keys(panels) as Panel[]).map(p=>
        <button key={p} aria-pressed={panel===p} onClick={()=>setPanel(p)}>{panels[p]}{p==='waiting'?' ('+overview.waitingProposals+')':''}</button>)}</nav>
      {!error&&panel==='chat'&&<button disabled={busy} onClick={()=>{setRefresh(n=>n+1);changed();}}>Refresh assistant</button>}
      {error&&<p role="alert">{error} <button disabled={busy} onClick={()=>{setManage(undefined);changed();}}>Load again</button></p>}
      {panel==='access'?<Authority overview={overview}/>:panel==='waiting'||panel==='history'?
        <Decisions key={panel+updates} overview={overview} onPanel={setPanel} waiting={panel==='waiting'} assistant={assistant} tenant={tenant} threads={threads??[]} open={open}/>:
        panel!=='chat'?<AssistantTools key={panel} panel={panel} assistant={assistant} tenant={tenant} overview={overview} changed={changed}/>:null}
      <div hidden={panel!=='chat'}>
        <div className="assistant-grid">
          <section className="lx-panel" aria-label="Conversations">
            <button onClick={()=>open()}>New conversation</button>
            {pending&&pending.conversationId!==chosen?.id&&<button onClick={()=>open(pending.conversationId)}>Check pending question</button>}
            {busy&&<p role="status">Updating conversations…</p>}
            {threads?.map(thread=><article key={thread.id}>
              <button dir="auto" aria-pressed={chosen?.id===thread.id} onClick={()=>open(thread.id)}>{thread.title}</button>
              {thread.state==='running'&&<small> Answer in progress</small>}
              {manage?.thread.id===thread.id?<form onSubmit={e=>{e.preventDefault();void save();}}>
                {manage.remove?<p>Delete this conversation and withdraw its waiting proposals?</p>:<label>Conversation title<input dir="auto" required maxLength={ASSISTANT_LIMITS.conversationTitle} value={manage.name} onChange={e=>setManage({...manage,name:e.target.value})}/></label>}
                <button disabled={busy||(!manage.remove&&!manage.name.trim())}>{manage.remove?'Confirm delete':'Save title'}</button>
                <button type="button" disabled={busy} onClick={()=>setManage(undefined)}>Cancel</button>
              </form>:<div>
                <button disabled={busy} onClick={()=>setManage({thread,name:thread.title,remove:false})}>Rename</button>
                <button disabled={busy} onClick={()=>setManage({thread,name:thread.title,remove:true})}>Delete</button>
              </div>}
            </article>)}
            {more&&<button disabled={busy} onClick={()=>list(more)}>More conversations</button>}
          </section>
          <section className="lx-panel" aria-label="Conversation">
            {chosen&&threads&&<Chat key={chosen.key} assistant={assistant} tenant={tenant} id={chosen.id} refresh={refresh} pending={pending} remember={remember} resolve={resolve} changed={changed} draft={draft} overview={overview} onPanel={setPanel}/>}
          </section>
        </div>
      </div>
    </>}
  </div>;
}

function Authority({overview:o}:{overview:AssistantOverview}){
  const local=(iso:string)=>new Date(iso).toLocaleString(undefined,{timeZone:o.business.timezone});
  return <section className="lx-panel"><h2>Permissions &amp; usage</h2>
    <p>Business owner · {local(o.now)} · {o.business.timezone}</p>
    <p>{Math.round(100*o.usage.used/o.usage.limit)}% used · Resets {local(o.usage.resetsAt)}</p>
    {Object.entries(o.connections).map(([key,value])=><p key={key}>{key==='model'?'AI':key==='sms'?'SMS':'Email'} · {value==='simulated'?'Simulated, no live provider':value.replaceAll('_',' ')}</p>)}
    <p>Only your approval can apply a proposal. {Object.values(ASSISTANT_RISK).map(r=>r.label+(r.confirm?' (second confirmation required)':'')).join(' · ')}</p>
    {o.capabilities.map(item=><article key={item.area}><strong>{item.label}</strong> · {item.read?'Can read':'No read access'} · {item.change?'Can propose changes':'Cannot change'} {item.note}</article>)}
  </section>;
}

function Decisions({assistant,tenant,waiting,threads,open,overview,onPanel}:API&{overview:AssistantOverview;onPanel:(name:'messages'|'notes')=>void;waiting:boolean;threads:AssistantConversation[];open:(id:string)=>void}){
  const [cards,setCards]=useState<AssistantProposal[]>([]),[next,setNext]=useState<string|null>(null);
  const [busy,setBusy]=useState(true),[error,setError]=useState('');
  const serial=useRef(0);
  async function load(cursor?:string){
    const run=++serial.current;
    setBusy(true);setError('');
    try{
      const data=await assistant.proposals(tenant,{waiting,cursor});
      if(run===serial.current){setCards(old=>cursor?mergeById(old,data.proposals):data.proposals);setNext(data.nextCursor);}
    }catch(err){if(run===serial.current)setError((err as Error).message);}
    finally{if(run===serial.current)setBusy(false);}
  }
  useEffect(()=>{void load();return ()=>{serial.current++;};},[waiting,tenant,assistant]);
  return <section className="lx-panel"><h2>{waiting?'Waiting for your decision':'Proposal history'}</h2>
    {busy?<p role="status">Loading proposals…</p>:error?<p role="alert">{error} <button onClick={()=>load()}>Load again</button></p>:!cards.length&&<p>No matching proposals.</p>}
    {cards.map(card=><article key={card.id}><strong dir="auto">{card.title}</strong> · #{card.number} · {card.status}
      &nbsp;{card.conversationId?<button dir="auto" onClick={()=>open(card.conversationId!)}>{threads.find(t=>t.id===card.conversationId)?.title??'Open conversation'}</button>:<p>Conversation deleted</p>}
      {card.receipt&&<Receipt receipt={card.receipt} timezone={overview.business.timezone} onPanel={onPanel}/>}
      <details><summary>Review proposal #{card.number}</summary>
        <Review card={card} timezone={overview.business.timezone} now={overview.now}/>
      </details>
    </article>)}
    {next&&<button disabled={busy} onClick={()=>load(next)}>More proposals</button>}
  </section>;
}
