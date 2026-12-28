import {useCallback,useEffect,useId,useMemo,useRef,useState,type ReactNode} from 'react';
import {Link} from 'react-router-dom';
import type {RuntimeClient} from '@lumin/runtime-client';
import {V5Frame,V5Preview,V5ServiceTitle,type PreviewService} from '@lumin/flow-ui/src/V5Preview';
import {InquiryFields} from '@lumin/flow-ui/src/InquiryFields';
import {defaultFormDesign} from '@lumin/flow-ui/src/BookingCard';
import {V5Inspector} from './V5Inspector';
import {V5Logo} from './V5Logo';
import {useV5Appearance} from './useV5Appearance';
import {linkedCovers} from './OwnerMediaPage';
import {readServiceCovers} from './JourneyAppearanceEditor';
import {DeviceButtons,screenChoices,StudioDialog,V5Share,verifiedLink} from './V5Presentation';
import {StudioSources,guidedPath,serviceQuestion,type SourceType,type StudioSource} from './V5Sources';
import {RequestFormEditor} from './RequestFormEditor';
import {useInventoryStudio} from './V5Inventory';
import '@lumin/flow-ui/src/journey-surface.css';
import './v5-studio.css';

const names={inventory:'Services',guided:'Booking with payment',detailing:'Auto Detailing',request:'Request only',ordered:'Ordered journey',fields:'Journey with questions'};
type Props={client:RuntimeClient;tenantId:string;initial:'guided'|'detailing';children:ReactNode;mediaEnabled?:boolean;inventoryEnabled?:boolean;journeyEnabled?:boolean};
type Dialog='save'|'reload'|'leave'|'preview'|'hosted'|'embed'|'logo';

function useServiceMedia(client:RuntimeClient,tenantId:string,kind:SourceType,source:StudioSource|undefined,serviceId:string,mediaEnabled?:boolean){
  const [cover,setCover]=useState<{id:string;src:string}>();
  const [detail,setDetail]=useState<{source:StudioSource;service:PreviewService}>();
  useEffect(()=>{
    let current=true;
    setCover(undefined);
    if(serviceId)void Promise.all([
      readServiceCovers(tenantId,[serviceId]).catch(()=>undefined),
      kind==='inventory'&&mediaEnabled ? linkedCovers(client.settings,tenantId,[serviceId],()=>current) : undefined,
    ]).then(([covers,shared])=>{
      const image=shared?.get(serviceId)??covers?.get(serviceId);
      if(current&&image)setCover({id:serviceId,src:image.src});
    }).catch(()=>{ /* A browser-only cover is optional. */ });
    return ()=>{current=false;};
  },[client,mediaEnabled,kind,tenantId,serviceId]);
  useEffect(()=>{
    let current=true;
    setDetail(undefined);
    if(kind==='detailing'&&source&&serviceId&&client.readDetailingOffer){
      const auth=client.authContextRevision();
      void client.readDetailingOffer(tenantId,serviceId).then(({tenantId:tenant,service:s})=>{
        if(!current||client.authContextRevision()!==auth||tenant!==tenantId||s.id!==serviceId)return;
        setDetail({source,service:{id:s.id,name:s.name,description:s.description,duration:s.durationMinutes,currency:s.currency,
          questions:s.questions.map(serviceQuestion),options:s.addons.map(o=>({id:o.id,label:o.name,price:o.price}))}});
      }).catch(()=>{ /* Never substitute prices or options from another offer. */ });
    }
    return ()=>{current=false;};
  },[client,tenantId,kind,source,serviceId]);
  const image=cover?.id===serviceId?cover.src:undefined;
  const record=detail&&detail.source===source&&detail.service.id===serviceId?detail.service:undefined;
  const services=useMemo(()=>source?.services.map(s=>s.id===serviceId?{...s,...record,image}:s)??[],[source,serviceId,record,image]);
  return {image,services,partial:kind==='detailing'&&!record};
}

