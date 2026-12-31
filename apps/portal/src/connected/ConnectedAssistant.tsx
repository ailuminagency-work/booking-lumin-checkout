import {useEffect,useRef,useState,type ReactNode} from 'react';
import {StartAssistantTurn,ASSISTANT_LIMITS,ASSISTANT_RISK,type AssistantConversation,type AssistantDomain,type AssistantDomainView,type AssistantOverview,type AssistantPlace,type AssistantProposal} from '@lumin/contracts';
import {mergeById,type AssistantClient} from '@lumin/runtime-client';
import {Receipt,Review} from './AssistantProposalCard';
import {Chat,type PendingQuestion} from './AssistantChat';
import {readPlace,useAtHand,type MaterialPlace} from './AssistantFiles';
import {assistantDraftKey} from './assistant-draft';
import {openRecord} from './assistant-place';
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
  const reading=key&&key+':files';
  return {
    /** How far the owner's files are read. Their names and a fingerprint, never a word from them. */
    get files(){
      try{return reading?readPlace(JSON.parse(sessionStorage.getItem(reading)??'null')):undefined;}catch{return undefined;}
    },
    set files(value:MaterialPlace|undefined){
      try{if(reading){if(value)sessionStorage.setItem(reading,JSON.stringify(value));else sessionStorage.removeItem(reading);}}catch{/* Then a reload begins with the first part. */}
    },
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
/** Without an open page: what most owners begin with. */
const beginnings:AssistantDomain[]=['onboarding','availability','bookings'];
type Beside={
  /** Beside a page instead of as the page: the conversation and what waits, without the lists. */
  compact?:boolean;
  /** The page and record the owner has open. */
  place?:AssistantPlace;
  close?:()=>void;expand?:()=>void;
  /** An approval has changed something. */
  applied?:()=>void;notice?:ReactNode;
};
export function ConnectedAssistant({assistant,tenant,access,actor,compact=false,place,close,expand,applied,notice}:API&Beside&{actor?:string;access:ReturnType<typeof useAssistantAccess>}){
  const [panel,setPanel]=useState<Panel>('chat');
  const [threads,setThreads]=useState<AssistantConversation[]>();
  const [chosen,setChosen]=useState<{id?:string;key:number}>();
  const [more,setMore]=useState<string|null>(null);
  const [manage,setManage]=useState<{thread:AssistantConversation;name:string;remove:boolean}>();
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [draft]=useState(()=>draftFor(tenant,actor));
  const [pending,setPending]=useState(draft.pending),atHand=useAtHand(draft);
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
  // A server that does not know this yet would refuse a question with a page, so nothing is said about the page without it.
  const [domains,setDomains]=useState<AssistantDomainView[]>();
  const [leftOut,leaveOut]=useState<string>();
  const known=place&&domains?.find(item=>item.domain===place.domain),placeKey=known&&JSON.stringify(place),told=!!known&&leftOut!==placeKey;
  const hints=known?known.ask:domains?.filter(item=>beginnings.includes(item.domain)).flatMap(item=>item.ask.slice(0,1));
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
    const reading=new AbortController();
    if(overview){
      void list();
      void assistant.capabilities(tenant,reading.signal).then(data=>setDomains(data.domains),()=>{/* It works without them. */});
    }
    return ()=>{mounted.current=false;serial.current++;reading.abort();};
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
      if(remove){atHand.deleted(thread.id,pending?.turnId);setChosen(undefined);setThreads(undefined);}
      setManage(undefined);changed();
    }catch(err){
      setBusy(false);setError((err as Error).message);setManage(undefined);
    }
  }
  const onPanel=(name:'notes'|'messages')=>{setPanel(name);if(compact)expand?.();};
  const shown:Panel=compact&&panel!=='waiting'?'chat':panel,views=useRef<HTMLElement>(null);
  // The row of views stays on top of a long page. The one that is chosen there begins at its beginning, and the conversation at its end.
  useEffect(()=>{
    const above=compact||shown==='chat'?0:views.current?.previousElementSibling?.getBoundingClientRect().bottom??0;
    if(above<0)window.scrollBy(0,above);
  },[shown,compact]);
  return <div className="owner-assistant" data-compact={compact||undefined}>
    {compact?<header className="assistant-bar">
      <h2>Operator AI</h2>
      <button type="button" onClick={expand}>Open full page</button>
      <button type="button" aria-label="Close Operator AI" onClick={close}><span aria-hidden="true">×</span></button>
    </header>:<h1>Operator AI</h1>}
    {!overview&&!access.error&&<p role="status">Loading …</p>}
    {access.error&&<p role="alert">{access.error.message} <button onClick={access.refresh}>Load again</button></p>}
    {overview&&<>
      {!compact&&<p><strong dir="auto">{overview.business.name}</strong> · {overview.status.replaceAll('_',' ')} · {overview.business.timezone}</p>}
      {overview.notice&&<p role="status">{overview.notice}</p>}
      {overview.connections.model==='simulated'&&<p role="note">Simulated AI responses. No live AI provider is connected.</p>}
      <nav ref={views} aria-label="Assistant views">{(compact?['chat','waiting'] as const:Object.keys(panels) as Panel[]).map(p=>
        <button key={p} aria-pressed={shown===p} onClick={()=>setPanel(p)}>{compact&&p==='chat'?'Conversation':panels[p]}{p==='waiting'?' ('+overview.waitingProposals+')':''}</button>)}
        {compact&&<button onClick={()=>open()}>New conversation</button>}</nav>
      {notice}
      {!compact&&!error&&shown==='chat'&&<button disabled={busy} onClick={()=>{setRefresh(n=>n+1);changed();}}>Refresh assistant</button>}
      {error&&<p role="alert">{error} <button disabled={busy} onClick={()=>{setManage(undefined);changed();}}>Load again</button></p>}
      {shown==='access'?<Authority overview={overview}/>:shown==='waiting'||shown==='history'?
        <Decisions key={shown+updates} overview={overview} onPanel={onPanel} waiting={shown==='waiting'} assistant={assistant} tenant={tenant} threads={threads??[]} open={open}/>:
        shown!=='chat'?<AssistantTools key={shown} panel={shown} assistant={assistant} tenant={tenant} overview={overview} changed={changed}/>:null}
      <div hidden={shown!=='chat'}>
        <div className="assistant-grid">
          <section className="lx-panel" aria-label="Conversations" hidden={compact&&(!pending||pending.conversationId===chosen?.id)}>
            {!compact&&<button onClick={()=>open()}>New conversation</button>}
            {pending&&pending.conversationId!==chosen?.id&&<button onClick={()=>open(pending.conversationId)}>Check pending question</button>}
            {!compact&&busy&&<p role="status">Updating conversations…</p>}
            {!compact&&threads?.map(thread=><article key={thread.id}>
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
            {!compact&&more&&<button disabled={busy} onClick={()=>list(more)}>More conversations</button>}
          </section>
          <section className="lx-panel assistant-talk" aria-label="Conversation">
            {!compact&&<h2 className="visually-hidden">Conversation</h2>}
            {compact&&!threads&&!error&&<p role="status">Loading the conversation …</p>}
            {chosen&&threads&&<Chat key={chosen.key} assistant={assistant} tenant={tenant} id={chosen.id} refresh={refresh} pending={pending} remember={remember} resolve={resolve} changed={changed} draft={draft} atHand={atHand} openOther={open} overview={overview} onPanel={onPanel}
              place={told?place:undefined} hints={hints} applied={applied} about={known&&place&&<div className="assistant-place">
                <p>{told?<>Knows this page: <strong>{known.title}</strong>{place.record?', '+openRecord[place.record.type]:''}{' '}
                  <button type="button" onClick={()=>leaveOut(placeKey)}>Leave out</button></>:
                  <>Does not know this page.{' '}<button type="button" onClick={()=>leaveOut(undefined)}>Tell it</button></>}</p>
                {/* Where it cannot prepare anything, the owner hears at once what holds there. */}
                {!known.prepare&&<p>{known.note} {known.cannot.join(' ')}</p>}
              </div>}/>}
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
