import {Fragment,useEffect,useRef,useState,type ReactNode} from 'react';
import {ProposalCard} from './AssistantProposalCard';
import {AttachedFiles,CatalogFile,ReadFiles,ReadingProgress,ReferencePreview,afterDismissal,afterRefusal,afterTurn,partNote,placeAfterReload,type AtHand,type Material} from './AssistantFiles';
import {LibraryPicture} from './AssistantPicture';
import {ASSISTANT_CONTROLS,ASSISTANT_LIMITS,type AssistantPlace,type StartAssistantTurn,type AssistantOverview,assistantReplyBlocks,linesAskedAbout,withoutPartNote,type AssistantDecision,type AssistantProposal,type AssistantReplySpan,type AssistantTurn,type AssistantTurnInput} from '@lumin/contracts';
import {mergeById,type AssistantClient,type AssistantError,type FollowOptions,type LiveTurn} from '@lumin/runtime-client';

export type PendingQuestion=StartAssistantTurn&{requiresFile?:true};
type Props={
  assistant:AssistantClient;tenant:string;id?:string;changed:()=>void;overview:AssistantOverview;
  refresh:number;pending?:PendingQuestion;remember:(question:StartAssistantTurn)=>void;resolve:(turnId:string)=>void;
  draft:{current:string};onPanel:(name:'notes'|'messages')=>void;
  /** Files and a picture that are chosen and not sent yet. They stay when another conversation is opened. */
  atHand:AtHand;/** Without an id: a new conversation. */openOther:(conversationId?:string)=>void;
  /** The page and record that go with the next question, what is said about them above the field, and questions to begin with. */
  place?:AssistantPlace;about?:ReactNode;hints?:string[];
  applied?:()=>void;
};
export function Chat({assistant,tenant,id,changed,overview,draft,onPanel,refresh,pending,remember,resolve,place,about,hints,applied,atHand,openOther}:Props){
  const {material,setMaterial,left,settle,opened,picture}=atHand,reviewing=opened.opening||opened.parts.length>0;
  // Files and pictures go on where proposals are written, and so does a question about lines of a file.
  const [mode,setMode]=useState<'act'|'explain'>(()=>left||material&&!material.finished||reviewing||picture?.src||linesAskedAbout(draft.current)?'act':'explain');
  const [earlier,setEarlier]=useState(false),[reading,setReading]=useState(false);
  const [loaded,setLoaded]=useState(!id),[stopping,setStopping]=useState(false);
  const [turns,setTurns]=useState<AssistantTurn[]>([]),[cards,setCards]=useState<AssistantProposal[]>([]),[link,setLink]=useState<LiveTurn['link']|null>(null);
  const [text,setText]=useState(()=>draft.current),[said,setSaid]=useState<string>(),[error,setError]=useState<AssistantError|null>(null);
  const [lost,setLost]=useState<PendingQuestion|null>(null),[deciding,setDeciding]=useState(false),[full,setFull]=useState(false),page=useRef(new AbortController());
  const catalogAllowed=overview.status==='ready'&&overview.connections.model==='connected'&&overview.capabilities.some(c=>c.area==='catalog'&&c.change);
  const last=turns.at(-1),running=last?.status==='running',conversationId=last?.conversationId??id??lost?.conversationId,waiting=cards.filter(({status})=>status==='waiting').length;
  // A part that was asked in another conversation has its answer there, and nothing follows by itself here. A new one is known by its first question before it answers.
  const begins=useRef<string>(),here=!material?.conversationId||[conversationId,begins.current].includes(material.conversationId),away=!!material?.turnId&&!here,asks=here&&material?.why==='question';
  const part=material&&!material.finished?material.parts[material.at]:undefined,goes=mode==='act'&&!away?part:undefined,sent=material?.turnId&&turns.find(({id})=>id===material.turnId);
  useEffect(()=>{if(sent&&sent.status!=='running'&&!link)setMaterial(old=>old&&afterTurn(old,sent));},[sent,link]);
  // The last part before a reload counts as soon as it is known how its answer ended, here or in the conversation it was asked in.
  // A question that is not among the newest there never arrived, unless that is just what the owner has to decide about.
  const arrived=(turns:readonly AssistantTurn[],all:boolean)=>{const next=left&&placeAfterReload(left,turns,all&&!(left.turnId&&pending?.turnId===left.turnId),reviewing);if(next!==left)settle(next);};
  useEffect(()=>arrived(turns,loaded&&left?.conversationId===conversationId),[turns,left,loaded,pending]);
  useEffect(()=>{
    if(!loaded||!left?.turnId||!left.conversationId||left.conversationId===conversationId)return;
    let shown=true;
    void assistant.conversation(tenant,left.conversationId).then(({turns})=>{if(shown)arrived(turns,true);},
      (error:AssistantError)=>{/* It stays where it was, unless that is gone. */if(shown&&error.reason==='NOT_FOUND')atHand.deleted(left.conversationId!,pending?.turnId);});
    return ()=>{shown=false;};
    // The answer can have ended by the time the file is chosen again.
  },[loaded,left?.turnId,reviewing]);
  const onChange=(live:LiveTurn)=>{
    if(live.link==='live')resolve(live.turn.id);
    setTurns(old=>mergeById(old,[live.turn]));setCards(old=>mergeById(old,live.proposals));setLoaded(true);setLink(live.link);setFull(live.conversation.state==='full');};
  const write=(words:string)=>{setText(words);draft.current=words;};
  const onDecision=({proposal,others,outcome}:AssistantDecision)=>{
    setCards(old=>mergeById(old,[proposal,...others]));
    if(outcome==='applied')applied?.();
  };

  /** Shows an answer until it ends, one way or the other. */
  const watched=useRef(false),newest=useRef(material);
  newest.current=material;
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
    // A part that went by itself has none of its own, and what is written there by now stays.
    const words=newest.current?.turnId===question.turnId?newest.current.own:withoutPartNote(asked);
    if(words)write([...new Set([words,draft.current.trim()])].filter(Boolean).join('\n\n'));
    setMaterial(old=>old&&afterRefusal(old,question.turnId));
  }
  /** Continue sends no text, so what is in the field stays there. */
  const send=(question:StartAssistantTurn)=>{
    // Record the exact request before dispatch. A remount must never turn an
    // uncertain question into an editable draft with a different identity.
    remember(question);
    setLost(null);
    void follow(options=>assistant.send(tenant,question,options));
  };
  /** Without words from the field, the next part of the owner's files follows with the words that began them. */
  const ask=(input:AssistantTurnInput|'next part')=>{
    if(pending)return;
    if(input==='next part')return askWith({kind:'message',text:material!.words},null);
    askWith(input,input.kind==='message'?input.text:null);
  };
  function askWith(input:AssistantTurnInput,own:string|null){
    const turnId=crypto.randomUUID(),to=conversationId??crypto.randomUUID(),files=goes&&catalogAllowed&&input.kind==='message'?material:undefined;
    begins.current=to;
    if(files&&input.kind==='message')setMaterial(newest.current={...files,turnId,conversationId:to,go:false,held:undefined,why:undefined,own,before:{why:files.why,conversationId:files.conversationId},words:own===null||aside?files.words||input.text:input.text,
      parts:files.parts.map((item,n)=>n===files.at?{...item,asked:turnId}:item)});
    send({mode,input:files&&input.kind==='message'?{...input,text:input.text+partNote(files)}:input,conversationId:to,turnId,
      ...(place&&input.kind==='message'?{place}:{}),
      ...(files?{catalogSource:goes!.source}:{})});
    if(own!==null)write('');
  }
  function load(){
    page.current.abort();page.current=new AbortController();
    if(conversationId)void follow(async options=>{
      const check=pending?.conversationId===conversationId?pending:undefined;
      setLink('reconnecting');setLoaded(false);setCards([]);setEarlier(false);
      // A first question that has not arrived leaves no conversation behind.
      const found=await assistant.conversation(tenant,conversationId).catch((error:AssistantError)=>{
        if(error.reason!=='NOT_FOUND')throw error;
        // Deleted in another window.
        if(!check)atHand.deleted(conversationId);
        if(id&&!check)throw error;
        return null;
      });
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

  const idle=!pending&&overview.status==='ready'&&loaded&&!lost&&!link&&!running&&!deciding,ready=idle&&!full;
  const withPart=(words:string,at:number)=>{const {source}=material!.parts[at]!;return words.length+partNote({parts:material!.parts,at}).length+(source.kind==='text'?source.text.length+2:0);};
  const stuck=!!goes&&!!material!.go&&here&&withPart(material!.words,material!.at)>ASSISTANT_LIMITS.message;
  // An answer to a question, and a word in between while the next part waits, are not what the later parts go with.
  const aside=asks||!!material?.go&&here&&!stuck;
  const tooLong=(goes?Math.max(...material!.parts.map((_,at)=>at<material!.at||aside&&at>material!.at?0:withPart(text,at))):text.length)>ASSISTANT_LIMITS.message;
  // Files only go along where proposals are written. A question that only wants an explanation leaves them where they are.
  const canSend=ready&&!!text.trim()&&!tooLong&&!(mode==='act'&&reviewing)&&(!goes||catalogAllowed);
  // One part can need several cards, and only so many may wait.
  const tooMany=waiting>ASSISTANT_LIMITS.waitingProposals-10;
  const goesOn=!!goes&&!!material!.go&&!material!.held&&here&&ready&&catalogAllowed&&!tooMany&&!stuck;
  const writable=loaded&&!lost&&!running&&!link&&!full,field=useRef<HTMLTextAreaElement>(null);
  // What lets a part go, lets it go once. The page can be drawn again before it knows that the part has gone.
  const gone=useRef<Material>();
  useEffect(()=>{
    if(!goesOn||gone.current===material)return;
    // The fields go away while an answer is written. An owner who is writing in one of them keeps it.
    const at=document.activeElement;
    if(material!.held===undefined&&at?.matches('textarea,input:not([type=file])')&&(at as HTMLInputElement).form===field.current?.form&&(at as HTMLInputElement).value.trim())return setMaterial({...material!,held:true});
    gone.current=material;ask('next part');
  },[goesOn]);
  /** Behind what stands there already. A field that is new on the page would have the cursor in front of it. */
  const toField=(options?:FocusOptions)=>{const at=field.current;at?.focus(options);at?.setSelectionRange(at.value.length,at.value.length);};
  /** The keyboard is nowhere, or only at the panel itself. An owner who types somewhere else by now goes on there. */
  const free=(element=document.activeElement)=>!element||element===document.body||element.hasAttribute('data-assistant-panel');
  atHand.saved.current=name=>{
    if(!draft.current.trim())write('Use "'+name+'" as the cover of ');
    if(free()||document.activeElement!.closest('[data-picture]'))toField();
  };
  // Just opened beside a page, or asked something: go on to the question once it can be written.
  useEffect(()=>{
    if(!writable||!free())return;
    if(document.activeElement?.hasAttribute('data-assistant-panel'))toField({preventScroll:true});
    else if(last?.question||atHand.toField.current)toField();
    atHand.toField.current=false;
  },[writable]);
  const show=(card:AssistantProposal)=><ProposalCard key={card.id} card={card} busy={deciding||reading} onPanel={onPanel} timezone={overview.business.timezone} now={overview.now} decide={decision=>decide(card,decision)}
    again={ready&&['stale','failed'].includes(card.status)&&card.decidedAt!>(last?.startedAt??'')&&assistant.mayContinue(turns,[card])?()=>ask({kind:'continue'}):undefined}/>;
  return <>
    {earlier&&<button disabled={reading||deciding||!!link} onClick={previous}>{reading?'Loading…':'Earlier turns'}</button>}
    {loaded&&!lost&&!turns.length&&<p>Ask about your business or prepare a change. You review proposals before anything changes.</p>}
    {/* Cards that still wait although their question is further back. */}
    {cards.filter(card=>!turns.some(turn=>turn.id===card.turnId)).map(show)}
    {loaded&&turns.map(turn=><Fragment key={turn.id}><article>
      {turn.request===null?<hr/>:<p dir="auto" className="assistant-request"><span className="visually-hidden">You: </span>{turn.request}</p>}
      <Reply text={turn.reply}/>
      <Steps of={turn}/>
      {turn.problem?<p>{turn.problem.message}</p>:turn.status==='stopped'&&<p>Stopped</p>}
    </article>{cards.filter(card=>card.turnId===turn.id).map(show)}</Fragment>)}
    {waiting>0&&<p>Waiting for your decision: {waiting} {assistant.approvable(cards).length>1&&<button disabled={deciding||reading} onClick={approveAll}>Approve all</button>}</p>}
    {said&&<p role="status">{said}</p>}
    <Announced turn={last} waiting={waiting}/>
    {error&&<p role="alert">{error.message}</p>}
    {link==='sending'?<p role="status">Sending …</p>:link==='reconnecting'&&<p role="status">Connecting …</p>}
    {material?.turnId&&here&&!lost&&(running||link)&&<ReadingProgress material={material}/>}
    {running&&link&&<button data-answering="" disabled={stopping||last.stopRequested} onClick={()=>{setStopping(true);void assistant.stop(tenant,last.id).catch(setError).finally(()=>setStopping(false));}}>{stopping||last.stopRequested?'Stopping …':'Stop'}</button>}
    {!link&&loaded&&lost&&<>
      <p role="status">{lost.requiresFile?'Delivery is uncertain. The file was not saved. Check the conversation before dismissing this request and attaching the file again.':'Delivery is uncertain. Check the conversation or retry the same request.'}</p>
      {lost.input.kind==='message'&&last?.id!==lost.turnId&&<blockquote dir="auto">{lost.input.text}</blockquote>}
      {lost.catalogSource&&catalogAllowed&&<ReferencePreview source={lost.catalogSource}/>}
      {!lost.requiresFile&&<button disabled={reading||deciding||overview.status!=='ready'||(lost.catalogSource&&!catalogAllowed)||(running&&last?.id!==lost.turnId)} onClick={()=>send(lost)}>Send again</button>}
      <button disabled={reading} onClick={()=>{resolve(lost.turnId);setLost(null);setMaterial(old=>old&&afterDismissal(old,lost.turnId));setTurns(old=>old.filter(turn=>turn.id!==lost.turnId));setError(null);}}>Dismiss retry</button>
    </>}
    {pending&&!lost&&!link&&loaded&&pending.conversationId!==conversationId&&<p role="status">Check the pending question before sending another one.</p>}
    {!link&&conversationId&&(error||running)&&<button onClick={load}>Load again</button>}
    {ready&&!(part&&here&&material!.words&&last?.mode==='act')&&assistant.mayContinue(turns,cards)&&<button onClick={()=>ask({kind:'continue'})}>{last!.status==='failed'?'Try again':'Continue'}</button>}
    {full&&<p>This conversation is full. Start a new one to carry on.</p>}
    {idle&&material?.finished&&<ReadFiles material={material} turns={turns} cards={cards} full={full} ask={words=>{
      atHand.remove();setMode('act');write([text.trim(),words].filter(Boolean).join('\n\n'));
      if(full){atHand.toField.current=true;openOther();}else toField();
    }} close={atHand.remove}/>}
    {writable&&about}
    {ready&&!text&&!part&&!reviewing&&!!hints?.length&&<div className="assistant-hints" role="group" aria-label="Questions to begin with">{hints.map(hint=>
      <button type="button" key={hint} onClick={()=>{setMode(hint.endsWith('?')?'explain':'act');write(hint);toField();}}>{hint}</button>)}</div>}
    {writable&&<form onSubmit={event=>{event.preventDefault();if(canSend)ask({kind:'message',text});}}>
      <label>Mode<select value={mode} onChange={event=>setMode(event.target.value==='act'?'act':'explain')}>
        <option value="explain">{ASSISTANT_CONTROLS.explain}</option><option value="act">{ASSISTANT_CONTROLS.act}</option>
      </select></label>
      {goes?<AttachedFiles material={here?material!:{...material!,go:false,why:material!.why&&'stopped'}} waiting={tooMany?waiting:0} stuck={stuck} change={next=>next?setMaterial({...next,conversationId}):atHand.remove()}/>
        :away?<div className="assistant-files" role="group" aria-label="Reviewed files"><p>Part {material!.at+1} of {material!.parts.length} of your files was asked in another conversation. Its answer is there.</p>
          <button type="button" onClick={()=>openOther(material!.conversationId!)}>Open it to go on</button> <button type="button" onClick={atHand.remove}>Remove files</button></div>
        :mode==='act'?null:part||reviewing?<p role="status">Your {part?'reviewed ':''}files are still here. This question goes without them. Choose {ASSISTANT_CONTROLS.act} to go on with them.</p>
        :catalogAllowed&&<small>Choose {ASSISTANT_CONTROLS.act} to propose services or packages from your description, text file or image.</small>}
      {goes&&!catalogAllowed&&overview.status==='ready'&&<p role="alert">Files cannot be read at the moment. Remove them to send your question without them.</p>}
      {mode==='act'&&catalogAllowed&&!part&&<CatalogFile question={text} opened={opened} resume={left} forget={()=>settle(undefined)} attach={(files:Material)=>setMaterial(files)} openOther={openOther}/>}
      {mode==='act'&&overview.status==='ready'&&picture&&<LibraryPicture picture={picture}/>}
      <label>Question<textarea ref={field} dir="auto" value={text} onChange={event=>write(event.target.value)}/></label>
      {tooLong&&<p role="alert">Use up to {ASSISTANT_LIMITS.message} characters{!goes?'':aside||material!.parts.length-material!.at<2?' including the file':' including the longest part of your files, because your words go with each of them'}.</p>}
      <button disabled={!canSend}>Send</button>
    </form>}
  </>;
}

const stepState={running:'now',done:'done',failed:'not possible'} as const;
/** What the assistant looks up and prepares: the newest steps while it answers, folded up below the finished answer. */
function Steps({of:{activities,status}}:{of:AssistantTurn}){
  if(!activities.length)return null;
  const running=status==='running',list=<ul className="assistant-steps">{(running?activities.slice(-3):activities).map(({id,label,state})=>
    <li key={id} data-state={state}><span>{label}<span className="visually-hidden"> ({stepState[state]})</span></span></li>)}</ul>;
  return running?list:<details className="assistant-work"><summary>{activities.length===1?'1 step':activities.length+' steps'}</summary>{list}</details>;
}
/** For an owner who cannot see the answer grow: what happens now, and that it is there. A conversation that was only opened says nothing. */
function Announced({turn,waiting}:{turn?:AssistantTurn;waiting:number}){
  const heard=useRef<string>(),running=turn?.status==='running';
  if(running)heard.current=turn.id;
  const step=turn?.activities.filter(({state})=>state==='running').at(-1);
  return <p aria-live="polite" className="visually-hidden">{running?(step?.label??'The assistant answers')+' …':!turn||heard.current!==turn.id?'':
    turn.status!=='completed'?'The answer has ended.':'The answer is there.'+(waiting?' '+waiting+(waiting===1?' proposal waits':' proposals wait')+' for your decision.':'')}</p>;
}

const words=(spans:AssistantReplySpan[])=>spans.map(({text,style},n)=>style==='bold'?<strong key={n}>{text}</strong>:style==='code'?<code key={n}>{text}</code>:text);
export const Reply=({text}:{text:string})=><div dir="auto" style={{whiteSpace:'pre-line'}}>{assistantReplyBlocks(text).map((block,n)=>{
  if(block.type!=='list')return block.type==='heading'?<h4 key={n}>{words(block.spans)}</h4>:<p key={n}>{words(block.spans)}</p>;
  const items=block.items.map((spans,m)=><li key={m}>{words(spans)}</li>);
  return block.ordered?<ol key={n} start={block.start}>{items}</ol>:<ul key={n}>{items}</ul>;
})}</div>;
