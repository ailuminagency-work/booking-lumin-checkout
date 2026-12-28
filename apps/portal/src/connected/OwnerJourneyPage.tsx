import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {Link,useNavigate,useSearchParams} from 'react-router-dom';
import {formatMoney,type InventoryService,type OwnerInventory} from '@lumin/contracts';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {defaultJourney,JourneyDocument,type JourneyContract,type OwnerJourney,type SaveJourney} from '@lumin/workflow';
import {parseJourneyImport} from './JourneyTemplate';
import {JourneyAvailability} from './JourneyAvailability';
import {JourneyPayments} from './JourneyPayments';
import {AppearanceEditor,useJourneyAppearance} from './JourneyAppearanceEditor';
import {linkedCovers} from './OwnerMediaPage';
import {JourneyPhotos} from '@lumin/flow-ui/src/JourneyPresentation';
import {JourneySurface} from '@lumin/flow-ui';
import {configuredStagingCheckoutOrigin} from './stagingCheckoutOrigin';
import {conditionLabel} from './JourneyCanvas';
import {JourneyEditor} from './JourneyEditor';
import {WebsiteAdaptation} from './WebsiteAdaptation';
import {bookingFormPath,inventoryOfferings,selectOffering} from './offering-selection';
import {modeNames} from './InventoryForms';
import './service-catalog.css';
import '@lumin/flow-ui/src/journey-surface.css';
import './owner-journey.css';

// Ephemeral, scoped to a single Portal authentication generation. This never
// changes the saved revision or the document approved by the backend.
export type PendingJourney={revision:number;inventoryRevision:number;calendarRevision:number;document:JourneyDocument};
type Props={client:RuntimeClient['settings'];tenantId:string;role?:string;edits:Map<string,PendingJourney>;serviceId?:string;mediaEnabled?:boolean};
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

// An offering edit can change the protected steps the builder cannot move or add.
// Rebuild those from the shared profile. Preserve the owner's questions verbatim,
// including outdated conditions, so only the owner can change their visibility.
function updatedSteps(initial:JourneyDocument,saved:JourneyDocument){
  const custom=saved.steps.filter(step=>step.kind==='question'||step.kind==='note');
  const steps=initial.steps.map(step=>{
    const prior=saved.steps.find(s=>s.id===step.id&&s.kind===step.kind);
    if(!prior)return step;
    return {...step,label:prior.label,required:step.kind==='phone'?prior.required:step.required};
  });
  const review=steps.findIndex(step=>step.kind==='review');
  if(review<0||steps[review-1]?.kind!=='phone')return;
  steps.splice(review,0,...custom);
  const next=JourneyDocument.safeParse({...saved,steps});
  if(next.success&&!same(next.data,saved))return next.data;
}
const maxJourneyFileSize=64*1024;
function readJourneyFile(file:File):Promise<string>{
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>typeof reader.result==='string'?resolve(reader.result):reject(new Error('Invalid file'));
    reader.onerror=()=>reject(new Error('Unreadable file'));
    reader.onabort=()=>reject(new Error('File read cancelled'));
    reader.readAsText(file);
  });
}

