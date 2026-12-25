import {useEffect,useRef,useState} from 'react';
import {ProposalCard} from './AssistantProposalCard';
import {ASSISTANT_CONTROLS,ASSISTANT_LIMITS,type AssistantOverview,assistantReplyBlocks,type AssistantDecision,type AssistantProposal,type AssistantReplySpan,type AssistantTurn,type AssistantTurnInput} from '@lumin/contracts';
import {mergeById,type AssistantClient,type AssistantError,type AssistantQuestion,type FollowOptions,type LiveTurn} from '@lumin/runtime-client';

type Props={
  assistant:AssistantClient;tenant:string;id?:string;changed:()=>void;overview:AssistantOverview;
  draft:{current:string};onPanel:(name:'notes'|'messages')=>void;
};
export function Chat({assistant,tenant,id,changed,overview,draft,onPanel}:Props){
  const [mode,setMode]=useState<'act'|'explain'>('explain');
  const [earlier,setEarlier]=useState(false),[reading,setReading]=useState(false);
  const [loaded,setLoaded]=useState(!id),[stopping,setStopping]=useState(false);
  const [turns,setTurns]=useState<AssistantTurn[]>([]),[cards,setCards]=useState<AssistantProposal[]>([]),[link,setLink]=useState<LiveTurn['link']|null>(null);
  const [text,setText]=useState(()=>draft.current),[said,setSaid]=useState<string>(),[error,setError]=useState<AssistantError|null>(null);
  const [lost,setLost]=useState<AssistantQuestion|null>(null),[deciding,setDeciding]=useState(false),[full,setFull]=useState(false),page=useRef(new AbortController());
  const last=turns.at(-1),running=last?.status==='running',conversationId=last?.conversationId??id,waiting=cards.filter(({status})=>status==='waiting').length;
  const onChange=(live:LiveTurn)=>{setTurns(old=>mergeById(old,[live.turn]));setCards(old=>mergeById(old,live.proposals));setLoaded(true);setLink(live.link);setFull(live.conversation.state==='full');};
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
      if(asked&&!draft.current)draft.current=asked;
      if(!loading||watched.current)changed();
      return;
    }
    if(question||!loading||watched.current)changed();
    setLink(null);setError(problem);
    if(!question)return;
    if(problem!.kind==='unknown'){if(asked)draft.current=asked;return setLost(question);}
    // It was refused, so it is not in the conversation, and its text goes back into the field.
    setTurns(old=>old.filter(turn=>turn.id!==question.turnId));
    if(asked)write(asked);
  }
  /** Continue sends no text, so what is in the field stays there. */
  const send=(question:AssistantQuestion)=>{if(question.input.kind==='message')write('');setLost(null);void follow(options=>assistant.send(tenant,question,options));};
  const ask=(input:AssistantTurnInput)=>send({mode,input,conversationId});
  function load(){
    page.current.abort();page.current=new AbortController();
    if(conversationId)void follow(async options=>{
      setLink('reconnecting');
      // A first question that has not arrived leaves no conversation behind.
      const found=await assistant.conversation(tenant,conversationId).catch((error:AssistantError)=>{if(id||error.reason!=='NOT_FOUND')throw error;return null;});
      if(options.signal.aborted)return;
      const turns=found?.turns??[],open=turns.find(turn=>turn.status==='running');
      setLoaded(true);setEarlier(!!found?.hasEarlier);setTurns(turns);setCards(found?.proposals??[]);setFull(found?.conversation.state==='full');setLost(null);
      // What nobody was sure about: either it has arrived, or its text goes back into the field.
      const unsent=lost?.input.kind==='message'?lost.input.text:text;
      if(unsent&&lost)write(turns.some(turn=>turn.id===lost.turnId)?'':unsent);
      watched.current=!!open;
      if(open)await assistant.watch(tenant,open.id,options);
    },true);
  }
  useEffect(()=>{load();return ()=>page.current.abort();},[]);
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

  const ready=overview.status==='ready'&&loaded&&!lost&&!link&&!running&&!deciding&&!full;
  const tooLong=text.length>ASSISTANT_LIMITS.message;
  return <>
    {earlier&&<button disabled={reading||deciding||!!link} onClick={previous}>{reading?'Loading…':'Earlier turns'}</button>}
    {loaded&&!turns.length&&<p>Ask about your business or prepare a change. You review proposals before anything changes.</p>}
    {turns.map(turn=><article key={turn.id}>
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
    {!link&&lost&&<button onClick={()=>send(lost)}>Send again</button>}
    {!link&&conversationId&&(error||running)&&<button onClick={load}>Load again</button>}
    {ready&&assistant.mayContinue(turns,cards)&&<button onClick={()=>ask({kind:'continue'})}>{last!.status==='failed'?'Try again':'Continue'}</button>}
    {full&&<p>This conversation is full. Start a new one to carry on.</p>}
    {loaded&&!lost&&!running&&!link&&!full&&<form onSubmit={event=>{event.preventDefault();if(ready&&text.trim()&&!tooLong)ask({kind:'message',text});}}>
      <label>Mode<select value={mode} onChange={event=>setMode(event.target.value==='act'?'act':'explain')}>
        <option value="explain">{ASSISTANT_CONTROLS.explain}</option><option value="act">{ASSISTANT_CONTROLS.act}</option>
      </select></label>
      <label>Question<textarea dir="auto" autoFocus={last?.question} value={text} onChange={event=>write(event.target.value)}/></label>
      {tooLong&&<p role="alert">Use up to {ASSISTANT_LIMITS.message} characters.</p>}
      <button disabled={!ready||!text.trim()||tooLong}>Send</button>
    </form>}
  </>;
}
const words=(spans:AssistantReplySpan[])=>spans.map(({text,style},n)=>style==='bold'?<strong key={n}>{text}</strong>:style==='code'?<code key={n}>{text}</code>:text);
export const Reply=({text}:{text:string})=><div dir="auto" style={{whiteSpace:'pre-line'}}>{assistantReplyBlocks(text).map((block,n)=>{
  if(block.type!=='list')return block.type==='heading'?<h4 key={n}>{words(block.spans)}</h4>:<p key={n}>{words(block.spans)}</p>;
  const items=block.items.map((spans,m)=><li key={m}>{words(spans)}</li>);
  return block.ordered?<ol key={n} start={block.start}>{items}</ol>:<ul key={n}>{items}</ul>;
})}</div>;