export function V5Studio(props:Props){
  return props.inventoryEnabled?<InventoryStudio {...props}/>:<Studio {...props}/>;
}
function InventoryStudio(props:Props){
  const catalog=useInventoryStudio(props.client,props.tenantId,!!props.journeyEnabled);
  return <Studio {...props} catalog={catalog}/>;
}
function Studio({client,tenantId,initial,children,mediaEnabled,catalog}:Props&{catalog?:ReturnType<typeof useInventoryStudio>}){
  const form=useV5Appearance(client,tenantId);
  const [sources,setSources]=useState<Partial<Record<SourceType,StudioSource>>>({});
  const report=useCallback((kind:SourceType,data?:StudioSource)=>setSources(s=>({...s,[kind]:data})),[]);
  const [mode,setMode]=useState<SourceType>(initial);
  const [visited,setVisited]=useState(false);
  const [setup,setSetup]=useState(false);
  const [share,setShare]=useState(false);
  const [choice,setChoice]=useState('');
  const [index,setIndex]=useState(0);
  const [device,setDevice]=useState('Desktop');
  const previousScreen=useRef(0);
  const [testMode,setTesting]=useState(false);
  const [scenario,setScenario]=useState('default');
  const [context,setContext]=useState('');
  const [logo,setLogo]=useState<{id:string;name:string;src:string}>();
  const [dialog,setDialog]=useState<Dialog>();
  const [feedback,setFeedback]=useState('');
  const [fullIndex,setFullIndex]=useState(0);
  const returnTo=useRef<HTMLElement|null>(null),leaving=useRef<(()=>void)|null>(null);
  const allowLeave=useRef(false);
  const id=useId();
  const requests=initial==='guided'&&!!client.requestForms&&!!client.authContextRevision;
  const modes:SourceType[]=[initial];
  if(catalog&&(catalog.active||catalog.offerings.length||catalog.error))modes.unshift('inventory');
  if(requests)modes.push('request');
  if(sources.ordered)modes.push('ordered');
  if(sources.fields)modes.push('fields');
  const inventory=catalog?.active?catalog:undefined;
  const kind=inventory?'inventory':modes.includes(mode)?mode:initial;
  const source=inventory?inventory.source:sources[kind];
  const serviceId=inventory?inventory.selected?.id??'':source?.services.find(s=>s.id===choice)?.id||source?.services.find(s=>s.id===source.selected)?.id||source?.services[0]?.id||'';
  const journeyPath=inventory?.journeyEnabled&&serviceId?'/booking-journey?service='+encodeURIComponent(serviceId):'';
  const {services,image,partial}=useServiceMedia(client,tenantId,kind,source,serviceId,mediaEnabled);
  const differentService=kind==='guided'&&!!source?.selected&&serviceId!==source.selected;
  const path=differentService?guidedPath(defaultFormDesign):source?.steps??[];
  // Count only actual Journey labels, never the supplementary sample screens.
  const labelCounts=new Map<string,number>();
  for(const step of path)labelCounts.set(step.label,(labelCounts.get(step.label)??0)+1);
  const variable=!differentService&&!!source?.variable;
  const inquiry=inventory?.workspace?.draft?.inquiryOnly?inventory.selected:undefined;
  const testing=testMode&&!inquiry;
  const steps=inquiry?path:screenChoices(path),current=index<steps.length?index:0;
  const available=!!serviceId&&path.length>0;
  const managing=!inventory&&(setup||!available&&!share);
  const activeLogo=form.logoId===logo?.id?logo:undefined;
  const locked=form.loading||form.saving||!!form.error;
  const saved=form.saved&&!form.dirty&&!locked;
  const canCalendar=path[0]?.kind==='schedule';
  // Current connected installations bind a single service. A business list alone
  // is insufficient evidence that a guest can change it within this installation.
  const canCatalog=false;
  const compatible=(!inventory||available)&&(form.value.layout!=='calendar'||canCalendar)&&form.value.layout!=='catalog';
  const value=compatible?form.value:{...form.value,layout:'centered' as const};
  const persisted=!!source?.revision&&!source.pending&&source.selected===serviceId;
  const link=!inventory&&saved&&compatible?verifiedLink(source,serviceId,value):'';
  const status=testing?(differentService?'Service sample · No real booking':partial?'Test preview · Options unverified':'Test preview · No real booking'):steps[current]?.sample?'Component sample · Outside journey':
    differentService?'Service sample · No saved path':partial?'Service preview · Options unverified':(persisted?'Saved journey':'Preview')+(variable?' · Variable path':' · '+path.length+(path.length===1?' screen':' screens'));
  const testCases=[['default','Standard'],['conditional','Variable progress']];
  if(path.some(s=>s.kind==='service'))testCases.push(['no-image','No service image']);
  if(path.some(s=>s.kind==='questions'||s.questions?.some(q=>q.required)))testCases.push(['required','Required field']);
  if(path.some(s=>s.kind==='schedule'||s.schedule))testCases.push(['no-availability','No availability']);
  if(path.some(s=>s.kind==='payment'||s.combinedPayment)){
    testCases.push(['declined','Failed payment']);
    if(path.some(s=>s.kind==='schedule'||s.schedule))testCases.push(['expired','Expired time']);
  }

  function reset(){setTesting(false);setScenario('default');setIndex(0);setContext('');}
  function selectService(next:string){
    if(catalog&&(inventory||kind===initial)){
      const current=catalog.offerings.some(s=>s.id===next);
      if(inventory||current)catalog.select(current?next:null);
      setMode(initial);
    }
    setChoice(next);reset();
  }
  function changeMode(next:SourceType){
    if(next==='request')setVisited(true);
    if(catalog)catalog.select(next==='inventory'?catalog.selected?.id??'':null);
    setMode(next==='inventory'?initial:next);setSetup(false);setChoice('');reset();
  }
  function open(which:Dialog){setFullIndex(0);setDialog(which);}
  function close(){if(!form.saving)setDialog(undefined);}
  function inspect(part:string){
    if(part)returnTo.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
    else if(returnTo.current?.isConnected)returnTo.current.focus();
    setContext(part);
  }
  useEffect(()=>{
    if(!feedback)return;
    const timer=setTimeout(()=>setFeedback(''),4000);
    return ()=>clearTimeout(timer);
  },[feedback]);
  useEffect(()=>{
    if(!form.dirty&&!form.saving)return;
    function before(e:BeforeUnloadEvent){if(!allowLeave.current){e.preventDefault();e.returnValue='';}}
    function click(e:MouseEvent){
      const a=e.target instanceof Element?e.target.closest('a[href]'):null;
      if(!(a instanceof HTMLAnchorElement)||allowLeave.current||a.target==='_blank'||a.download||e.defaultPrevented||e.button||e.metaKey||e.ctrlKey||e.altKey||e.shiftKey)return;
      if(a.href===location.href||a.getAttribute('href')?.startsWith('#'))return;
      e.preventDefault();e.stopPropagation();leaving.current=()=>{if(a.isConnected)a.click();};setDialog('leave');
    }
    // BrowserRouter keeps the same document alive on history traversal. Restore the
    // editor's entry before showing the decision, then replay only after consent.
    const here=window.history.state?.idx;
    function pop(e:PopStateEvent){
      if(allowLeave.current||!Number.isInteger(here)||!Number.isInteger(e.state?.idx)||here===e.state.idx)return;
      const delta=e.state.idx-here;
      e.stopImmediatePropagation();
      window.history.go(-delta);
      leaving.current=()=>window.history.go(delta);
      setDialog('leave');
    }
    function business(e:Event){
      const select=e.target;
      if(allowLeave.current||!(select instanceof HTMLSelectElement)||!select.matches('.owner-session select[aria-label="Business"]')||select.value===tenantId)return;
      const next=select.value;
      e.stopPropagation();select.value=tenantId;
      leaving.current=()=>{
        if(!select.isConnected||!Array.from(select.options).some(o=>o.value===next))return;
        select.value=next;
        select.dispatchEvent(new Event('change',{bubbles:true}));
      };
      setDialog('leave');
    }
    window.addEventListener('popstate',pop,true);
    document.addEventListener('change',business,true);
    window.addEventListener('beforeunload',before);
    document.addEventListener('click',click,true);
    return ()=>{window.removeEventListener('popstate',pop,true);document.removeEventListener('change',business,true);window.removeEventListener('beforeunload',before);document.removeEventListener('click',click,true);};
  },[form.dirty,form.saving,tenantId]);
  function leave(){
    setDialog(undefined);
    if(leaving.current){
      allowLeave.current=true;
      try{leaving.current();}finally{setTimeout(()=>{allowLeave.current=false;},0);}
    }
    leaving.current=null;
  }
  async function save(){
    const success=await form.save();
    if(success&&dialog==='leave'){leave();return;}
    setDialog(undefined);if(success)setFeedback('✓ Design saved for this business');
  }
  function tab(next:boolean){setSetup(false);setShare(next);reset();}
  const offerings=catalog&&(inventory||kind===initial)?catalog.offerings:[];
  const earlier=(inventory?sources[initial]?.services??[]:services).filter(s=>!offerings.some(o=>o.id===s.id));
  const earlierOptions=earlier.map(s=><option key={s.id} value={s.id}>{s.name}</option>);
  const serviceSelector=<label className="vs-select">Service<select value={serviceId} disabled={(!offerings.length&&!earlier.length)||testing} onChange={e=>selectService(e.target.value)}>
    {!serviceId&&<option value="" disabled>{inventory?'Select a service':'No eligible service'}</option>}
    {!!offerings.length&&<optgroup label="Services">{offerings.map(s=><option key={s.id} value={s.id}>{s.name}{!s.active&&' (inactive)'}</option>)}</optgroup>}
    {offerings.length&&earlier.length?<optgroup label="Earlier forms">{earlierOptions}</optgroup>:earlierOptions}
  </select></label>;
  function stage(full:boolean){
    return <div className="vs-stage" data-theme={value.theme} data-device={device}>
      <div className="vs-size">
        {inquiry&&services[0]?.currency?<V5Frame value={value} index={0} steps={path} logo={activeLogo?.src} onInspect={full?undefined:inspect}>
          <div className="journey-surface">
            <V5ServiceTitle title={inquiry.name} description="Quote request preview · Sending is disabled."/>
            <InquiryFields currency={services[0].currency} preview/>
          </div>
        </V5Frame>:<V5Preview key={[kind,serviceId,full?'full':testing?'test':'design',scenario,source?.flowId,source?.revision].join(':')}
          value={value} services={dialog==='embed'||dialog==='hosted'?services.map(s=>({...s,image:undefined})):services} serviceId={serviceId} onService={selectService} steps={full||testing?path:steps}
          index={full?fullIndex:current} onIndex={full?setFullIndex:setIndex} testing={full||testing}
          scenario={full?'default':scenario} variable={variable} logo={dialog==='embed'||dialog==='hosted'?undefined:activeLogo?.src}
          onInspect={full||testing?undefined:inspect}/>}
      </div>
    </div>;
  }
  const sizes=<DeviceButtons device={device} setDevice={setDevice}/>;
  return <StudioSources.Provider value={report}><div className="v5-studio">
    <header className="vs-head"><div><h1>Booking Form</h1></div>
      <div className="vs-actions"><button type="button" className="vs-btn" disabled={!available} onClick={()=>open('preview')}>Preview</button>
        <button type="button" className="vs-btn vs-primary" disabled={locked||!compatible||saved} onClick={()=>open('save')}>{form.saving?'Saving…':'Save design'}</button>
      </div>
    </header>
    <div className="vs-nav">
      <div role="tablist" aria-label="Booking Form views" onKeyDown={e=>{
        if(!['ArrowRight','ArrowLeft','Home','End'].includes(e.key))return;
        e.preventDefault();const next=e.key==='Home'?false:e.key==='End'?true:!share;tab(next);
        document.getElementById(id+(next?'share':'design'))?.focus();
      }}>
        <button type="button" role="tab" className="vs-tab" id={id+'design'} aria-selected={!share} tabIndex={share?-1:0} aria-controls={id+'panel'} onClick={()=>tab(false)}>Design</button>
        <button type="button" role="tab" className="vs-tab" id={id+'share'} aria-selected={share} tabIndex={share?0:-1} aria-controls={id+'panel'} onClick={()=>tab(true)}>Install &amp; share</button>
      </div>
      <div className="vs-actions">{modes.length>1&&<select aria-label="Booking type" value={kind} onChange={e=>changeMode(e.target.value as SourceType)}>
        {modes.map(m=><option key={m} value={m}>{names[m]}</option>)}</select>}
        {inventory&&available&&<button type="button" className="vs-link" disabled={testing||form.saving} onClick={()=>{reset();inventory.reload();}}>Refresh services</button>}
        {inventory?<Link className="vs-link" to={journeyPath||'/services'}>{journeyPath?'Booking Journey':'Services'}</Link>:
          <button type="button" className="vs-link" disabled={managing&&!available} aria-expanded={managing} aria-controls={id+'setup'} onClick={()=>{setSetup(!managing);reset();}}>
            {managing&&available?'Back to design':managing?'Setting up form':'Form setup'}</button>}</div>
    </div>
    <div role="tabpanel" id={id+'panel'} aria-labelledby={id+(share?'share':'design')}>
      <div id={id+'setup'} hidden={!managing} className="vs-original" onClickCapture={()=>setSetup(true)} onChangeCapture={()=>setSetup(true)}>
        <div className="bs-workspace" hidden={kind==='request'}>{children}</div>
        {visited&&requests&&<section hidden={kind!=='request'} className="portal-form-editor bs-request"><RequestFormEditor client={client} tenantId={tenantId}/></section>}
      </div>
      {!managing&&form.error&&<div className="vs-warning" role="alert">{form.error} <button type="button" className="vs-link" onClick={()=>form.dirty?open('reload'):void form.reload()}>Reload design</button></div>}
      {inventory&&!available&&<div className="vs-line">{serviceSelector}
        {inventory.error?<p role="alert">{inventory.error} <button className="vs-link" onClick={inventory.reload}>Retry</button></p>:
          <p role="status">Loading the selected offering…</p>}</div>}
      {!managing&&available&&!compatible&&<p className="vs-warning">This layout needs a different journey. Select Centered card or Split layout to save.</p>}
      {inventory&&available&&(!inventory.selected?.active||!!inventory.workspace?.issues.length)&&<p className="vs-warning">
        {!inventory.selected?.active?'Inactive service. Activate it in Services before publishing.':'Review the outstanding issues in Booking Journey before publishing.'}</p>}
      {!managing&&(!inventory||available)&&(share&&inventory?<div className="vs-share">
        <section><h2>Hosted booking</h2>{serviceSelector}
          <p>{inventory.workspace?.activeVersionId?'An earlier publication stays in place until you publish changes.':'No published journey verified.'}</p>
          {journeyPath?<Link className="vs-link" to={journeyPath}>Review and publish Booking Journey →</Link>:<p>Booking Journey is unavailable in this workspace.</p>}
        </section>
        <section><h2>Website embed</h2>
          <p>Review the published version, approved website and supported appearance settings before installing. Saving a design leaves existing installations unchanged.</p>
          {journeyPath&&inventory.workspace?.activeVersionId&&import.meta.env.VITE_WEBSITE_ADAPTATION_STAGING==='true'?
            <Link className="vs-link" to={journeyPath+'&view=website'}>Website &amp; installation →</Link>:
            <p>Website setup requires a published journey and an enabled website connection.</p>}
        </section></div>:
        share?<V5Share link={link} selector={serviceSelector} saved={saved} canPreview={available} setup={()=>{setSetup(true);setShare(false);}} open={open}/>:
        <div className="vs-grid">
          <aside className="vs-editor" aria-label="Appearance controls">
            <div className="vs-fields" {...(locked?{inert:''}:{})}><V5Inspector value={form.value} onChange={v=>form.change(v)}
              context={context} onContext={inspect} coverSrc={image} themes={form.themes} onSaveTheme={form.saveTheme}
              logoName={activeLogo?.name??(form.logoId?'Private logo unavailable':undefined)} logoSrc={activeLogo?.src}
              onLogo={mediaEnabled?()=>open('logo'):undefined} canCalendar={canCalendar} canCatalog={canCatalog}/></div>
            <footer className="vs-line"><span>{form.loading?'Loading design…':form.dirty?'Unsaved changes':form.saved?'Saved appearance':'Appearance draft'}</span>
              <div><button type="button" className="vs-link" disabled={locked||!form.canUndo} onClick={form.undo}>Undo</button> · <button type="button" className="vs-link" disabled={locked||!form.canRedo} onClick={form.redo}>Redo</button></div></footer>
          </aside>
          <section className="vs-preview" aria-label="Live preview">
            <div className="vs-line"><h2>Live preview</h2>{serviceSelector}{sizes}</div>
            <div className="vs-line vs-controls">
              <label className="vs-select">Preview screen<select value={current} disabled={testing} onChange={e=>setIndex(Number(e.target.value))}>
                {steps.map((s,i)=><option value={i} key={s.id+i}>{s.label}{(labelCounts.get(s.label)??0)>1?' · '+(i+1):''}</option>)}</select></label>
              <span className="vs-state" role="status" data-verified={persisted&&!testing&&!steps[current]?.sample&&!partial}>{status}</span>
              {!inquiry&&<button type="button" className="vs-btn" onClick={()=>{if(!testing)previousScreen.current=current;reset();if(testing)setIndex(previousScreen.current);setTesting(!testing);}}>{testing?'Exit test':'▷ Test journey'}</button>}
            </div>
            {testing&&<label className="vs-select vs-scenario">Test case<select value={scenario} onChange={e=>{setScenario(e.target.value);setIndex(0);}}>
              {testCases.map(([key,label])=><option value={key} key={key}>{label}</option>)}</select></label>}
            {stage(false)}
          </section>
        </div>)}
    </div>
    {mediaEnabled&&<V5Logo client={client} tenantId={tenantId} id={form.logoId} onSelect={form.setLogo} open={dialog==='logo'} close={close} onResolve={setLogo}/>}
    {(dialog==='save'||dialog==='reload'||dialog==='leave')&&<StudioDialog title={dialog==='save'?'Save appearance changes?':dialog==='reload'?'Reload saved appearance?':'Unsaved appearance changes'} close={close}>
      <p>{dialog==='save'?'Save this design for the current business. Booking rules and existing published links stay unchanged.':
        dialog==='reload'?'Reloading replaces your unsaved design and its undo history with the saved version.':'Choose what to do with your appearance changes before leaving.'}</p>
      <div className="vs-actions"><button className="vs-btn" type="button" onClick={close}>{dialog==='leave'?'Keep editing':'Cancel'}</button>
        {dialog==='leave'&&<button className="vs-btn" type="button" disabled={form.saving} onClick={()=>{form.discard();leave();}}>Discard</button>}
        <button className="vs-btn vs-primary" type="button" disabled={dialog!=='reload'&&(locked||!compatible)}
          onClick={()=>{if(dialog==='reload'){close();void form.reload();}else void save();}}>{dialog==='reload'?'Reload design':dialog==='leave'?'Save and leave':'Save design'}</button>
      </div>
    </StudioDialog>}
    {(dialog==='preview'||dialog==='embed'||dialog==='hosted')&&<StudioDialog large title={dialog==='embed'?'Embed preview':'Booking preview'} close={close}>
      <div className="vs-line"><p>{differentService?'Service sample. No saved path.':partial?'Test preview. Options unverified.':'Test preview only.'} No booking or payment will be made.</p>{sizes}</div>{stage(true)}
    </StudioDialog>}
    {feedback&&<div className="vs-feedback" role="status">{feedback}</div>}
  </div></StudioSources.Provider>;
}
