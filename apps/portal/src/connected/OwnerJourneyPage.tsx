import {useEffect,useRef,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import type {InventoryService,OwnerInventory} from '@lumin/contracts';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {defaultJourney,JourneyDocument,type JourneyContract,type OwnerJourney,type SaveJourney} from '@lumin/workflow';
import {JourneySurface} from '@lumin/flow-ui';
import {configuredStagingCheckoutOrigin} from './stagingCheckoutOrigin';
import {JourneyEditor} from './JourneyEditor';
import {WebsiteAdaptation} from './WebsiteAdaptation';
import {modeNames} from './InventoryForms';
import './service-catalog.css';
import '@lumin/flow-ui/src/journey-surface.css';
import './owner-journey.css';

// Ephemeral, scoped to a single Portal authentication generation. This never
// changes the saved revision or the document approved by the backend.
export type PendingJourney={revision:number;inventoryRevision:number;calendarRevision:number;document:JourneyDocument};
type Props={client:RuntimeClient['settings'];tenantId:string;role?:string;edits:Map<string,PendingJourney>};
type Loaded={inventory:OwnerInventory;service:InventoryService;workspace:OwnerJourney;initial:JourneyDocument};
const messages={
  stale:'The draft, catalog or schedule changed. Reload and review the current version before editing.',
  invalid:'Check step labels, required steps and conditions. Validate your changes before trying again.',
  forbidden:'Only the business owner can manage this booking form.',
  session:'Your session expired. Sign in again to see your booking form.',
  unknown:'We could not verify the result. Reload to check the saved version before making another change.',
  dependency:'We could not verify the booking form. Check your connection and try again.',
  unsupported:'This offering is unavailable. Choose a supported offering.',
};
const kind=(error:unknown)=>error instanceof SettingsError?error.kind:'dependency';
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);

export function OwnerJourneyPage(props:Props){
  const [params,select]=useSearchParams();
  const [attempt,setAttempt]=useState(0);
  const [website,openWebsite]=useState(false);
  const selected=params.get('service');
  const [result,setResult]=useState<Loaded|'empty'>();
  const [error,setError]=useState('');
  const {client,tenantId,role}=props;
  function reload(){
    setResult(undefined);setError('');setAttempt(n=>n+1);
  }
  useEffect(()=>{
    if(role!=='BUSINESS_OWNER')return;
    let active=true;
    setResult(undefined);setError('');
    void (async()=>{
      const inventory=await client.inventory(tenantId);
      if(!active)return;
      const supported=inventory.services.filter(s=>s.mode!=='RESERVATION_GROUP');
      const service=selected===null?supported.find(s=>s.active)??supported[0]:supported.find(s=>s.id===selected);
      if(!service){
        if(selected!==null)throw new SettingsError('unsupported');
        setResult('empty');return;
      }
      if(selected===null){select({service:service.id},{replace:true});return;}
      const workspace=await client.journey(tenantId,service.id);
      if(workspace.inventoryRevision!==inventory.revision)throw new SettingsError('stale');
      if(workspace.checkoutOrigin!==configuredStagingCheckoutOrigin)throw new SettingsError('dependency');
      const initial=defaultJourney(service);
      if(active)setResult({inventory,service,workspace,initial});
    })().catch(e=>{if(active)setError(messages[kind(e)]);});
    return ()=>{active=false;};
  },[client,role,tenantId,selected,attempt]);
  if(role!=='BUSINESS_OWNER')return <p role="alert">{messages.forbidden}</p>;
  return <section className="owner-catalog owner-journey">
    <header className="catalog-header"><div><p className="catalog-kicker">Customer journey · Staging</p>
      <h1>Booking Form</h1><p>Start with an offering. Each form follows its pricing, resource and availability rules.</p></div>
    </header>
    <section className="catalog-body">
      {error?<div className="catalog-message"><p role="alert">{error}</p>
        <button onClick={reload}>Retry</button> <Link to="/embed">All offerings</Link></div>:
       result==='empty'?<div className="catalog-message">Add an individual offering to start a journey. Group packages are not supported yet.
         {' '}<Link to="/services">Services &amp; Pricing</Link></div>:
       !result||result.service.id!==selected?<p className="catalog-message" role="status">Loading your offering and form…</p>:
       <Composer key={result.service.id} {...props} {...result} reload={reload}
         website={website} openWebsite={openWebsite} choose={service=>select({service})}/>}
    </section>
    <p><Link to="/embed/legacy">Earlier forms</Link></p>
  </section>;
}

