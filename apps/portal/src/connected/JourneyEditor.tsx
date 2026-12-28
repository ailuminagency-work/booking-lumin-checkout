import {useContext,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {canPromotePrice,formatMoney,minorUnitFactor,SeasonalPromotion} from '@lumin/contracts';
import type {JourneyContract,JourneyDocument,JourneyStep} from '@lumin/workflow';
import {JourneyStepDetails} from './JourneyStepDetails';
import {JourneyCanvas,StepIcon,conditionLabel,stepType,keepStepVisible} from './JourneyCanvas';
import {JourneyTabs,type JourneyView} from './JourneyTabs';
import {ArrangementAssistant} from './AssistantDestinations';
import {JourneyArranger} from './JourneyArranger';
import {JourneyArrangementPreview,type JourneyArrangementPreviewProps} from './JourneyArrangementPreview';
import {bookingFormPath} from './offering-selection';

type Props=JourneyArrangementPreviewProps&{change:(next:JourneyDocument)=>void;revision?:number;calendarRevision?:number;
  startInComposer?:boolean;
  demoSchedule?:{core:JourneyDocument;fields:JourneyStep[];withFields:(next:JourneyDocument)=>JourneyDocument};
  validate:()=>void;contract?:JourneyContract;settings:ReactNode;history:ReactNode;validationState:string;
  publicationState:string;canValidate:boolean;resource?:string;fileTools?:ReactNode};
const custom=(s?:JourneyStep)=>s?.kind==='note'||s?.kind==='question';
const newId=()=>'custom_'+crypto.randomUUID().replaceAll('-','').slice(0,12);
const library=[['question','Custom question','Collect a short text answer.'],
  ['note','Information note','Show an instruction without collecting an answer.']] as const;

function TourPromotion({service,document,change,currency,timezone}:
  Pick<Props,'service'|'document'|'change'|'timezone'>&{currency:string}){
  const rule=document.promotion;
  const [kind,choose]=useState<SeasonalPromotion['kind']>(rule?.kind??'percentage');
  const [error,fail]=useState('');
  const factor=kind==='percentage'?100:minorUnitFactor(currency);
  const digits=String(factor).length-1;
  const limit=formatMoney({amount:service.price,currency},'en-US','code');
  return <form aria-label="Seasonal promotion" className="jc-panel jc-full-panel" onSubmit={e=>{
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    const [whole,fraction='']=String(data.get('reduction')).trim().split('.');
    const valid=new RegExp(digits?'^[0-9]+([.][0-9]{1,'+digits+'})?$':'^[0-9]+$');
    const result=SeasonalPromotion.safeParse({
      serviceId:service.id,currency,kind,enabled:data.has('enabled'),
      startsOn:data.get('startsOn'),endsOn:data.get('endsOn'),
      value:valid.test(String(data.get('reduction')))?Number(whole+fraction.padEnd(digits,'0')):0,
    });
    if(!result.success||!canPromotePrice(service.price,result.data)){
      fail('Check the dates and enter a discount that reduces the fare and leaves a positive price for one guest.');
      return;
    }
    fail('');change({...document,promotion:result.data});
  }}>
    <h3>Seasonal promotion</h3>
    <p>Apply one discount to the tour fare before tax, excluding add-ons. The regular fare is {limit}
      {service.mode==='SCHEDULED_CAPACITY'?' per guest':' per trip'}. Both departure dates are included ({timezone}).</p>
    <label>Discount type<select value={kind} onChange={e=>{choose(e.target.value==='fixed'?'fixed':'percentage');fail('');}}>
      <option value="percentage">Percentage of tour fare</option><option value="fixed">Fixed amount per booking</option>
    </select></label>
    <label>{kind==='percentage'?'Percentage off':'Amount off ('+currency+')'}
      <input key={kind} required inputMode="decimal" maxLength={16} name="reduction"
        defaultValue={rule?.kind===kind?(rule.value/factor).toFixed(digits):''}/></label>
    <label>First departure date<input type="date" required name="startsOn" defaultValue={rule?.startsOn}/></label>
    <label>Last departure date<input type="date" required name="endsOn" defaultValue={rule?.endsOn}/></label>
    <label><input name="enabled" type="checkbox" defaultChecked={rule?.enabled??true}/> Enable on publication</label>
    <p>Apply your changes here, then save and publish the journey. The server verifies the discount at checkout.</p>
    {error&&<p role="alert">{error}</p>}
    <div className="journey-actions">
      <button type="submit">Apply promotion to draft</button>
      {rule&&<button type="button" onClick={()=>{const {promotion,...next}=document;change(next);}}>Remove promotion from draft</button>}
    </div>
  </form>;
}

export function JourneyEditor({service,inventory,document,change,validate,contract,settings,history,validationState,publicationState,canValidate,resource,fileTools,demoSchedule,startInComposer,...context}:Props){
  const {steps}=document;
  // Only the saved offering of a connected business goes to its assistant, never the browser demo.
  const reader=useContext(ArrangementAssistant),assistant=inventory?reader:undefined;
  const [live,showLive]=useState(!!document.arrangement);
  const [promptFirst,setPromptFirst]=useState(!!startInComposer);
  // Only the validated offering participates in proposals. The map and
  // browser demo preview keep the owner's tour labels and vacation dates.
  const schedule=!inventory&&context.demoService?demoSchedule:undefined;
  const source={service,inventory,...context,document:schedule?.core??document,demoFields:schedule?.fields};
  const [view,selectView]=useState<JourneyView>('builder');
  const [selected,select]=useState(steps[0]?.id??'');
  const [zoom,resize]=useState(100);
  const [pane,setPane]=useState<'steps'|'canvas'|'inspector'>('steps');
  const labelRef=useRef<HTMLInputElement>(null),libraryTitle=useRef<HTMLHeadingElement>(null),dragged=useRef<string>();
  const inspectorTitle=useRef<HTMLHeadingElement>(null),list=useRef<HTMLOListElement>(null);
  const index=Math.max(0,steps.findIndex(step=>step.id===selected));
  const step=steps[index]!;
  const total=steps.filter(custom).length;
  const review=steps.findIndex(s=>s.kind==='review');
  const canAdd=total<10&&steps.length<56&&review>=0;
  const editable=custom(step);
  const c=step.condition;
  const mode=service.detailing?.serviceMode;
  const group=['SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT'].includes(service.mode)&&service.capacity>1;
  const category=service.rental&&service.categoryId;
  const outdated=c?.field==='location'?(!mode||(mode!=='Both'&&mode.toLowerCase()!==c.value)):
    c?.field==='category'?c.value!==category:c?.field==='guests'&&(!group||c.value>=service.capacity);
  const option=outdated?'outdated':c?.field==='location'?c.value:c?.field??'always';
  const validatedStep=contract?.steps.find(s=>s.id===step.id);
  // Focus once when this selection commits. A later frame can otherwise take
  // focus between selecting an existing label and typing its replacement.
  const [focusRequest,requestFocus]=useState<{id:string,target:'heading'|'label'}>();
  useLayoutEffect(()=>{
    if(!focusRequest||focusRequest.id!==step.id)return;
    if(focusRequest.target==='label')labelRef.current?.focus();
    else{
      inspectorTitle.current?.focus({preventScroll:true});
      inspectorTitle.current?.scrollIntoView?.({block:'nearest',inline:'nearest'});
    }
  },[focusRequest]);
  function inspect(id:string){
    select(id);setPane('inspector');
    // On tablet the inspector sits below both panels, and on narrow screens
    // it is a separate pane. Bring it into view on every screen size.
    requestFocus({id,target:'heading'});
  }
  useLayoutEffect(()=>{
    const container=list.current;
    const item=container?.querySelector<HTMLLIElement>('[data-step="'+step.id+'"]');
    if(container&&item)return keepStepVisible(container,item);
  },[step.id,steps,view,pane]);
  function add(kind:'question'|'note'){
    insert({kind,id:newId(),label:'',condition:null,required:false});
  }
  function update(patch:Partial<JourneyStep>){
    change({...document,steps:steps.map(s=>s.id===step.id?{...s,...patch}:s)});
  }
  function replace(next:JourneyStep[],id:string,focus=true){
    change({...document,steps:next});select(id);
    if(focus)requestFocus({id,target:'label'});
  }
  function insert(row:JourneyStep,at=review){
    if(!canAdd)return;
    const next=steps.slice();next.splice(at,0,row);
    selectView('builder');setPane('inspector');replace(next,row.id);
  }
  function reorder(from:number,to:number,focus=true){
    if(from===to||!custom(steps[from])||!custom(steps[to]))return;
    const next=steps.slice(),[moving]=next.splice(from,1);next.splice(to,0,moving!);
    replace(next,moving!.id,focus);
  }
  return <JourneyTabs view={view} select={selectView}>{tab=>{
    if(tab==='settings')return <>{settings}
      {!document.inquiryOnly&&inventory?.businessType==='TOURS_EXPERIENCES'&&
       ['SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT'].includes(service.mode)?
        <TourPromotion key={JSON.stringify(document.promotion)} service={service} document={document}
          change={change} currency={inventory.currency} timezone={context.timezone}/>:
        document.promotion&&<section className="jc-panel jc-full-panel">
          <p>This promotion no longer applies to this service. Remove it before publishing.</p>
          <button type="button" onClick={()=>{const {promotion,...next}=document;change(next);}}>Remove promotion from draft</button>
        </section>}
    </>;
    if(tab==='history')return history;
    if(document.inquiryOnly)return <section className="jc-panel jc-full-panel">
      <h2>Quote request</h2>
      <p>Guests can send contact details, preferred dates, budget and preferences. Requests go to Leads.
        Reservation steps stay in the published configuration but are hidden on the request form. Keep private notes out of these steps.</p>
      <button type="button" onClick={validate} disabled={!canValidate}>Check request form</button>
    </section>;
    if(tab==='library')return <section className="jc-panel jc-full-panel">
      <h2 ref={libraryTitle} tabIndex={-1}>Step library</h2>
      <p>{total} of 10 custom steps. Custom steps appear before review; required booking steps come from the offering.</p>
      <div className="jc-library">{library.map(([kind,title,description])=><article key={kind}>
        <div><h3>{title}</h3><p>{description}</p></div>
        <button type="button" disabled={!canAdd} onClick={()=>add(kind)}>
          {kind==='question'?'Add question':'Add note'}
        </button>
      </article>)}</div>
    </section>;
    const map=<>
      <section className="jc-authoring jc-panel" aria-label="Journey authoring">
        <div><strong>Edit your booking flow</strong><p>Select a step from the list or map to edit its settings. Add customer questions and notes before review.</p></div>
        {document.promotion&&<p>Seasonal promotion {document.promotion.enabled?'enabled':'disabled'} in this draft ·
          {' '}{document.promotion.kind==='fixed'?formatMoney({amount:document.promotion.value,currency:document.promotion.currency},'en-US','code'):
          document.promotion.value/100+'%'} off · {document.promotion.startsOn} through {document.promotion.endsOn}. Review in Settings.</p>}
        <div className="jc-authoring-actions">
          <button type="button" onClick={()=>inspect(step.id)}>Edit selected step</button>
          <button type="button" disabled={!canAdd} onClick={()=>add('question')}>Add question</button>
          <button type="button" disabled={!canAdd} onClick={()=>add('note')}>Add note</button>
        </div>
        {!canAdd&&<p>Custom step limit reached, or the required review step is missing.</p>}
        {fileTools}
      </section>
      <div className="jc-builder" data-pane={pane} data-live={live}>
      <div className="jc-mobile-panes" role="group" aria-label="Builder panels">
        {([['steps','Steps'],['canvas','Canvas'],['inspector','Inspector']] as const).map(([key,name])=>
          <button type="button" key={key} aria-pressed={key===pane} onClick={()=>setPane(key)}>{name}</button>)}
      </div>
      <section className="jc-panel jc-steps" aria-label="Journey steps">
        <header className="jc-panel-head"><div><h2>Steps</h2><p>{steps.length} steps · {total} custom</p></div>
          <button type="button" onClick={()=>{selectView('library');requestAnimationFrame(()=>libraryTitle.current?.focus());}}>+ Add step</button>
        </header>
        <ol className="jc-step-list" ref={list}>{steps.map((item,i)=><li key={item.id} data-step={item.id} draggable={custom(item)}
          onDragStart={e=>{
            if(!custom(item)||e.currentTarget.closest('fieldset:disabled')){e.preventDefault();return;}
            dragged.current=item.id;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',item.id);
          }} onDragEnd={()=>{dragged.current=undefined;}}
          onDragOver={e=>{if(dragged.current&&custom(item)){e.preventDefault();e.dataTransfer.dropEffect='move';}}}
          onDrop={e=>{if(!dragged.current||!custom(item)||e.currentTarget.closest('fieldset:disabled'))return;
            e.preventDefault();reorder(steps.findIndex(s=>s.id===dragged.current),i);dragged.current=undefined;
          }}>
          <button type="button" className="jc-step" aria-current={i===index} onClick={()=>inspect(item.id)}>
            <StepIcon step={item}/><span><strong>{i+1}. {item.label||'Untitled step'}</strong>
              <small>{item.condition?'Conditional':custom(item)?'Custom':'Fixed'} · {stepType(item)}</small></span>
            {custom(item)&&<span className="jc-grip" aria-hidden="true">⠿</span>}
          </button>
        </li>)}</ol>
      </section>
      <JourneyCanvas steps={steps} arrangement={document.arrangement} active={step.id} select={inspect} jumpSelect={select} zoom={zoom} resize={resize}/>
      {live&&<section className="jc-panel ja-live">
        <header className="ja-row"><h2>Live preview</h2>
          <a href={inventory||context.demoService?bookingFormPath(service.id):'/embed'} target="_blank" rel="noopener noreferrer">Appearance ↗</a>
        </header>
        <JourneyArrangementPreview {...source}/>
      </section>}
      <section className="jc-panel jc-inspector" aria-label="Step inspector" data-selected-step={step.id}>
        <header className="jc-panel-head"><div><h2 ref={inspectorTitle} tabIndex={-1}>Step inspector</h2><p>Step {index+1} of {steps.length}</p></div>
          <div className="jc-zoom"><button type="button" aria-label="Previous step" disabled={index===0} onClick={()=>select(steps[index-1]!.id)}>‹</button>
            <button type="button" aria-label="Next step" disabled={index===steps.length-1} onClick={()=>select(steps[index+1]!.id)}>›</button></div>
        </header>
        <div className="jc-inspector-body">
          <div className="jc-inspector-step"><StepIcon step={step}/><div><strong>{step.label||'Untitled step'}</strong><small>{stepType(step)} · {editable?'Custom step':'Protected booking step'}</small></div></div>
          <label>Label <span aria-hidden="true">*</span><input aria-label="Label" ref={labelRef} value={step.label} required maxLength={200}
            aria-invalid={!step.label.trim()} onChange={e=>update({label:e.target.value})}/></label>
          {!editable&&<p className="jc-editor-help">You can change the customer-facing label{step.kind==='phone'?' and whether a phone number is required':''}. The booking operation and its order are protected.</p>}
          {!step.label.trim()&&<p className="jc-field-issue">Enter a label for this step.</p>}
          <dl className="jc-step-meta"><div><dt>Field type</dt><dd>{validatedStep?.inputType==='none'?'No input':validatedStep?.inputType??stepType(step)}</dd></div>
            {step.kind!=='question'&&step.kind!=='phone'&&<div><dt>Required</dt><dd>{step.kind==='mobile_address'?'On mobile visits':step.required?'Yes':'No'}</dd></div>}
          </dl>
          {(step.kind==='question'||step.kind==='phone')&&<label className="jc-checkbox">
            <input type="checkbox" checked={step.required} onChange={e=>update({required:e.target.checked})}/> Required</label>}
          <div className="jc-rule">
            <h3>Visibility</h3>
            {editable&&(mode||category||group||c)?<><label>Show when
              <select aria-label="Show when" value={option} onChange={e=>{
                const v=e.target.value;
                update({condition:v==='guests'?{field:'guests',op:'gt',value:1}:
                  v==='category'&&category?{field:'category',op:'eq',value:category}:
                  v==='mobile'||v==='shop'?{field:'location',op:'eq',value:v}:null});
              }}>
                <option value="always">Always</option>
                {outdated&&<option value="outdated" disabled>Previous rule no longer applies</option>}
                {mode&&mode!=='Shop'&&<option value="mobile">Mobile visit</option>}
                {mode&&mode!=='Mobile'&&<option value="shop">Shop visit</option>}
                {category&&<option value="category">This rental category</option>}
                {group&&<option value="guests">Group size</option>}
              </select></label>
              {c&&<p><strong>Rule:</strong> {conditionLabel(c)}</p>}
              {c?.field==='guests'&&<label>More than<input type="number" aria-label="More than" min={1} max={service.capacity-1} step={1}
                value={c.value||''} aria-invalid={outdated||c.value<1||!Number.isInteger(c.value)}
                onChange={e=>update({condition:{...c,value:Number(e.target.value)}})}/></label>}
              {outdated&&<p className="jc-field-issue">This rule no longer matches the offering. Choose a supported rule or Always.</p>}
            </>:<p>{conditionLabel(c)}{!editable&&c?' · Set by the offering':''}</p>}
          </div>
          {editable&&<div className="jc-custom-actions" aria-label="Custom step actions">
            <button type="button" onClick={()=>reorder(index,index-1)} disabled={!custom(steps[index-1])}>Move up</button>
            <button type="button" onClick={()=>reorder(index,index+1)} disabled={!custom(steps[index+1])}>Move down</button>
            <button type="button" disabled={!canAdd} onClick={()=>insert({...step,id:newId()},index+1)}>Duplicate</button>
            <button type="button" className="jc-danger" onClick={()=>replace(steps.filter(s=>s.id!==step.id),(steps[index+1]??steps[index-1])!.id)}>Remove</button>
          </div>}
          <details><summary>Validation rules</summary><p>Labels are required. The journey check reviews the entire sequence and its dependencies.</p>
            {validatedStep?<div className="jc-rule-details">
              {!!validatedStep.choices.length&&<p><strong>Available choices</strong><br/>{validatedStep.choices.map(({label})=>label).join(' · ')}</p>}
              {validatedStep.min!==null&&<p>Minimum {validatedStep.min}</p>}
              {validatedStep.max!==null&&<p>Maximum {validatedStep.max}</p>}
              <ul>{validatedStep.validation.map(rule=><li key={rule}>{rule.replaceAll('_',' ')}</li>)}</ul>
              <p><strong>Possible issues</strong><br/>{validatedStep.failure.map(reason=>reason.toLowerCase().replaceAll('_',' ')).join(' · ')}</p>
              <p><strong>Recovery</strong><br/>{validatedStep.recovery.replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().replace(/^./,s=>s.toUpperCase())}</p>
            </div>:inventory&&<p>Validate the journey to see this step’s checks and recovery options.</p>}
          </details>
          {inventory?<JourneyStepDetails service={service} inventory={inventory} step={step} contract={contract}/>:<>
          <details><summary>Pricing effects</summary><p>Prices and price rules come from the offering. They cannot be edited on this step.</p></details>
          <details><summary>Resources</summary><p>{resource?`${resource} is linked to this offering.`:'No dedicated resource is shown for this offering.'} Allocation is checked by the booking system.</p></details>
          </>}
          <button type="button" disabled={!canValidate} onClick={validate}>Validate journey</button>
        </div>
        <div className="jc-assurance"><h3>Assurance</h3><dl><div><dt>Structure</dt><dd>{validationState}</dd></div>
          <div><dt>Publication</dt><dd>{publicationState}</dd></div></dl></div>
      </section>
    </div></>;
    return inventory||context.demoService?<JourneyArranger {...source} rank={assistant?.rank} simulated={assistant?.simulated}
      startInComposer={promptFirst} onCloseComposer={()=>setPromptFirst(false)}
      live={live} showLive={showLive} change={next=>change(schedule?.withFields(next)??next)}>
      {map}
    </JourneyArranger>:map;
  }}</JourneyTabs>;
}
