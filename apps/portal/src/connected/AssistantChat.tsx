import {Fragment,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {AssistantPictures} from './AssistantDestinations';
import {ProposalCard} from './AssistantProposalCard';
import {AttachedFiles,CatalogFile,ReadFiles,ReadingProgress,ReferencePreview,afterTurn,partNote,placeAfterReload,placeOf,useOpenedFiles,type Material,type MaterialPlace} from './AssistantFiles';
import {ASSISTANT_CONTROLS,ASSISTANT_LIMITS,type AssistantPlace,type StartAssistantTurn,type AssistantOverview,assistantReplyBlocks,type AssistantDecision,type AssistantProposal,type AssistantReplySpan,type AssistantTurn,type AssistantTurnInput} from '@lumin/contracts';
import {mergeById,type AssistantClient,type AssistantError,type FollowOptions,type LiveTurn} from '@lumin/runtime-client';

export type PendingQuestion=StartAssistantTurn&{requiresFile?:true};
type Props={
  assistant:AssistantClient;tenant:string;id?:string;changed:()=>void;overview:AssistantOverview;
  refresh:number;pending?:PendingQuestion;remember:(question:StartAssistantTurn)=>void;resolve:(turnId:string)=>void;
  draft:{current:string;files?:MaterialPlace};onPanel:(name:'notes'|'messages')=>void;
  /** The page and record that go with the next question, what is said about them above the field, and questions to begin with. */
  place?:AssistantPlace;about?:ReactNode;hints?:string[];
  applied?:()=>void;
};
export function Chat({assistant,tenant,id,changed,overview,draft,onPanel,refresh,pending,remember,resolve,place,about,hints,applied}:Props){
  // Files that were being read before a reload go on where proposals are written.
  const [mode,setMode]=useState<'act'|'explain'>(()=>draft.files?'act':'explain');
  const [earlier,setEarlier]=useState(false),[reading,setReading]=useState(false);
  const [loaded,setLoaded]=useState(!id),[stopping,setStopping]=useState(false);
  const [turns,setTurns]=useState<AssistantTurn[]>([]),[cards,setCards]=useState<AssistantProposal[]>([]),[link,setLink]=useState<LiveTurn['link']|null>(null);
  const [text,setText]=useState(()=>draft.current),[said,setSaid]=useState<string>(),[error,setError]=useState<AssistantError|null>(null);
  const [lost,setLost]=useState<PendingQuestion|null>(null),[deciding,setDeciding]=useState(false),[full,setFull]=useState(false),page=useRef(new AbortController());
  const [material,setMaterial]=useState<Material>(),[left,setLeft]=useState(draft.files),opened=useOpenedFiles(),reviewing=opened.opening||opened.parts.length>0;
  const catalogAllowed=overview.status==='ready'&&overview.connections.model==='connected'&&overview.capabilities.some(c=>c.area==='catalog'&&c.change);
  // Which files these are and how far they are read outlives a reload. What is in them does not.
  useEffect(()=>{
    if(!material)return;
    draft.files=material.finished||!material.words?undefined:placeOf(material);
    setLeft(undefined);
  },[material]);
  const part=material&&!material.finished?material.parts[material.at]:undefined,goes=mode==='act'?part:undefined,sent=material?.turnId&&turns.find(({id})=>id===material.turnId);
  useEffect(()=>{if(sent&&sent.status!=='running'&&!link)setMaterial(old=>old&&afterTurn(old,sent));},[sent,link]);
  const last=turns.at(-1),running=last?.status==='running',conversationId=last?.conversationId??id??lost?.conversationId,waiting=cards.filter(({status})=>status==='waiting').length;
  const onChange=(live:LiveTurn)=>{
    if(live.link==='live')resolve(live.turn.id);
    setTurns(old=>mergeById(old,[live.turn]));setCards(old=>mergeById(old,live.proposals));setLoaded(true);setLink(live.link);setFull(live.conversation.state==='full');};
  const write=(words:string)=>{setText(words);draft.current=words;};
  const onDecision=({proposal,others,outcome}:AssistantDecision)=>{
    setCards(old=>mergeById(old,[proposal,...others]));
    if(outcome==='applied')applied?.();
  };

  /** Shows an answer until it ends, one way or the other. */
  const watched=useRef(false),typed=useRef<{turnId:string;text:string|null}>();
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
    const words=typed.current?.turnId===question.turnId?typed.current.text:asked;
    if(words)write(words);
    setMaterial(old=>old?.turnId===question.turnId?{...old,turnId:undefined}:old);
  }
  /** Continue sends no text, so what is in the field stays there. */
  const send=(question:StartAssistantTurn)=>{
    // Record the exact request before dispatch. A remount must never turn an
    // uncertain question into an editable draft with a different identity.
    remember(question);
    if(question.input.kind==='message'&&!lost&&!(typed.current?.turnId===question.turnId&&typed.current.text===null))write('');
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
    const turnId=crypto.randomUUID(),files=goes&&catalogAllowed&&input.kind==='message'?material:undefined;
    typed.current={turnId,text:own};
    if(files&&input.kind==='message')setMaterial({...files,turnId,go:false,why:undefined,words:files.words||input.text});
    send({mode,input:files&&input.kind==='message'?{...input,text:input.text+partNote(files)}:input,conversationId:conversationId??crypto.randomUUID(),turnId,
      ...(place&&input.kind==='message'?{place}:{}),
      ...(files?{catalogSource:goes!.source}:{})});
  }
  function load(){
    page.current.abort();page.current=new AbortController();
    if(conversationId)void follow(async options=>{
      const check=pending?.conversationId===conversationId?pending:undefined;
      setLink('reconnecting');setLoaded(false);setCards([]);setEarlier(false);
      // A first question that has not arrived leaves no conversation behind.
      const found=await assistant.conversation(tenant,conversationId).catch((error:AssistantError)=>{if((id&&!check)||error.reason!=='NOT_FOUND')throw error;return null;});
      if(options.signal.aborted)return;
      const turns=found?.turns??[],open=turns.find(turn=>turn.status==='running');
      setLeft(old=>old&&placeAfterReload(old,turns));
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
  const withFile=(words:string)=>words.length+(goes?partNote(material!).length+(goes.source.kind==='text'?goes.source.text.length+2:0):0);
  const tooLong=withFile(text)>ASSISTANT_LIMITS.message;
  // Files only go along where proposals are written. A question that only wants an explanation leaves them where they are.
  const canSend=ready&&!!text.trim()&&!tooLong&&!(mode==='act'&&reviewing)&&(!goes||catalogAllowed);
  // One part can need several cards, and only so many may wait.
  const tooMany=waiting>ASSISTANT_LIMITS.waitingProposals-10;
  const goesOn=!!goes&&!!material!.go&&ready&&catalogAllowed&&!tooMany&&withFile(material!.words)<=ASSISTANT_LIMITS.message;
  // What lets a part go, lets it go once. The page can be drawn again before it knows that the part has gone.
  const gone=useRef<Material>();
  useEffect(()=>{if(goesOn&&gone.current!==material){gone.current=material;ask('next part');}},[goesOn]);
  const writable=loaded&&!lost&&!running&&!link&&!full,field=useRef<HTMLTextAreaElement>(null);
  const picture=usePicture(name=>{if(!draft.current.trim())write('Use "'+name+'" as the cover of ');field.current?.focus();});
  // Just opened beside a page: go on to the question once it can be written, unless the owner is somewhere else by then.
  useEffect(()=>{if(writable&&document.activeElement?.hasAttribute('data-assistant-panel'))field.current?.focus({preventScroll:true});},[writable]);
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
    {material?.turnId&&!lost&&(running||link)&&<ReadingProgress material={material}/>}
    {running&&link&&<button data-answering="" disabled={stopping||last.stopRequested} onClick={()=>{setStopping(true);void assistant.stop(tenant,last.id).catch(setError).finally(()=>setStopping(false));}}>{stopping||last.stopRequested?'Stopping …':'Stop'}</button>}
    {!link&&loaded&&lost&&<>
      <p role="status">{lost.requiresFile?'Delivery is uncertain. The file was not saved. Check the conversation before dismissing this request and attaching the file again.':'Delivery is uncertain. Check the conversation or retry the same request.'}</p>
      {lost.input.kind==='message'&&last?.id!==lost.turnId&&<blockquote dir="auto">{lost.input.text}</blockquote>}
      {lost.catalogSource&&catalogAllowed&&<ReferencePreview source={lost.catalogSource}/>}
      {!lost.requiresFile&&<button disabled={reading||deciding||overview.status!=='ready'||(lost.catalogSource&&!catalogAllowed)||(running&&last?.id!==lost.turnId)} onClick={()=>send(lost)}>Send again</button>}
      <button disabled={reading} onClick={()=>{resolve(lost.turnId);setLost(null);setMaterial(old=>old?.turnId===lost.turnId?{...old,turnId:undefined,why:'stopped'}:old);setTurns(old=>old.filter(turn=>turn.id!==lost.turnId));setError(null);}}>Dismiss retry</button>
    </>}
    {pending&&!lost&&!link&&loaded&&pending.conversationId!==conversationId&&<p role="status">Check the pending question before sending another one.</p>}
    {!link&&conversationId&&(error||running)&&<button onClick={load}>Load again</button>}
    {ready&&!(part&&material!.words&&last?.mode==='act')&&assistant.mayContinue(turns,cards)&&<button onClick={()=>ask({kind:'continue'})}>{last!.status==='failed'?'Try again':'Continue'}</button>}
    {full&&<p>This conversation is full. Start a new one to carry on.</p>}
    {ready&&material?.finished&&<ReadFiles material={material} cards={cards} ask={words=>{setMaterial(undefined);write(words);field.current?.focus();}} close={()=>setMaterial(undefined)}/>}
    {writable&&about}
    {ready&&!text&&!part&&!reviewing&&!!hints?.length&&<div className="assistant-hints" role="group" aria-label="Questions to begin with">{hints.map(hint=>
      <button type="button" key={hint} onClick={()=>{setMode(hint.endsWith('?')?'explain':'act');write(hint);field.current?.focus();}}>{hint}</button>)}</div>}
    {writable&&<form onSubmit={event=>{event.preventDefault();if(canSend)ask({kind:'message',text});}}>
      <label>Mode<select value={mode} onChange={event=>setMode(event.target.value==='act'?'act':'explain')}>
        <option value="explain">{ASSISTANT_CONTROLS.explain}</option><option value="act">{ASSISTANT_CONTROLS.act}</option>
      </select></label>
      {goes?<AttachedFiles material={material!} waiting={tooMany?waiting:0} change={next=>{if(!next)draft.files=undefined;setMaterial(next);}}/>
        :mode==='act'?null:part||reviewing?<p role="status">Your {part?'reviewed ':''}files are still here. This question goes without them. Choose {ASSISTANT_CONTROLS.act} to go on with them.</p>
        :catalogAllowed&&<small>Choose {ASSISTANT_CONTROLS.act} to propose services or packages from your description, text file or image.</small>}
      {goes&&!catalogAllowed&&overview.status==='ready'&&<p role="alert">Files cannot be read at the moment. Remove them to send your question without them.</p>}
      {mode==='act'&&catalogAllowed&&!part&&<CatalogFile question={text} opened={opened} resume={left} forget={()=>{draft.files=undefined;setLeft(undefined);}} attach={setMaterial}/>}
      {mode==='act'&&overview.status==='ready'&&picture&&<LibraryPicture picture={picture}/>}
      <label>Question<textarea ref={field} dir="auto" autoFocus={last?.question} value={text} onChange={event=>write(event.target.value)}/></label>
      {tooLong&&<p role="alert">Use up to {ASSISTANT_LIMITS.message} characters{goes?' including the file':''}.</p>}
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

/** A new picture for the media library, until it is saved there. Its place on the page comes and goes with the question field, it stays. */
function usePicture(saved:(name:string)=>void){
  const library=useContext(AssistantPictures),serial=useRef(0);
  const [src,setSrc]=useState<string>(),[name,setName]=useState(''),[state,setState]=useState<'saving'|'saved'>(),[problem,setProblem]=useState(''),[unfolded,unfold]=useState(false);
  useEffect(()=>()=>{serial.current++;},[]);
  function clear(){serial.current++;setSrc(undefined);setState(undefined);setProblem('');}
  async function choose(file:File){
    clear();
    const run=serial.current;
    try{
      const {preparePhoto}=await import('./JourneyAppearanceEditor'),photo=await preparePhoto(file);
      if(run===serial.current)setSrc(photo.src);
    }catch{if(run===serial.current)setProblem('Choose a readable JPG, PNG or WebP image up to 8 MB. Try a smaller image if needed.');}
  }
  async function save(){
    const run=serial.current,description=name.trim();
    if(!src||!description||state==='saving')return;
    setState('saving');setProblem('');
    try{
      await library!.add(src,description);
      if(run!==serial.current)return;
      setSrc(undefined);setState('saved');saved(description);
    }catch(error){if(run===serial.current){setState(undefined);setProblem((error as Error).message);}}
  }
  return library&&{src,name,state,problem,unfolded,unfold,setName,choose,save,clear};
}
/** It goes to the business's own storage and never to the AI provider, which only reads the description. */
function LibraryPicture({picture:{src,name,state,problem,unfolded,unfold,setName,choose,save,clear}}:{picture:NonNullable<ReturnType<typeof usePicture>>}){
  return <details open={unfolded} onToggle={event=>unfold(event.currentTarget.open)}>
    <summary>Add a picture for a service</summary>
    <p>It is saved in your Media library and not sent to the AI provider. The assistant only reads your description.</p>
    <label>Picture for the Media library (JPG, PNG or WebP)<input type="file" accept="image/jpeg,image/png,image/webp" disabled={state==='saving'} onChange={e=>{
      const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void choose(file);
    }}/></label>
    {src&&<>
      <img alt="Picture to save" style={{display:'block',maxWidth:'100%',maxHeight:300}} src={src}/>
      <label>What it shows<input dir="auto" maxLength={200} value={name} disabled={state==='saving'} onChange={e=>setName(e.target.value)} onKeyDown={e=>{
        // Here Enter belongs to the picture. The browser would send the question instead.
        if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();void save();}
      }}/></label>
      <button type="button" disabled={!name.trim()||state==='saving'} onClick={()=>void save()}>{state==='saving'?'Saving…':'Save to Media library'}</button>
      <button type="button" disabled={state==='saving'} onClick={clear}>Discard picture</button>
    </>}
    {state==='saved'&&<p role="status">Saved in your Media library. Now say which service it is for.</p>}
    {problem&&<p role="alert">{problem}</p>}
  </details>;
}
const words=(spans:AssistantReplySpan[])=>spans.map(({text,style},n)=>style==='bold'?<strong key={n}>{text}</strong>:style==='code'?<code key={n}>{text}</code>:text);
export const Reply=({text}:{text:string})=><div dir="auto" style={{whiteSpace:'pre-line'}}>{assistantReplyBlocks(text).map((block,n)=>{
  if(block.type!=='list')return block.type==='heading'?<h4 key={n}>{words(block.spans)}</h4>:<p key={n}>{words(block.spans)}</p>;
  const items=block.items.map((spans,m)=><li key={m}>{words(spans)}</li>);
  return block.ordered?<ol key={n} start={block.start}>{items}</ol>:<ul key={n}>{items}</ul>;
})}</div>;