type Decision='publish'|'rollback';
type ComposerProps=Props&Loaded&{choose:(id:string)=>void;reload:()=>void;website:boolean;openWebsite:(value:boolean)=>void};
function Composer({client,tenantId,inventory,service,workspace,initial,choose,reload,edits,website,openWebsite}:ComposerProps){
  const key=tenantId+'/'+service.id;
  const [retained]=useState(()=>edits.get(key));
  const stale=!!retained&&(retained.revision!==workspace.revision||retained.inventoryRevision!==workspace.inventoryRevision||
    retained.calendarRevision!==workspace.calendarRevision);
  const [snapshot,setSnapshot]=useState(workspace);
  const [draft,setDraft]=useState(retained?.document??workspace.draft??initial);
  const [editing,edit]=useState(!!retained);
  const [message,announce]=useState(retained&&!stale?'Unsaved changes restored in this tab.':'');
  const [error,fail]=useState(stale?messages.stale:'');
  const [busy,setBusy]=useState('');
  const [locked,lock]=useState(stale);
  const [decision,confirm]=useState<Decision>();
  const [history,selectVersion]=useState(workspace.activeVersionId??'');
  const [validation,setValidation]=useState<JourneyContract>();
  const [preview,show]=useState<{contract:JourneyContract;versionId?:string}>();
  const [issues,setIssues]=useState(snapshot.issues);
  const [size,resize]=useState(1280);
  const notice=useRef<HTMLDivElement>(null),pending=useRef(false);
  const saved=snapshot.draft??initial;
  const dirty=!same(saved,draft);
  const active=snapshot.versions.find(v=>v.versionId===snapshot.activeVersionId);
  const historical=snapshot.versions.find(v=>v.versionId===history);
  const published=active&&same(active.document,snapshot.draft)&&!snapshot.publishedIssues.length;
  const contract=validation??(!editing&&!dirty?active?.contract:undefined);
  const draftValid=JourneyDocument.safeParse(draft);
  const canPublish=!!snapshot.draft&&!dirty&&!published&&!issues.length;
  const unit=inventory.resources.find(r=>r.id===service.resourceId)?.name??
    inventory.categories.find(r=>r.id===service.categoryId)?.name;
  const pickup=service.rental&&inventory.locations.find(l=>l.id===service.locationId);
  const editorHint=locked?'Reload required':issues.length?'Action required':dirty&&!validation?'Awaiting validation':'Validated';
  function clear(){
    fail('');announce('');setValidation(undefined);
  }
  function change(document:JourneyDocument){
    if(same(saved,document))edits.delete(key);
    else edits.set(key,{revision:snapshot.revision,calendarRevision:snapshot.calendarRevision,
      inventoryRevision:snapshot.inventoryRevision,document});
    clear();setIssues(same(saved,document)?snapshot.issues:[]);setDraft(document);
  }
  useEffect(()=>{
    if(!dirty)return;
    function warn(e:BeforeUnloadEvent){e.preventDefault();e.returnValue=true;}
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[dirty]);
  async function perform(action:SaveJourney['action']|'validate'|'preview'){
    if(locked||pending.current)return;
    confirm(undefined);
    clear();
    if(action!=='rollback'&&!draftValid.success){
      fail('Enter a label for every step and check all conditions.');notice.current?.focus();return;
    }
    pending.current=true;
    const submitted=edits.get(key);
    setBusy(action==='save'?'Saving…':action==='publish'?'Publishing…':action==='rollback'?'Restoring version…':'Validating…');
    try{
      if(action==='validate'||action==='preview'){
        const result=await client.validateJourney(tenantId,draft);
        if(result.contract&&(result.contract.inventoryRevision!==snapshot.inventoryRevision||
          result.contract.calendarRevision!==snapshot.calendarRevision||result.contract.timezone!==snapshot.timezone||
          (pickup&&result.contract.steps.find(s=>s.kind==='pickup_location')?.choices[0]?.label!==pickup.name)))
          throw new SettingsError('stale');
        setIssues(result.issues);
        if(result.contract){
          setValidation(result.contract);
          if(action==='preview')show({contract:result.contract});
          else announce('Validation passed.');
        }
        return;
      }
      const base={revision:snapshot.revision,inventoryRevision:snapshot.inventoryRevision,
        calendarRevision:snapshot.calendarRevision,serviceId:service.id,idempotencyKey:crypto.randomUUID()};
      const result=await client.saveJourney(tenantId,action==='save'?{...base,action,document:draft}:
        action==='rollback'?{...base,action,versionId:history}:
          {...base,action,reviewedTimezone:snapshot.timezone,...(pickup?{reviewedPickup:{id:pickup.id,name:pickup.name}}:{})});
      if(result.checkoutOrigin!==snapshot.checkoutOrigin||result.timezone!==snapshot.timezone||!result.draft||
        (snapshot.installationId&&snapshot.installationId!==result.installationId)||
        (action==='save'?result.activeVersionId!==snapshot.activeVersionId:!same(result.draft,snapshot.draft)))
        throw new SettingsError('unknown');
      if(edits.get(key)===submitted)edits.delete(key);
      setSnapshot(result);setDraft(result.draft);setIssues(result.issues);
      selectVersion(result.activeVersionId??'');
      if(action!=='save')edit(false);
      announce(action==='save'?'Draft saved and verified.':action==='publish'?'Journey published and verified.':'Rollback verified.');
    }catch(e){
      const problem=(action==='validate'||action==='preview')&&kind(e)==='unknown'?'dependency':kind(e);
      fail(messages[problem]);
      if(problem!=='invalid'&&problem!=='dependency')lock(true);
    }finally{
      pending.current=false;setBusy('');
      requestAnimationFrame(()=>notice.current?.focus());
    }
  }
  if(website&&active)return <>
    <div className="catalog-heading"><label className="catalog-search">Offering
      <select aria-label="Offering" disabled value={service.id}><option value={service.id}>{service.name}</option></select>
    </label></div>
    <WebsiteAdaptation client={client} journey={snapshot} version={active} reload={reload} close={()=>{openWebsite(false);reload();}}/>
  </>;
  return <>
    <div className="catalog-heading">
      <label className="catalog-search">Offering<select aria-label="Offering" value={service.id}
        disabled={dirty||!!busy} onChange={e=>choose(e.target.value)}>
        {inventory.services.filter(s=>s.mode!=='RESERVATION_GROUP').map(s=>
          <option key={s.id} value={s.id}>{s.name}{s.active?'':' (inactive)'}</option>)}
      </select></label>
      {!editing&&<button onClick={reload} disabled={!!busy}>Refresh</button>}
      <div><span className="catalog-badge">{dirty?'Unsaved changes':snapshot.draft?'Saved draft':'Profile default'}</span>
        <p>Revision {snapshot.revision} · {editorHint}</p></div>
    </div>
    <div ref={notice} tabIndex={-1} className="journey-notice">
      {busy||message?<p role="status">{busy||message}</p>:null}
      {error&&<p role="alert">{error}</p>}
      {!!issues.length&&<div role="alert"><strong>Before publishing</strong><ul>{issues.map(v=><li key={v}>{v}</li>)}</ul>
        <Link to="/services">Services &amp; Pricing</Link> · <Link to="/settings/availability">Availability</Link></div>}
      {locked&&<><p>Reloading replaces any unsaved changes with the latest saved draft.</p>
        <button onClick={()=>{edits.delete(key);reload();}}>Reload journey</button></>}
    </div>
    <fieldset className="journey-controls" disabled={locked||!!busy}>
      {!editing&&<div className="journey-summary">
        <h2>{service.name}</h2>
        <p>{modeNames[service.mode]} · {unit??'Service capacity'}</p>
        <p>{snapshot.timezone}{pickup?' · Pickup at '+pickup.name:''}</p>
        <dl>
          <div><dt>Published version</dt><dd>{active?.versionId??'Not published'}</dd></div>
          <div><dt>Published on</dt><dd>{active?new Date(active.publishedAt).toLocaleString():'—'}</dd></div>
          <div><dt>Form</dt><dd>{draft.steps.length} steps · {published?'Matches publication':active?'Different from publication':'Draft only'}</dd></div>
          <div><dt>Installation</dt><dd>{!active?'No version bound':snapshot.publishedIssues.length?'Update required':
            import.meta.env.VITE_WEBSITE_ADAPTATION_STAGING==='true'?'Version bound · Check website status':'Version bound · Website health unknown'}</dd></div>
        </dl>
        {snapshot.publishedIssues.map(v=><p role="alert" key={v}>{v}</p>)}
        <ol className="journey-flow">{draft.steps.map(s=><li key={s.id}>{s.label}</li>)}</ol>
      </div>}
      {editing&&<JourneyEditor document={draft} service={service} change={change}/>}
      <div className="catalog-tools journey-tools">
        {editing?<><button className="journey-primary" disabled={(!dirty&&!!snapshot.draft)||!draftValid.success}
          onClick={()=>void perform('save')}>Save draft</button>
          <button disabled={!dirty} onClick={()=>change(saved)}>Discard changes</button>
          <button disabled={dirty} onClick={()=>{clear();edit(false);}}>Back to overview</button>
          {!same(initial,draft)&&<button onClick={()=>change(initial)}>Use profile defaults</button>}</>:
          <button className="journey-primary" onClick={()=>{clear();edit(true);}}>Edit Journey</button>}
        <button onClick={()=>void perform('validate')}>Validate</button>
        <button onClick={()=>void perform('preview')}>Preview</button>
        <button disabled={!canPublish} onClick={()=>confirm('publish')}>Publish</button>
      </div>
      {editing&&!draftValid.success&&<p className="catalog-message" role="alert">Enter a label for every step and check the condition values.</p>}
      {!editing&&active&&<div className="catalog-tools journey-tools">
        <button onClick={()=>show({contract:active.contract,versionId:active.versionId})}>View published version</button>
        {import.meta.env.VITE_WEBSITE_ADAPTATION_STAGING==='true'&&
          <button onClick={()=>openWebsite(true)}>Website &amp; installation</button>}
        {!snapshot.publishedIssues.length&&snapshot.installationId&&<a target="_blank" rel="noopener noreferrer"
          href={snapshot.checkoutOrigin+'/journey/installation/'+snapshot.installationId}>Open installation</a>}
        <label>Version history<select aria-label="Version history" value={history} onChange={e=>selectVersion(e.target.value)}>
          {snapshot.versions.map(v=><option value={v.versionId} key={v.versionId}>Revision {v.revision} · {new Date(v.publishedAt).toLocaleString()}{v===active?' (current)':''}</option>)}
        </select></label>
        <button disabled={!historical||history===active.versionId} onClick={()=>confirm('rollback')}>Rollback</button>
      </div>}
    </fieldset>
    {contract&&<details className="journey-code"><summary>Implementation contract · {validation?'Validated form':'Published version'}</summary>
      <pre>{JSON.stringify(contract,null,2)}</pre></details>}
    {decision&&<JourneyDialog title={decision==='publish'?'Publish this form?':'Restore this publication?'} close={()=>confirm(undefined)}>
      <p>{service.name} · Revision {decision==='publish'?snapshot.revision:historical?.revision}</p>
      <p>{snapshot.timezone}{pickup?' · Pickup at '+pickup.name:''}</p>
      <p>New staging sessions will preview this version. The form cannot take bookings or payments. Existing sessions and bookings stay unchanged.</p>
      {decision==='rollback'&&<p>Your current draft will be preserved.</p>}
      <div className="journey-actions"><button onClick={()=>confirm(undefined)}>Cancel</button>
        <button className="journey-primary" onClick={()=>void perform(decision)}>{decision==='publish'?'Confirm publication':'Confirm rollback'}</button></div>
    </JourneyDialog>}
    {preview&&<JourneyDialog title={preview.versionId?'Published version':'Preview'} close={()=>show(undefined)} wide>
      <div className="journey-actions">{([['Mobile',390],['Tablet',768],['Desktop',1280]] as const).map(([name,n])=>
        <button key={name} aria-pressed={size===n} onClick={()=>resize(n)}>{name}</button>)}
        <button onClick={()=>show(undefined)}>Close preview</button>
      </div>
      <div style={{maxWidth:size,margin:'1rem auto 0'}}><JourneySurface {...preview}/></div>
    </JourneyDialog>}
  </>;
}

function JourneyDialog({title,close,children,wide}:{title:string;close:()=>void;children:React.ReactNode;wide?:boolean}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const target=ref.current!;
    target.showModal();
    return ()=>target.close();
  },[]);
  return <dialog className={wide?'journey-dialog is-wide':'journey-dialog'} aria-label={title} onCancel={close} ref={ref}>
    <h2>{title}</h2>{children}
  </dialog>;
}
