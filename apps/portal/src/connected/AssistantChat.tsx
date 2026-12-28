import {useEffect,useRef,useState} from 'react';
import {ProposalCard} from './AssistantProposalCard';
import {ASSISTANT_CONTROLS,ASSISTANT_LIMITS,type StartAssistantTurn,type AssistantOverview,assistantReplyBlocks,type AssistantDecision,type AssistantProposal,type AssistantReplySpan,type AssistantTurn,AssistantTurnInput} from '@lumin/contracts';
import {mergeById,type AssistantClient,type AssistantError,type FollowOptions,type LiveTurn} from '@lumin/runtime-client';

type Props={
  assistant:AssistantClient;tenant:string;id?:string;changed:()=>void;overview:AssistantOverview;
  refresh:number;pending?:StartAssistantTurn;remember:(question:StartAssistantTurn)=>void;resolve:(turnId:string)=>void;
  draft:{current:string};onPanel:(name:'notes'|'messages')=>void;
};
export function Chat({assistant,tenant,id,changed,overview,draft,onPanel,refresh,pending,remember,resolve}:Props){
  const [mode,setMode]=useState<'act'|'explain'>('explain');
  const [earlier,setEarlier]=useState(false),[reading,setReading]=useState(false);
  const [loaded,setLoaded]=useState(!id),[stopping,setStopping]=useState(false);
  const [turns,setTurns]=useState<AssistantTurn[]>([]),[cards,setCards]=useState<AssistantProposal[]>([]),[link,setLink]=useState<LiveTurn['link']|null>(null);
  const [text,setText]=useState(()=>draft.current),[said,setSaid]=useState<string>(),[error,setError]=useState<AssistantError|null>(null);
  const [lost,setLost]=useState<StartAssistantTurn|null>(null),[deciding,setDeciding]=useState(false),[full,setFull]=useState(false),page=useRef(new AbortController());
  const last=turns.at(-1),running=last?.status==='running',conversationId=last?.conversationId??id??lost?.conversationId,waiting=cards.filter(({status})=>status==='waiting').length;
  const onChange=(live:LiveTurn)=>{
    if(live.link==='live')resolve(live.turn.id);
    setTurns(old=>mergeById(old,[live.turn]));setCards(old=>mergeById(old,live.proposals));setLoaded(true);setLink(live.link);setFull(live.conversation.state==='full');};
  const write=(words:string)=>{setText(words);draft.current=words;};
  const onDecision=({proposal,others}:AssistantDecision)=>setCards(old=>mergeById(old,[proposal,...others]));

  /** Shows an answer until it ends, one way or the other. */
  const watched=useRef(false);
  async function follow(work:(options:Required<FollowOptions>)=>Promise<unknown>,loading=false){
    const {signal}=page.current;
    setError(null);setSaid(undefined);
    const problem=await work({onChange,signal}).then(()=>null,error=>error as AssistantError),question=problem?.question,asked=question?.input.kind==='message'?question.input.text:'';
    if(signal.aborted){
      // Leaving a conversation stops listening, not the server's work.
      // Leave any uncertain turn intact for readback on return.
      if(!loading||watched.current)changed();
      return;
    }
    if(question||!loading||watched.current)changed();
    setLink(null);setError(problem);
    if(!question)return;
    if(problem!.kind==='unknown')return setLost(question);
    resolve(question.turnId);
    // It was refused, so it is not in the conversation, and its text goes back into the field.
    setTurns(old=>old.filter(turn=>turn.id!==question.turnId));
    if(asked)write(asked);
  }
  /** Continue sends no text, so what is in the field stays there. */
  const send=(question:StartAssistantTurn)=>{
    // Record the exact request before dispatch. A remount must never turn an
    // uncertain question into an editable draft with a different identity.
    remember(question);
    if(question.input.kind==='message'&&!lost)write('');
    setLost(null);
    void follow(options=>assistant.send(tenant,question,options));
  };
  const ask=(input:AssistantTurnInput)=>{
    if(!pending)send({mode,input,conversationId:conversationId??crypto.randomUUID(),turnId:crypto.randomUUID()});
  };
  function load(){
    page.current.abort();page.current=new AbortController();
    if(conversationId)void follow(async options=>{
      const check=pending?.conversationId===conversationId?pending:undefined;
      setLink('reconnecting');setLoaded(false);setCards([]);setEarlier(false);
      // A first question that has not arrived leaves no conversation behind.
      const found=await assistant.conversation(tenant,conversationId).catch((error:AssistantError)=>{if((id&&!check)||error.reason!=='NOT_FOUND')throw error;return null;});
      if(options.signal.aborted)return;
      const turns=found?.turns??[],open=turns.find(turn=>turn.status==='running');
      setLoaded(true);setEarlier(!!found?.hasEarlier);setTurns(turns);setCards(found?.proposals??[]);setFull(found?.conversation.state==='full');setLost(null);
      if(check){
        if(turns.some(turn=>turn.id===check.turnId))resolve(check.turnId);
        else setLost(check);
      }
      watched.current=!!open;
      if(open)await assistant.watch(tenant,open.id,options);
    },true);
  }
  useEffect(()=>{load();return ()=>page.current.abort();},[]);
  // Manual refresh reads the active transcript too. Defer it while sending,
  // streaming, reading older turns or waiting for a decision receipt.
  const lastRefresh=useRef(refresh);
  useEffect(()=>{
    if(refresh===lastRefresh.current||link||deciding||reading||stopping)return;
    lastRefresh.current=refresh;
    load();
  },[refresh,link,deciding,reading,stopping]);
  /** Something was asked in another window meanwhile. */
  const gap=!running&&turns.some((turn,n)=>n>0&&turn.number>turns[n-1]!.number+1);
  useEffect(()=>{if(gap)load();},[gap]);

  async function previous(){
    if(!conversationId||!turns[0]||reading)return;
    const {signal}=page.current;
    setReading(true);setError(null);
    try{
      const history=await assistant.conversation(tenant,conversationId,turns[0].number);
      if(signal.aborted)return;
      setTurns(current=>mergeById(history.turns,current));
      setCards(current=>mergeById(history.proposals,current).sort((a,b)=>a.number-b.number));
      setEarlier(history.hasEarlier);
      if(lost&&history.turns.some(turn=>turn.id===lost.turnId)){
        resolve(lost.turnId);
        setLost(null);
      }
    }catch(err){if(!signal.aborted)setError(err as AssistantError);}
    finally{if(!signal.aborted)setReading(false);}
  }

  /** While a decision is on its way, no other button of a card can be pressed. */
  async function press(work:()=>Promise<string|undefined>){
    if(deciding)return;
    setDeciding(true);setError(null);setSaid(undefined);
    await work().then(setSaid,setError);
    if(!page.current.signal.aborted)setDeciding(false);
    changed();
  }
  const decide=(card:AssistantProposal,decision:'approve'|'reject')=>press(async()=>{const decided=await assistant.decide(tenant,card,decision);onDecision(decided);return decided.message;});
  const approveAll=()=>press(async()=>(await assistant.approveAll(tenant,cards,onDecision)).at(-1)?.message);

  const ready=!pending&&overview.status==='ready'&&loaded&&!lost&&!link&&!running&&!deciding&&!full;
  const tooLong=text.length>ASSISTANT_LIMITS.message;
  const canPrepareCatalog=ready&&overview.connections.model==='connected'&&overview.capabilities.some(c=>c.area==='catalog'&&c.change);
  return <>
    {earlier&&<button disabled={reading||deciding||!!link} onClick={previous}>{reading?'Loading…':'Earlier turns'}</button>}
    {loaded&&!lost&&!turns.length&&<p>Ask about your business or prepare a change. You review proposals before anything changes.</p>}
    {loaded&&turns.map(turn=><article key={turn.id}>
      {turn.request===null?<hr/>:<p dir="auto" style={{whiteSpace:'pre-line'}}>{turn.request}</p>}
      <Reply text={turn.reply}/>
      {turn.activities.map(({id,label,state})=><small key={id}>{label} ({state}) </small>)}
      {turn.problem?<p>{turn.problem.message}</p>:turn.status==='stopped'&&<p>Stopped</p>}
    </article>)}
    {cards.map(card=><ProposalCard key={card.id} card={card} busy={deciding||reading} onPanel={onPanel} timezone={overview.business.timezone} now={overview.now} decide={decision=>decide(card,decision)}
      again={ready&&['stale','failed'].includes(card.status)&&card.decidedAt!>(last?.startedAt??'')&&assistant.mayContinue(turns,[card])?()=>ask({kind:'continue'}):undefined}/>)}
    {waiting>0&&<p>Waiting for your decision: {waiting} {assistant.approvable(cards).length>1&&<button disabled={deciding||reading} onClick={approveAll}>Approve all</button>}</p>}
    {said&&<p role="status">{said}</p>}
    {error&&<p role="alert">{error.message}</p>}
    {link==='sending'?<p role="status">Sending …</p>:link==='reconnecting'&&<p role="status">Connecting …</p>}
    {running&&link&&<button disabled={stopping||last.stopRequested} onClick={()=>{setStopping(true);void assistant.stop(tenant,last.id).catch(setError).finally(()=>setStopping(false));}}>{stopping||last.stopRequested?'Stopping …':'Stop'}</button>}
    {!link&&loaded&&lost&&<>
      <p role="status">Delivery is uncertain. Check the conversation or retry the same request.</p>
      {lost.input.kind==='message'&&last?.id!==lost.turnId&&<blockquote dir="auto">{lost.input.text}</blockquote>}
      <button disabled={reading||deciding||overview.status!=='ready'||(running&&last?.id!==lost.turnId)} onClick={()=>send(lost)}>Send again</button>
      <button disabled={reading} onClick={()=>{resolve(lost.turnId);setLost(null);setTurns(old=>old.filter(turn=>turn.id!==lost.turnId));setError(null);}}>Dismiss retry</button>
    </>}
    {pending&&!lost&&!link&&loaded&&pending.conversationId!==conversationId&&<p role="status">Check the pending question before sending another one.</p>}
    {!link&&conversationId&&(error||running)&&<button onClick={load}>Load again</button>}
    {ready&&assistant.mayContinue(turns,cards)&&<button onClick={()=>ask({kind:'continue'})}>{last!.status==='failed'?'Try again':'Continue'}</button>}
    {full&&<p>This conversation is full. Start a new one to carry on.</p>}
    {loaded&&!lost&&!running&&!link&&!full&&<form onSubmit={event=>{event.preventDefault();if(ready&&text.trim()&&!tooLong)ask({kind:'message',text});}}>
      <label>Mode<select value={mode} onChange={event=>setMode(event.target.value==='act'?'act':'explain')}>
        <option value="explain">{ASSISTANT_CONTROLS.explain}</option><option value="act">{ASSISTANT_CONTROLS.act}</option>
      </select></label>
      {canPrepareCatalog&&(mode==='act'?<CatalogText question={text} write={write}/>:
        <small>Choose {ASSISTANT_CONTROLS.act} to propose services or packages from your description or a text file.</small>)}
      <label>Question<textarea dir="auto" autoFocus={last?.question} value={text} onChange={event=>write(event.target.value)}/></label>
      {tooLong&&<p role="alert">Use up to {ASSISTANT_LIMITS.message} characters.</p>}
      <button disabled={!ready||!text.trim()||tooLong}>Send</button>
    </form>}
  </>;
}

