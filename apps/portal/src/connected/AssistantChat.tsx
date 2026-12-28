import {Fragment,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {AssistantPictures} from './AssistantDestinations';
import {ProposalCard} from './AssistantProposalCard';
import {ASSISTANT_CONTROLS,ASSISTANT_LIMITS,AssistantCatalogSource,type AssistantPlace,type StartAssistantTurn,type AssistantOverview,assistantReplyBlocks,type AssistantDecision,type AssistantProposal,type AssistantReplySpan,type AssistantTurn,AssistantTurnInput} from '@lumin/contracts';
import {mergeById,type AssistantClient,type AssistantError,type FollowOptions,type LiveTurn} from '@lumin/runtime-client';

export type PendingQuestion=StartAssistantTurn&{requiresFile?:true};
type Props={
  assistant:AssistantClient;tenant:string;id?:string;changed:()=>void;overview:AssistantOverview;
  refresh:number;pending?:PendingQuestion;remember:(question:StartAssistantTurn)=>void;resolve:(turnId:string)=>void;
  draft:{current:string};onPanel:(name:'notes'|'messages')=>void;
  /** The page and record that go with the next question, what is said about them above the field, and questions to begin with. */
  place?:AssistantPlace;about?:ReactNode;hints?:string[];
  applied?:()=>void;
};
export function Chat({assistant,tenant,id,changed,overview,draft,onPanel,refresh,pending,remember,resolve,place,about,hints,applied}:Props){
  const [mode,setMode]=useState<'act'|'explain'>('explain');
  const [earlier,setEarlier]=useState(false),[reading,setReading]=useState(false);
  const [loaded,setLoaded]=useState(!id),[stopping,setStopping]=useState(false);
  const [turns,setTurns]=useState<AssistantTurn[]>([]),[cards,setCards]=useState<AssistantProposal[]>([]),[link,setLink]=useState<LiveTurn['link']|null>(null);
  const [text,setText]=useState(()=>draft.current),[said,setSaid]=useState<string>(),[error,setError]=useState<AssistantError|null>(null);
  const [lost,setLost]=useState<PendingQuestion|null>(null),[deciding,setDeciding]=useState(false),[full,setFull]=useState(false),page=useRef(new AbortController());
  const [source,setSource]=useState<AssistantCatalogSource>(),[reviewing,setReviewing]=useState(false);
  const catalogAllowed=overview.status==='ready'&&overview.connections.model==='connected'&&overview.capabilities.some(c=>c.area==='catalog'&&c.change);
  useEffect(()=>{if(!catalogAllowed||mode!=='act')setSource(undefined);},[catalogAllowed,mode]);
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
    if(question.catalogSource)setSource(undefined);
    if(question.input.kind==='message'&&!lost)write('');
    setLost(null);
    void follow(options=>assistant.send(tenant,question,options));
  };
  const ask=(input:AssistantTurnInput)=>{
    if(!pending)send({mode,input,conversationId:conversationId??crypto.randomUUID(),turnId:crypto.randomUUID(),
      ...(place&&input.kind==='message'?{place}:{}),
      ...(source&&catalogAllowed&&mode==='act'&&input.kind==='message'?{catalogSource:source}:{})});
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
  const tooLong=text.length+(source?.kind==='text'?source.text.length+2:0)>ASSISTANT_LIMITS.message;
  const canSend=ready&&!!text.trim()&&!tooLong&&!reviewing&&(!source||catalogAllowed&&mode==='act');
  const canPrepareCatalog=ready&&catalogAllowed;
  const writable=loaded&&!lost&&!running&&!link&&!full,field=useRef<HTMLTextAreaElement>(null);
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
      {turn.activities.map(({id,label,state})=><small key={id}>{label} ({state}) </small>)}
      {turn.problem?<p>{turn.problem.message}</p>:turn.status==='stopped'&&<p>Stopped</p>}
    </article>{cards.filter(card=>card.turnId===turn.id).map(show)}</Fragment>)}
    {waiting>0&&<p>Waiting for your decision: {waiting} {assistant.approvable(cards).length>1&&<button disabled={deciding||reading} onClick={approveAll}>Approve all</button>}</p>}
    {said&&<p role="status">{said}</p>}
    {error&&<p role="alert">{error.message}</p>}
    {link==='sending'?<p role="status">Sending …</p>:link==='reconnecting'&&<p role="status">Connecting …</p>}
    {running&&link&&<button data-answering="" disabled={stopping||last.stopRequested} onClick={()=>{setStopping(true);void assistant.stop(tenant,last.id).catch(setError).finally(()=>setStopping(false));}}>{stopping||last.stopRequested?'Stopping …':'Stop'}</button>}
    {!link&&loaded&&lost&&<>
      <p role="status">{lost.requiresFile?'Delivery is uncertain. The file was not saved. Check the conversation before dismissing this request and attaching the file again.':'Delivery is uncertain. Check the conversation or retry the same request.'}</p>
      {lost.input.kind==='message'&&last?.id!==lost.turnId&&<blockquote dir="auto">{lost.input.text}</blockquote>}
      {lost.catalogSource&&catalogAllowed&&<ReferencePreview source={lost.catalogSource}/>}
      {!lost.requiresFile&&<button disabled={reading||deciding||overview.status!=='ready'||(lost.catalogSource&&!catalogAllowed)||(running&&last?.id!==lost.turnId)} onClick={()=>send(lost)}>Send again</button>}
      <button disabled={reading} onClick={()=>{resolve(lost.turnId);setLost(null);setTurns(old=>old.filter(turn=>turn.id!==lost.turnId));setError(null);}}>Dismiss retry</button>
    </>}
    {pending&&!lost&&!link&&loaded&&pending.conversationId!==conversationId&&<p role="status">Check the pending question before sending another one.</p>}
    {!link&&conversationId&&(error||running)&&<button onClick={load}>Load again</button>}
    {ready&&assistant.mayContinue(turns,cards)&&<button onClick={()=>ask({kind:'continue'})}>{last!.status==='failed'?'Try again':'Continue'}</button>}
    {full&&<p>This conversation is full. Start a new one to carry on.</p>}
    {writable&&about}
    {ready&&!text&&!!hints?.length&&<div className="assistant-hints" role="group" aria-label="Questions to begin with">{hints.map(hint=>
      <button type="button" key={hint} onClick={()=>{setMode(hint.endsWith('?')?'explain':'act');write(hint);field.current?.focus();}}>{hint}</button>)}</div>}
    {writable&&<form onSubmit={event=>{event.preventDefault();if(canSend)ask({kind:'message',text});}}>
      <label>Mode<select value={mode} onChange={event=>setMode(event.target.value==='act'?'act':'explain')}>
        <option value="explain">{ASSISTANT_CONTROLS.explain}</option><option value="act">{ASSISTANT_CONTROLS.act}</option>
      </select></label>
      {canPrepareCatalog&&(mode==='act'?source?<><ReferencePreview source={source}/><button type="button" onClick={()=>setSource(undefined)}>Remove file</button></>:
        <CatalogFile question={text} attach={setSource} reviewPending={setReviewing}/>:
        <small>Choose {ASSISTANT_CONTROLS.act} to propose services or packages from your description, text file or image.</small>)}
      {ready&&mode==='act'&&<LibraryPicture saved={name=>{if(!text.trim())write('Use "'+name+'" as the cover of ');field.current?.focus();}}/>}
      <label>Question<textarea ref={field} dir="auto" autoFocus={last?.question} value={text} onChange={event=>write(event.target.value)}/></label>
      {tooLong&&<p role="alert">Use up to {ASSISTANT_LIMITS.message} characters{source?' including the file':''}.</p>}
      <button disabled={!canSend}>Send</button>
    </form>}
  </>;
}