export function OwnerJourneyPage(props:Props){
  const [params,select]=useSearchParams();
  const navigate=useNavigate();
  const [attempt,setAttempt]=useState(0);
  // True only while the composer's Settings tab is showing its own "Earlier forms" link.
  const [settingsLink,showSettingsLink]=useState(false);
  const selected=props.serviceId??params.get('service');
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
      if(inventory.tenantId!==tenantId.toLowerCase())throw new SettingsError('forbidden');
      const service=selectOffering(inventory,selected);
      if(!service){
        if(selected!==null)throw new SettingsError('unsupported');
        setResult('empty');return;
      }
      if(selected===null){select({service:service.id,view:'arrange'},{replace:true});return;}
      const workspace=await client.journey(tenantId,service.id);
      if(workspace.tenantId!==inventory.tenantId||workspace.serviceId!==service.id||
        (workspace.draft&&workspace.draft.serviceId!==service.id))throw new SettingsError('forbidden');
      if(workspace.inventoryRevision!==inventory.revision)throw new SettingsError('stale');
      if(workspace.checkoutOrigin!==configuredStagingCheckoutOrigin)throw new SettingsError('dependency');
      const initial=defaultJourney(service);
      if(active)setResult({inventory,service,workspace,initial});
    })().catch(e=>{if(active)setError(messages[kind(e)]);});
    return ()=>{active=false;};
  },[client,role,tenantId,selected,attempt]);
  if(role!=='BUSINESS_OWNER')return <p role="alert">{messages.forbidden}</p>;
  return <section className="owner-catalog owner-journey">
    {(error||!result||result==='empty'||result.service.id!==selected||result.inventory.tenantId!==tenantId.toLowerCase())&&<JourneyHeading/>}
    <div className="jc-workspace">
      {error?<div className="catalog-message"><p role="alert">{error}</p>
        <button onClick={reload}>Retry</button> <Link to="/services">All offerings</Link></div>:
       result==='empty'?<div className="catalog-message">Add an individual offering to start a journey. Group packages are not supported yet.
         {' '}<Link to="/services">Services</Link></div>:
       !result||result.service.id!==selected||result.inventory.tenantId!==tenantId.toLowerCase()?<p className="catalog-message" role="status">Loading your offering and form…</p>:
       <Composer key={tenantId+'/'+result.service.id} {...props} {...result} reload={reload}
         settingsLink={showSettingsLink} choose={service=>{
           if(props.serviceId){navigate('/services/'+encodeURIComponent(service)+'?tab=journey&service='+encodeURIComponent(service));return;}
           select({service});
         }}/>}
    </div>
    {/* Earlier published forms stay reachable from every state: loading, a failed read, no offering,
        an expired session and every composer view. The Settings tab carries the same link while it is
        open, so exactly one link named "Earlier forms" exists at a time. */}
    {!settingsLink&&<p className="catalog-message"><Link to="/embed/legacy">Earlier forms</Link></p>}
  </section>;
}

// The composer's own "Earlier forms" link, in the Settings tab. It reports while it is on
// screen so the page-level link above steps aside instead of rendering a second one.
function SettingsLegacyLink({shown}:{shown:(value:boolean)=>void}){
  // Layout effect: the page swaps the two links before the browser paints either state.
  useLayoutEffect(()=>{shown(true);return ()=>shown(false);},[shown]);
  return <Link to="/embed/legacy">Earlier forms</Link>;
}

function JourneyHeading({children}:{children?:React.ReactNode}){
  return <header className="jc-header"><div><p className="catalog-kicker">Business / Booking Journey · Staging</p>
    <h1>Booking Journey Composer</h1><p>Design and validate the steps customers see when they book an offering.</p></div>
    {children&&<div className="jc-header-actions">{children}</div>}
  </header>;
}

type Decision='publish'|'rollback';
type ComposerProps=Props&Loaded&{choose:(id:string)=>void;reload:()=>void;
  settingsLink:(shown:boolean)=>void};
