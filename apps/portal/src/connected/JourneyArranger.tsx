import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {AssistantError} from '@lumin/runtime-client';
import {arrangementNames,arrangementRequest,assistedArrangement,ArrangementAnswer,maxArrangementText,
  type ArrangementQuestion,type ArrangementScope,type JourneyArrangement,type JourneyStep} from '@lumin/workflow';
import {PortalIcon} from '../components/icons';
import {JourneyArrangementPreview,type JourneyArrangementPreviewProps} from './JourneyArrangementPreview';
import './journey-arranger.css';

type Request=Pick<ReturnType<typeof arrangementRequest>,'resolve'>;
type Result={request:Request;answer:unknown;choices:ReturnType<Request['resolve']>;
  /** What the assistant says to its choice, and what the service does not allow in the owner's words. */
  says?:string;rule?:string|null};
type Props=JourneyArrangementPreviewProps&{
  change:(document:ArrangementScope['document'])=>void;
  revision?:number;calendarRevision?:number;children:ReactNode;
  live:boolean;showLive:(open:boolean)=>void;
  startInComposer?:boolean; onCloseComposer?:()=>void;
  /** The assistant of the business reads the words. Missing: the fixed patterns of this page do. */
  rank?:(question:ArrangementQuestion,signal:AbortSignal)=>Promise<unknown>;
  simulated?:boolean;
};
const suggestions=[
  ['form','All in one card','Keep everything in one card.'],
  ['journey','Guided steps','Guide customers through the booking step by step.'],
  ['globe','Website preselected service',''],
] as const;
const tradeoffs={
  single:'Everything stays visible. Longer forms may need scrolling.',
  guided:'Separate the decisions so customers can focus on one group at a time.',
  compact:'Group selection and scheduling before customer details and review.',
};
const extraWords=(a:JourneyArrangement)=>[a.hideAddons&&'without add-ons',a.splitCheckout&&'payment on its own screen',
  a.separateQuestions&&'questions on their own screen'].filter(Boolean).join(', ')||'with all steps';