function ReferencePreview({source}:{source:AssistantCatalogSource}){
  return <div>
    <small>Reference for this question only</small>
    {source.kind==='text'?<p dir="auto" style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{source.text}</p>:
      <img alt="Service list preview" style={{display:'block',maxWidth:'100%',maxHeight:300}} src={source.src}/>}
  </div>;
}

function CatalogFile({question,attach,reviewPending}:{question:string;attach:(source:AssistantCatalogSource)=>void;reviewPending:(pending:boolean)=>void}){
  const reader=useRef<FileReader>(),version=useRef(0);
  const [preview,setPreview]=useState<AssistantCatalogSource>(),[problem,setProblem]=useState('');
  useEffect(()=>()=>{version.current++;reader.current?.abort();reviewPending(false);},[reviewPending]);
  function reset(){
    version.current++;reader.current?.abort();setPreview(undefined);setProblem('');reviewPending(false);
  }
  async function review(file:File,image:boolean){
    reset();reviewPending(true);
    const serial=version.current;
    const fail=(message:string)=>{if(serial===version.current){setProblem(message);reviewPending(false);}};
    if(image){
      try{
        const {preparePhoto}=await import('./JourneyAppearanceEditor');
        const photo=await preparePhoto(file);
        if(serial===version.current)setPreview({kind:'image',src:photo.src});
      }catch{fail('Choose a readable JPG, PNG or WebP image up to 8 MB. Try a smaller image if needed.');}
      return;
    }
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
        if(serial===version.current)setPreview({kind:'text',text:parsed.data.text});
      }catch{fail(invalid);}
    };
    task.readAsArrayBuffer(file);
  }
  const tooLong=preview?.kind==='text'&&question.length+preview.text.length+2>ASSISTANT_LIMITS.message;
  return <details>
    <summary>Add service or package details from a file</summary>
    <p>Remove private details first. Send shares the reviewed file with the AI provider for this question. Your conversation and proposals can include details from it. You approve changes separately.</p>
    <label>Service list (.txt, .md or .csv)<input type="file" accept=".txt,.md,.csv" onChange={e=>{
      const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void review(file,false);
    }}/></label>
    <label>Service image (JPG, PNG or WebP)<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{
      const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void review(file,true);
    }}/></label>
    {problem&&<p role="alert">{problem}</p>}
    {preview&&<>
      {preview.kind==='text'?<label>Text to add<textarea dir="auto" value={preview.text} onChange={e=>setPreview({kind:'text',text:e.target.value})}/></label>:<ReferencePreview source={preview}/>}
      {tooLong&&<p role="alert">Shorten your question or file to fit {ASSISTANT_LIMITS.message} characters in total.</p>}
      <button type="button" disabled={tooLong||!AssistantCatalogSource.safeParse(preview).success} onClick={()=>attach(preview)}>Add reviewed {preview.kind} to question</button>
      <button type="button" onClick={reset}>Discard file</button>
    </>}
  </details>;
}
/** A new picture for the media library. It goes to the business's own storage and never to the AI provider, which only reads the description. */
function LibraryPicture({saved}:{saved:(name:string)=>void}){
  const library=useContext(AssistantPictures),serial=useRef(0);
  const [src,setSrc]=useState<string>(),[name,setName]=useState(''),[state,setState]=useState<'saving'|'saved'>(),[problem,setProblem]=useState('');
  useEffect(()=>()=>{serial.current++;},[]);
  if(!library)return null;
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
  return <details>
    <summary>Add a picture for a service</summary>
    <p>It is saved in your Media library and not sent to the AI provider. The assistant only reads your description.</p>
    <label>Picture for the Media library (JPG, PNG or WebP)<input type="file" accept="image/jpeg,image/png,image/webp" disabled={state==='saving'} onChange={e=>{
      const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void choose(file);
    }}/></label>
    {src&&<>
      <img alt="Picture to save" style={{display:'block',maxWidth:'100%',maxHeight:300}} src={src}/>
      <label>What it shows<input dir="auto" maxLength={200} value={name} disabled={state==='saving'} onChange={e=>setName(e.target.value)}/></label>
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