function Composer({client,tenantId,mediaEnabled,inventory,service,workspace,initial,choose,reload,edits,settingsLink}:ComposerProps){
  const key=tenantId+'/'+service.id;
  const design=useJourneyAppearance(key);
  // Owner-only preview. The published website keeps its explicitly approved photos.
  const [libraryPhoto,setLibraryPhoto]=useState<{src:string;alt:string}>();
  useEffect(()=>{
    let active=true;
    setLibraryPhoto(undefined);
    if(mediaEnabled)void linkedCovers(client,tenantId,[service.id],()=>active).then(covers=>{
      const photo=covers.get(service.id);
      if(active&&photo)setLibraryPhoto({src:photo.src,alt:photo.alt.slice(0,160)});
    }).catch(()=>{ /* Private media is optional. */ });
    return ()=>{active=false;};
  },[client,mediaEnabled,tenantId,service.id]);
  const previewAppearance=libraryPhoto
    ? {...design.draft,photos:[libraryPhoto,...design.draft.photos].slice(0,4)} : design.draft;
  const [retained]=useState(()=>edits.get(key));
  const stale=!!retained&&(retained.revision!==workspace.revision||retained.inventoryRevision!==workspace.inventoryRevision||
    retained.calendarRevision!==workspace.calendarRevision);
  const [snapshot,setSnapshot]=useState(workspace);
  const [draft,setDraft]=useState(retained?.document??workspace.draft??initial);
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
  const notice=useRef<HTMLDivElement>(null),pending=useRef(false),dialogOpener=useRef<Element|null>(null),mounted=useRef(false);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  const saved=snapshot.draft??initial;
  const dirty=!same(saved,draft);
  const active=snapshot.versions.find(v=>v.versionId===snapshot.activeVersionId);
  const historical=snapshot.versions.find(v=>v.versionId===history);
  const reviewed=decision==='publish'?validation:historical?.contract;
  const published=active&&same(active.document,snapshot.draft)&&!snapshot.publishedIssues.length;
  const contract=validation??(!dirty&&published?active?.contract:undefined);
  const draftValid=JourneyDocument.safeParse(draft);
  const repair=!dirty&&issues.length?updatedSteps(initial,saved):undefined;
  const canPublish=!!snapshot.draft&&!dirty&&!published&&!issues.length;
  const unit=inventory.resources.find(r=>r.id===service.resourceId)?.name??
    inventory.categories.find(r=>r.id===service.categoryId)?.name;
  const pickup=service.rental&&inventory.locations.find(l=>l.id===service.locationId);
  const editorHint=locked?'Reload required':issues.length||!draftValid.success?'Action required':contract?'Validated':'Not checked';
  const publicationState=snapshot.publishedIssues.length?'Update required':published?'Matches saved draft':active?'Different version published':'Not published';
  const fatal=locked&&(error===messages.session||error===messages.forbidden);
  function clear(){
    fail('');announce('');setValidation(undefined);
  }
  function change(document:JourneyDocument){
    if(same(saved,document))edits.delete(key);
    else edits.set(key,{revision:snapshot.revision,calendarRevision:snapshot.calendarRevision,
      inventoryRevision:snapshot.inventoryRevision,document});
    clear();setIssues(same(saved,document)?snapshot.issues:[]);setDraft(document);
  }
  // A freshly created service can request a notes question, but the
  // owner must still approve and save this separate Journey revision.
  const [query,setQuery]=useSearchParams();
  const websiteEnabled=import.meta.env.VITE_WEBSITE_ADAPTATION_STAGING==='true';
  const website=websiteEnabled&&query.get('view')==='website'&&query.get('service')===service.id&&!query.has('notes');
  function openWebsite(open:boolean){
    const next=new URLSearchParams(query);
    next.set('service',service.id);
    if(open)next.set('view','website');else next.delete('view');
    setQuery(next,{replace:true});
  }
  const consumedNotes=useRef(false);
  useEffect(()=>{
    if(consumedNotes.current||query.get('notes')!=='1')return;
    const requested=query.get('service');
    if(requested!==null&&requested!==service.id)return;
    consumedNotes.current=true;
    const clean=new URLSearchParams(query);clean.delete('notes');
    setQuery(clean,{replace:true});
    if(retained||snapshot.draft||snapshot.versions.length||locked||dirty){
      announce('Your existing journey was kept. Add a question in the builder if you need customer notes.');
      return;
    }
    const index=draft.steps.findIndex(step=>step.kind==='review');
    const steps=draft.steps.slice();
    steps.splice(index,0,{kind:'question',id:'custom_'+crypto.randomUUID().replaceAll('-','').slice(0,12),
      label:'Anything else we should know?',condition:null,required:false});
    const next=JourneyDocument.safeParse({...draft,steps});
    if(index<1||draft.steps[index-1]?.kind!=='phone'||!next.success){
      announce('Customer notes could not be added. Review the steps before adding a question.');return;
    }
    change(next.data);
    announce('Customer notes added to this draft. Review the question and save the draft to keep it.');
  },[query,service.id]);
  useEffect(()=>{
    if(!dirty)return;
    function warn(e:BeforeUnloadEvent){e.preventDefault();e.returnValue=true;}
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[dirty]);
  function checkContract(contract:JourneyContract|null){
    if(contract&&(contract.inventoryRevision!==snapshot.inventoryRevision||contract.calendarRevision!==snapshot.calendarRevision||
      contract.timezone!==snapshot.timezone||
      (pickup&&contract.steps.find(s=>s.kind==='pickup_location')?.choices[0]?.label!==pickup.name)))
      throw new SettingsError('stale');
  }
  async function importFile(file:File){
    if(locked||pending.current||dirty)return;
    clear();
    if(file.size>maxJourneyFileSize||!file.name.toLowerCase().endsWith('.json')){
      fail('Choose a journey JSON file, up to 64 KB.');notice.current?.focus();return;
    }
    pending.current=true;setBusy('Checking imported journey…');
    try{
      let parsed:unknown;
      try{parsed=JSON.parse(await readJourneyFile(file));}
      catch{throw new SettingsError('invalid');}
      if(!mounted.current)return;
      const input=parseJourneyImport(parsed,service,saved);
      if(!input.success&&input.reason==='mode'){fail('Choose an offering that matches the example type used for these steps.');return;}
      if(!input.success){fail('This file is not a supported journey document. Export a journey JSON file from the composer first.');return;}
      if(input.data.serviceId!==service.id){fail('This journey belongs to a different offering. Select its original offering before importing.');return;}
      const result=await client.validateJourney(tenantId,input.data);
      if(!mounted.current)return;
      checkContract(result.contract);
      if(!result.contract||result.issues.length){
        fail('Import rejected by journey validation. '+(result.issues.join(' ')||'The server did not return a verified contract.'));
        return;
      }
      change(input.data);
      setValidation(result.contract);
      announce(same(saved,input.data)?'Imported journey matches the current draft. No changes made.':'Imported journey validated. Review it, then Save draft to store your changes.');
    }catch(e){
      if(!mounted.current)return;
      const problem=kind(e);
      fail(problem==='invalid'?'Could not read a valid journey JSON file. Choose a different file.':messages[problem]);
      if(problem==='stale'||problem==='session'||problem==='forbidden')lock(true);
    }finally{
      pending.current=false;
      if(mounted.current){setBusy('');requestAnimationFrame(()=>notice.current?.focus());}
    }
  }
  function exportFile(){
    if(!draftValid.success||locked||pending.current)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(draftValid.data,null,2)+'\n'],{type:'application/json'}));
    const link=window.document.createElement('a');
    link.href=url;link.download='booking-journey-'+service.id+'.json';
    window.document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    announce('Journey JSON prepared for download. No booking or payment data is included.');
  }
  async function perform(action:SaveJourney['action']|'validate'|'preview'|'review'){
    if(locked||pending.current)return;
    confirm(undefined);
    clear();
    if(action!=='rollback'&&!draftValid.success){
      fail('Enter a label for every step and check all conditions.');notice.current?.focus();return;
    }
    const opener=window.document.activeElement;
    let openedDialog=false;
    pending.current=true;
    const submitted=edits.get(key);
    setBusy(action==='save'?'Saving…':action==='publish'?'Publishing…':action==='rollback'?'Restoring version…':'Validating…');
    try{
      if(action==='validate'||action==='preview'||action==='review'){
        const result=await client.validateJourney(tenantId,draft);
        checkContract(result.contract);
        setIssues(result.issues);
        if(result.contract){
          setValidation(result.contract);
          if(action==='preview'){
            openedDialog=true;dialogOpener.current=opener;show({contract:result.contract});
          }else if(action==='review'&&!result.issues.length){
            openedDialog=true;dialogOpener.current=opener;confirm('publish');
          }else if(!result.issues.length)announce('Validation passed.');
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
      announce(action==='save'?'Draft saved and verified.':action==='publish'?'Journey published and verified.':'Rollback verified.');
    }catch(e){
      const problem=(action==='validate'||action==='preview'||action==='review')&&kind(e)==='unknown'?'dependency':kind(e);
      fail(messages[problem]);
      if(problem!=='invalid'&&problem!=='dependency')lock(true);
    }finally{
      pending.current=false;setBusy('');
      if(!openedDialog)requestAnimationFrame(()=>notice.current?.focus());
    }
  }
  function restoreDialogFocus(){
    const opener=dialogOpener.current;
    requestAnimationFrame(()=>{if(opener instanceof HTMLElement&&opener.isConnected)opener.focus();});
  }
  function closeDecision(){confirm(undefined);restoreDialogFocus();}
  function closePreview(){show(undefined);restoreDialogFocus();}
  // The URL selects a view only. Require the same verified publication and clean
  // journey as the button. The website editor owns its own pending photo edits.
  if(website&&active&&!dirty&&!locked&&!busy)return <>
    <JourneyHeading/>
    <div className="catalog-heading"><label className="catalog-search">Offering
      <select aria-label="Offering" disabled value={service.id}><option value={service.id}>{service.name}</option></select>
    </label></div>
    <WebsiteAdaptation design={design} client={client} journey={snapshot} version={active} reload={reload} close={()=>{openWebsite(false);reload();}}/>
  </>;
  const unavailable=locked||!!busy;
  const saveBlocked=unavailable||!draftValid.success||(!dirty&&!!snapshot.draft);
  const publishHint=dirty||!snapshot.draft?'Save the draft before publishing.':published?'This draft is already published.':
    issues.length?'Resolve the listed issues before publishing.':!draftValid.success?'Check the step labels and rules.':'';
  const fileTools=<details className="jc-file-tools"><summary>Import or export journey JSON</summary>
    <p>Import an exported document for this offering or a steps template from a matching example. Templates merge into the saved steps. A full document replaces them in the editor. The server checks its structure before it enters your draft. Save draft is required to store it.</p>
    <p>Add photos in Photos &amp; calendar. The journey JSON contains steps only. Video and document attachments are unavailable.</p>
    <div className="jc-file-actions">
      <label>Import journey JSON<input type="file" aria-label="Import journey JSON" accept=".json,application/json"
        disabled={unavailable||dirty} onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void importFile(file);}}/></label>
      <button type="button" disabled={unavailable||!draftValid.success} onClick={exportFile}>Export journey JSON</button>
    </div>
    {dirty&&<p>Save or discard the current edits before importing another journey.</p>}
  </details>;
  const date=(value:string)=>new Date(value).toLocaleString(undefined,{timeZone:snapshot.timezone});
  const settings=<section className="jc-panel jc-full-panel">
    <h2>Journey settings</h2><p>{service.name} · {modeNames[service.mode]}</p>
    <dl className="jc-settings-data">
      <div><dt>Time zone</dt><dd>{snapshot.timezone}</dd></div>
      <div><dt>Draft revision</dt><dd>{snapshot.revision}</dd></div>
      <div><dt>Inventory revision</dt><dd>{snapshot.inventoryRevision}</dd></div>
      <div><dt>Schedule revision</dt><dd>{snapshot.calendarRevision}</dd></div>
      {unit&&<div><dt>Resource</dt><dd>{unit}</dd></div>}
      {pickup&&<div><dt>Pickup</dt><dd>{pickup.name}</dd></div>}
    </dl>
    <p>Manage authoritative pricing and resources in <Link to="/services">Services</Link> and hours in <Link to="/settings/availability">Availability</Link>.</p>
    <div className="journey-actions"><button type="button" disabled={!dirty} onClick={()=>change(saved)}>Discard changes</button>
      <button type="button" disabled={same(initial,draft)} onClick={()=>change(initial)}>Use profile defaults</button>
      <SettingsLegacyLink shown={settingsLink}/></div>
    {contract&&<details className="journey-code"><summary>Implementation contract · {validation?'Validated form':'Published version'}</summary>
      <pre>{JSON.stringify(contract,null,2)}</pre></details>}
  </section>;
  const versions=<section className="jc-panel jc-full-panel">
    <h2>Version history</h2><p>Published versions are immutable. Restoring a version changes the staging publication, not your draft.</p>
    {!active?<p>No published versions yet.</p>:<>
      <p>Current: revision {active.revision} · {date(active.publishedAt)}</p>
      <p>{!snapshot.installationId?'No installation bound':snapshot.publishedIssues.length?'Installation needs an update':'Version bound · Website health not verified here'}</p>
      <label>Published version<select aria-label="Published version" value={history} onChange={e=>selectVersion(e.target.value)}>
        {snapshot.versions.map(v=><option value={v.versionId} key={v.versionId}>
          Revision {v.revision} · {date(v.publishedAt)}{v===active?' (current)':''}</option>)}
      </select></label>
      <div className="journey-actions">
        {historical&&<button type="button" onClick={e=>{dialogOpener.current=e.currentTarget;show({contract:historical.contract,versionId:historical.versionId});}}>
          View published version</button>}
        <button type="button" disabled={!historical||history===active.versionId||dirty||design.pending}
          onClick={e=>{dialogOpener.current=e.currentTarget;confirm('rollback');}}>Rollback</button>
        {!snapshot.publishedIssues.length&&snapshot.installationId&&<a target="_blank" rel="noopener noreferrer"
          href={snapshot.checkoutOrigin+'/journey/installation/'+snapshot.installationId}>Open installation</a>}
      </div>
      {dirty&&<p>Save or discard your changes before restoring a version or managing the installation.</p>}
    </>}
  </section>;
  return <>
    <JourneyHeading>{!fatal&&<>
      <span className="jc-status" data-tone={dirty?'pending':snapshot.draft?'saved':'neutral'}>
        {dirty?'Unsaved changes':snapshot.draft?'Saved draft':'Profile default'}</span>
      <button type="button" disabled={unavailable||!draftValid.success} onClick={()=>void perform('preview')}>Preview</button>
      <button type="button" disabled={unavailable||!draftValid.success} onClick={()=>void perform('validate')}>Test Journey</button>
      <button type="button" disabled={saveBlocked} onClick={()=>void perform('save')}>Save draft</button>
      <button type="button" className="journey-primary" disabled={unavailable||!canPublish||!draftValid.success||design.pending}
        aria-describedby={publishHint?'jc-publish-hint':undefined} onClick={()=>void perform('review')}>Publish</button>
    </>}</JourneyHeading>
    {!fatal&&<div className="jc-offering jc-panel">
      {/* Keep the explicit name: the Wave 5 browser acceptance finds this control by the exact label "Offering". */}
      <label>Offering<select aria-label="Offering" value={service.id} disabled={dirty||unavailable||design.pending} onChange={e=>choose(e.target.value)}>
        {inventoryOfferings(inventory).map(s=>
          <option key={s.id} value={s.id}>{s.name}{s.active?'':' (inactive)'}</option>)}
      </select></label>
      <div><strong>Revision {snapshot.revision}</strong><p id="jc-publish-hint">
        {!draftValid.success?'Enter a label for every step and check the condition values.':publishHint||'Publishing updates the staging form only.'}</p></div>
      {!dirty&&!unavailable&&!design.pending&&<Link to={bookingFormPath(service.id)}>Booking Form</Link>}
      {active&&websiteEnabled&&
        <button type="button" disabled={dirty||unavailable||design.pending} onClick={()=>openWebsite(true)}>Website &amp; installation</button>}
      <button type="button" disabled={dirty||unavailable||design.pending} onClick={reload}>Refresh</button>
    </div>}
    {!fatal&&<section className="jc-panel" aria-label="Customer outcome">
      <label><input type="checkbox" checked={!!draft.inquiryOnly} disabled={unavailable||!!draft.promotion}
        onChange={event=>{
          const next={...draft};
          if(event.target.checked)next.inquiryOnly=true;
          else delete next.inquiryOnly;
          change(next);
        }}/> Collect quote requests only</label>
      {draft.promotion?<p>Remove the seasonal promotion before switching to requests.</p>:
        draft.inquiryOnly?<p>Guests send contact details, dates, budget and preferences to Leads. Booking steps are kept for switching back. No availability is reserved and no payment is taken. Preview the request, then save and publish to update the website.</p>:
        <p>The reservation journey uses the existing availability and payment requirements.</p>}
    </section>}
    <div ref={notice} tabIndex={-1} className="journey-notice">
      {busy||message?<p role="status">{busy||message}</p>:null}
      {error&&<p role="alert">{error}</p>}
      {!fatal&&!!issues.length&&<div role="alert"><strong>Before publishing</strong><ul>{issues.map(v=><li key={v}>{v}</li>)}</ul>
        {repair&&<div>
          <p>Match the current offering’s steps and remove obsolete fields. Your custom questions, notes and phone requirement stay in the draft.</p>
          <button type="button" disabled={unavailable} onClick={()=>{
            change(repair);
            announce('Required steps updated in the editor. Check your conditions, test the journey and save the draft.');
            notice.current?.focus();
          }}>Update required steps</button>
        </div>}
        <Link to="/services">Services</Link> · <Link to="/settings/availability">Availability</Link></div>}
      {!fatal&&snapshot.publishedIssues.map(v=><p role="alert" key={v}>{v}</p>)}
      {locked&&!fatal&&<><p>Reloading replaces any unsaved changes with the latest saved draft.</p>
        <button type="button" onClick={()=>{edits.delete(key);reload();}}>Reload journey</button></>}
    </div>
    {!fatal&&!locked&&!draft.inquiryOnly&&<JourneyAvailability key={key+'/'+snapshot.revision+'/'+design.appearance.calendar} tenantId={tenantId} design={design.appearance.calendar}
      client={client} service={service} workspace={snapshot} disabled={unavailable}/>}
    {!fatal&&!locked&&<AppearanceEditor model={design} name={service.name}/>}
    {!fatal&&!locked&&!draft.inquiryOnly&&typeof client.journeyPaymentStatus==='function'&&<JourneyPayments client={client} tenant={tenantId}
      serviceId={service.id} editing={dirty||design.pending} disabled={unavailable}/>}
    {!fatal&&<fieldset className="journey-controls" disabled={unavailable} aria-label="Journey workspace">
      <JourneyEditor document={draft} inventory={inventory} service={service} change={change} contract={contract} resource={unit}
        startInComposer={!retained&&!query.has('notes')&&(query.get('view')==='arrange'||(query.get('tab')==='journey'&&!workspace.draft))}
        appearance={libraryPhoto?{...design.appearance,photos:[libraryPhoto,...design.appearance.photos].slice(0,4)}:design.appearance} revision={snapshot.revision} timezone={snapshot.timezone} calendarRevision={snapshot.calendarRevision}
        validate={()=>void perform('validate')} canValidate={draftValid.success} settings={settings} history={versions} fileTools={fileTools}
        validationState={editorHint} publicationState={publicationState}/>
    </fieldset>}
    {decision&&<JourneyDialog title={decision==='publish'?'Publish this form?':'Restore this publication?'} close={closeDecision}>
      <p>{service.name} · Revision {decision==='publish'?snapshot.revision:historical?.revision}</p>
      <p>{snapshot.timezone}{pickup?' · Pickup at '+pickup.name:''}</p>
      <p>New staging sessions will preview this version. The form cannot take bookings or payments. Existing sessions and bookings stay unchanged.</p>
      {reviewed?.inquiryOnly&&<p>Quote requests only · The enabled website sends requests to Leads. No booking, reservation or payment is created.</p>}
      {reviewed?.promotion&&<p>Seasonal promotion · {reviewed.promotion.enabled?'Enabled':'Disabled'} · {reviewed.promotion.kind==='fixed'?
        formatMoney({amount:reviewed.promotion.value,currency:reviewed.promotion.currency},'en-US','code')+' off per booking':
        reviewed.promotion.value/100+'% off the tour fare'} · Departures from {reviewed.promotion.startsOn} through {reviewed.promotion.endsOn}.</p>}
      {active&&import.meta.env.VITE_WEBSITE_ADAPTATION_STAGING==='true'&&
        <p><strong>Check your website installation.</strong> Switching versions can stop an existing website form from loading.
          After confirming, open Website &amp; installation and follow any update instructions.</p>}
      {decision==='rollback'&&<p>Your current draft will be preserved.</p>}
      {decision==='publish'&&validation&&!validation.inquiryOnly&&<section className="jc-publication-review">
        <h3 id="jc-reviewed-steps">Validated steps</h3>
        <ol aria-labelledby="jc-reviewed-steps">{validation.steps.map(step=><li key={step.id}>
          <strong>{step.label}</strong>
          <small>{step.condition?`Shown when: ${conditionLabel(step.condition)}`:'Always shown'}</small>
        </li>)}</ol>
      </section>}
      <div className="journey-actions"><button onClick={closeDecision}>Cancel</button>
        <button className="journey-primary" onClick={()=>void perform(decision)}>{decision==='publish'?'Confirm publication':'Confirm rollback'}</button></div>
    </JourneyDialog>}
    {preview&&<JourneyDialog title={preview.versionId?'Published version':'Preview'} close={closePreview} wide>
      <div className="journey-actions">{([['Mobile',390],['Tablet',768],['Desktop',1280]] as const).map(([name,n])=>
        <button key={name} aria-pressed={size===n} onClick={()=>resize(n)}>{name}</button>)}
        <button onClick={closePreview}>Close preview</button>
      </div>
      <div style={{maxWidth:size,margin:'1rem auto 0'}}><div className="adapted-journey journey-design-preview">
        {!preview.versionId&&libraryPhoto&&<small>Private Media cover · owner preview only</small>}
        <JourneyPhotos appearance={preview.versionId?design.draft:previewAppearance} name={service.name}/>
        <JourneySurface {...preview} calendar={design.draft.calendar}/></div></div>
    </JourneyDialog>}
  </>;
}

function JourneyDialog({title,close,children,wide}:{title:string;close:()=>void;children:React.ReactNode;wide?:boolean}){
  const ref=useRef<HTMLDialogElement>(null),heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    const target=ref.current!;
    target.showModal();
    heading.current?.focus();
    target.scrollTop=0;
    return ()=>target.close();
  },[]);
  return <dialog className={wide?'journey-dialog is-wide':'journey-dialog'} aria-label={title} onCancel={close} ref={ref}>
    <h2 tabIndex={-1} ref={heading}>{title}</h2>{children}
  </dialog>;
}