// No upload endpoint. Only reviewed text joins the existing owner-scoped
// draft. Sending that draft and approving any resulting proposal stay separate.
function CatalogText({question,write}:{question:string;write:(value:string)=>void}){
  const reader=useRef<FileReader>();
  const [preview,setPreview]=useState(''),[problem,fail]=useState('');
  useEffect(()=>()=>reader.current?.abort(),[]);
  function review(file:File){
    reader.current?.abort();setPreview('');fail('');
    const invalid='Choose a non-empty UTF-8 text, Markdown or CSV file with no binary content.';
    if(!/\.(txt|md|csv)$/i.test(file.name)||!file.size)return fail(invalid);
    if(file.size>ASSISTANT_LIMITS.message*4)return fail('Choose a shorter service list.');
    const task=new FileReader();
    reader.current=task;
    task.onerror=()=>fail('Could not read this file. Choose it again.');
    task.onload=()=>{
      try{
        const text=new TextDecoder('utf-8',{fatal:true}).decode(task.result as ArrayBuffer);
        const parsed=AssistantTurnInput.safeParse({kind:'message',text});
        if(!parsed.success||parsed.data.kind!=='message')return fail(text.length>ASSISTANT_LIMITS.message?'Choose a shorter service list.':invalid);
        setPreview(parsed.data.text);
      }catch{fail(invalid);}
    };
    task.readAsArrayBuffer(file);
  }
  const combined=[question,preview].filter(Boolean).join('\n\n');
  const tooLong=combined.length>ASSISTANT_LIMITS.message;
  return <details>
    <summary>Add service or package details from a file</summary>
    <p>Check the text for private details or unwanted instructions. Only the question is shared with the assistant when you press Send.</p>
    <label>Service list (.txt, .md or .csv)<input type="file" accept=".txt,.md,.csv" onChange={e=>{
      const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)review(file);
    }}/></label>
    {problem&&<p role="alert">{problem}</p>}
    {preview&&<>
      <label>Text to add<textarea dir="auto" readOnly value={preview}/></label>
      {tooLong&&<p role="alert">Shorten your question or file to fit {ASSISTANT_LIMITS.message} characters in total.</p>}
      <button type="button" disabled={tooLong} onClick={()=>{write(combined);setPreview('');}}>Add reviewed text to question</button>
      <button type="button" onClick={()=>setPreview('')}>Discard file</button>
    </>}
  </details>;
}
const words=(spans:AssistantReplySpan[])=>spans.map(({text,style},n)=>style==='bold'?<strong key={n}>{text}</strong>:style==='code'?<code key={n}>{text}</code>:text);
export const Reply=({text}:{text:string})=><div dir="auto" style={{whiteSpace:'pre-line'}}>{assistantReplyBlocks(text).map((block,n)=>{
  if(block.type!=='list')return block.type==='heading'?<h4 key={n}>{words(block.spans)}</h4>:<p key={n}>{words(block.spans)}</p>;
  const items=block.items.map((spans,m)=><li key={m}>{words(spans)}</li>);
  return block.ordered?<ol key={n} start={block.start}>{items}</ol>:<ul key={n}>{items}</ul>;
})}</div>;