function ScreenList({groups}:{groups:JourneyStep[][]}){
  return <ol className="ja-screens">{groups.map((g,i)=><li key={i}>
    <span>{i+1}</span><div>{g.map(s=>s.label+(s.condition?' (conditional)':'')).join(' · ')}</div>
  </li>)}</ol>;
}
export function JourneyArranger(props:Props){
  const {document,service,inventory,demoService,change,rank,children,live,showLive}=props;
  const [open,toggle]=useState(!!props.startInComposer),[preview,show]=useState(false),[busy,wait]=useState(false);
  const [text,write]=useState(''),[prompt,remember]=useState(''),[message,announce]=useState(''),[unanswered,setUnanswered]=useState(false);
  const [results,setResults]=useState<Result>(),[index,choose]=useState(0);
  const [undo,setUndo]=useState<{before:typeof document;after:typeof document}>();
  const editor=useRef<HTMLTextAreaElement>(null),trigger=useRef<HTMLButtonElement>(null);
  const title=useRef<HTMLHeadingElement>(null),previewButton=useRef<HTMLButtonElement>(null);
  const pending=useRef<AbortController>();
  const scope:ArrangementScope={document,service,tenant:inventory?.tenantId??demoService?.tenantId??'demo',
    revision:props.revision??0,calendarRevision:props.calendarRevision??0,inventoryRevision:inventory?.revision??0};
  const current=useRef(scope);
  const chosen=results?.choices[index];
  const a=document.arrangement;
  const mode=!rank?'Local suggestions · AI is unavailable. No message leaves this page.'
    :(props.simulated?'Test mode · A script answers instead of the AI. ':'The AI reads your words, the service name and its add-ons. ')+'Only grouping suggestions are allowed.';
  const extras=document.steps.some(s=>s.kind==='addons'&&!s.required);
  const chips=[['services',service.name],...document.steps.filter(s=>['package','vehicle','addons','location','guests','resource'].includes(s.kind))
    .map(s=>['services',s.label]),['calendar','Availability'],['customers','Customer details'],['payments','Review & payment'],['check','Confirmation']];
  useLayoutEffect(()=>{current.current=scope;});
  useEffect(()=>()=>pending.current?.abort(),[]);
  useEffect(()=>{
    if(open)(preview||chosen?title.current:editor.current)?.focus();
  },[open,preview,results]);
  function cancel(){
    pending.current?.abort();pending.current=undefined;wait(false);
  }
  function close(){
    props.onCloseComposer?.();
    cancel();toggle(false);show(false);setResults(undefined);announce('');
    requestAnimationFrame(()=>trigger.current?.focus());
  }
  function apply(){
    if(!results||!chosen)return;
    try{
      const selected=results.request.resolve(results.answer,scope)[index];
      if(!selected||selected.unchanged)return;
      setUndo({before:document,after:selected.document});
      change(selected.document);write('');showLive(true);close();
    }catch{announce('This draft has changed. Ask again before applying.');setResults(undefined);}
  }
  async function submit(alone=!rank){
    if(!text.trim()||pending.current)return;
    const task=new AbortController();
    pending.current=task;wait(true);announce('');setUnanswered(false);
    try{
      const previous=chosen?.document.arrangement??a;
      if(alone||!rank){
        const request=arrangementRequest(scope,text,previous),choices=request.resolve(request.local,current.current);
        choose(0);setResults({request,answer:{...request.local,layouts:choices.map(c=>c.document.arrangement.layout)},choices});
      }else{
        const request=assistedArrangement(scope,text,previous);
        let answer:unknown;
        try{answer=await rank(request.question,task.signal);}
        catch(error){
          if(task.signal.aborted)return;
          setUnanswered(true);
          // Only its own sentences are meant for the owner.
          throw Error((error instanceof AssistantError&&error.reason?error.message:'The assistant could not rank these layouts.')+' Retry or edit the map manually.');
        }
        if(task.signal.aborted)return;
        let choices:Result['choices'];
        try{choices=request.resolve(answer,current.current);}
        catch(error){setUnanswered(true);throw error;}
        const says=ArrangementAnswer.safeParse(answer).data?.answer,{rule}=request;
        // Nothing fits. The words stay in the field, so that they can be changed.
        if(!choices.length)throw Error([rule,says].filter(Boolean).join(' ')||'No arrangement of the existing steps fits this. Describe it in another way.');
        choose(0);setResults({request,answer,choices,says,rule});
      }
      remember(text.trim());write('');
    }catch(error){
      if(!task.signal.aborted)announce(error instanceof Error?error.message:'Check the journey and try again.');
    }finally{if(!task.signal.aborted){pending.current=undefined;wait(false);}}
  }
  function manually(layout:JourneyArrangement['layout']|'legacy'){
    cancel();setUndo(undefined);
    const {arrangement,...rest}=document;
    if(layout==='legacy')change(rest);
    else change({...rest,arrangement:{...arrangement,layout,...(layout==='single'?{splitCheckout:false,separateQuestions:false}:{})}});
  }
  if(!open)return <>
    <div className="ja-bar jc-panel">
      <button ref={trigger} type="button" onClick={()=>{toggle(true);if(!text)write(prompt);}}>
        <PortalIcon name="sparkles"/>Arrange with AI</button>
      <small>{rank?'Compare layouts': 'Local suggestions · AI unavailable'}</small>
      {a&&<label>Layout<select value={a.layout} onChange={e=>manually(e.target.value as JourneyArrangement['layout']|'legacy')}>
        {Object.entries(arrangementNames).map(([key,name])=><option key={key} value={key}>{name}</option>)}
        <option value="legacy">Original layout</option>
      </select></label>}
      {a&&extras&&<label><input type="checkbox" checked={!a.hideAddons}
        onChange={e=>change({...document,arrangement:{...a,hideAddons:!e.target.checked}})}/> Show add-ons</label>}
      {undo&&(document===undo.after||(!inventory&&!!props.demoFields?.length&&
        JSON.stringify(document)===JSON.stringify(undo.after)))&&
        <button type="button" onClick={()=>{change(undo.before);setUndo(undefined);}}>Undo arrangement</button>}
      <button type="button" aria-pressed={live} onClick={()=>showLive(!live)}>{live?'Hide live preview':'Live preview'}</button>
    </div>
    {children}
  </>;
  const input=<div className="ja-box">
    <textarea ref={editor} rows={chosen?3:4} maxLength={maxArrangementText} value={text} readOnly={busy}
      aria-label={chosen?'Refine arrangement':'Describe your booking journey'}
      placeholder={chosen?'Ask a follow-up…':'For example, keep everything in one card. No add-ons.'}
      onKeyDown={e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();void submit();}}}
      onChange={e=>{write(e.target.value);announce('');setUnanswered(false);}}/>
    <div className="ja-row"><span className="ja-chip"><PortalIcon name="services"/>{service.name}</span>
      {busy?<button type="button" onClick={cancel}>Cancel</button>:<button type="button" className="journey-primary"
        disabled={!text.trim()} onClick={()=>void submit()} aria-label={chosen?'Update suggestions':'Suggest arrangements'}>→</button>}
    </div>
    {message&&<p role="alert">{message}</p>}
    {unanswered&&!busy&&<p><button type="button" onClick={()=>void submit(true)}>Suggest without the AI</button></p>}
    {busy&&<p role="status">Checking eligible arrangements…</p>}
  </div>;
  return <section className="ja" aria-label="Arrange journey">
    <div className="ja-row"><span><PortalIcon name="sparkles"/>{mode}</span>
      <button type="button" onClick={close}><PortalIcon name="journey"/>Open journey map</button>
    </div>
    {!chosen?<div className="ja-start">
      <h2>How should customers book?</h2>
      <p>Describe how you want your existing booking components arranged.</p>
      {input}
      <div className="ja-ideas">{suggestions.map(([icon,label,example])=>
        <button key={label} disabled={!example||busy} type="button"
          onClick={()=>{write(example);announce('');editor.current?.focus();}}>
          <PortalIcon name={icon} size={27}/><span>{label}{!example&&<small>Unavailable · No verified website selection</small>}</span>
        </button>)}</div>
      <button className="ja-manual" type="button" onClick={close}>Edit manually in journey map</button>
      <div className="ja-chips"><span>Available components</span>{chips.map(([icon,label],i)=>
        <span key={i}><PortalIcon name={icon!} size={16}/>{label}</span>)}</div>
    </div>:preview?<div className="ja-focus jc-panel">
      <div className="ja-row"><h2 ref={title} tabIndex={-1}>{arrangementNames[chosen.document.arrangement.layout]}</h2>
        <button type="button" onClick={()=>{show(false);requestAnimationFrame(()=>previewButton.current?.focus());}}>Close preview</button></div>
      <JourneyArrangementPreview {...props} document={chosen.document}/>
    </div>:<div className="ja-compare">
      <aside className="jc-panel"><p>{prompt}</p>
        {(results!.says||results!.rule)&&<p role="note">{results!.says&&<><strong>{props.simulated?'Test script':'Assistant'}</strong> {results!.says}</>}
          {results!.rule&&<small>{results!.says?' ':''}{results!.rule}</small>}</p>}
        <p>{results!.choices.length===1?'One layout matches this request.':'Compare these layouts using the same service and booking rules.'} {chosen.document.arrangement.hideAddons?'Optional add-ons will be hidden.':''}</p>
        <small>Availability, quotes and payment keep their existing checks. Confirmation requires a verified booking.</small>
        {input}</aside>
      <section className="jc-panel">
        <h2 ref={title} tabIndex={-1}>Journey arrangements</h2>
        <div className="ja-options" role="radiogroup" aria-label="Journey arrangements">
          {results!.choices.map(({document:candidate,groups,unchanged},i)=>
            <article key={JSON.stringify(candidate.arrangement)} data-chosen={i===index}>
              <label><input type="radio" name="journey-layout" checked={index===i} disabled={busy}
                onChange={()=>choose(i)}/>{arrangementNames[candidate.arrangement.layout]}
                {/* The assistant may offer one layout twice, for example with and without add-ons. */}
                {results!.choices.filter(c=>c.document.arrangement.layout===candidate.arrangement.layout).length>1&&' · '+extraWords(candidate.arrangement)}</label>
              <p>{tradeoffs[candidate.arrangement.layout]}</p>
              <JourneyArrangementPreview {...props} compact document={candidate}/>
              <strong>{groups.some(g=>g.every(s=>s.condition))?'Up to ':''}{groups.length} {groups.length===1?'screen':'screens'}{unchanged?' · Current layout':''}</strong>
              <ScreenList groups={groups}/>
            </article>)}
        </div>
        <footer className="ja-row">
          <small>Only the draft layout changes. Save separately in the map.</small>
          <button type="button" ref={previewButton} disabled={busy} onClick={()=>show(true)}>Preview arrangement</button>
          <button type="button" className="journey-primary" disabled={busy||chosen.unchanged||!!message}
            onClick={apply}>Use selected arrangement</button>
        </footer>
      </section>
    </div>}
  </section>;
}
