import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Link,NavLink,useLocation,useNavigate,useSearchParams} from 'react-router-dom';
import {BusinessTypeLabels,formatMoney,inventoryMatches,inventoryScopeError,SaveOwnerInventory,type OwnerInventory,type InventoryService,
  type InventoryResource,type InventoryCategory} from '@lumin/contracts';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {InventoryForm,modeNames,ServiceReadiness,type EditTarget} from './InventoryForms';
import {bookingFormPath} from './offering-selection';
import './service-catalog.css';
import './inventory.css';
import {linkedCovers,validateLibrary} from './OwnerMediaPage';
import {readServiceCovers,saveServiceCover} from './JourneyAppearanceEditor';
import {ConnectedServiceScheduling} from './ConnectedServiceScheduling';
import {OwnerJourneyPage,type PendingJourney} from './OwnerJourneyPage';
import './catalog-links.css';

type JourneyClient=Pick<RuntimeClient['settings'],'inventory'|'journey'|'saveJourney'|'validateJourney'|'media'|'mediaContent'>;
type CatalogProps={client:Pick<RuntimeClient['settings'],'inventory'|'saveInventory'> & Partial<Pick<RuntimeClient['settings'],'calendar'|'saveCalendar'|'journey'|'saveJourney'|'validateJourney'|'media'|'mediaContent'|'saveMedia'>>;tenantId:string;journeyEnabled?:boolean;calendarEnabled?:boolean;mediaEnabled?:boolean;journeyEdits?:Map<string,PendingJourney>;legacy:(ids:Set<string>)=>ReactNode};
type Cover={src:string;alt:string;linked?:boolean};
type MediaTarget={editorId:string|null;expectedAssetId:string|null;priorIds:Set<string>};
type PhotoRetry={cover:Cover;notes:boolean;media?:MediaTarget;receiptId?:string;conflict?:boolean};

// The service save has already been verified. A missing upload response
// permits only a read of the link and exact bytes, never another POST.
async function checkBusinessCover(client:CatalogProps['client'],tenant:string,id:string,photo:PhotoRetry,current:()=>boolean){
  if(!client.media||!client.mediaContent||!photo.media||!current())throw new SettingsError('unknown');
  const library=await client.media(tenant);
  validateLibrary(library,tenant);
  const assetId=library.covers?.find(c=>c.serviceId===id)?.assetId;
  const asset=library.assets.find(a=>a.id===assetId);
  if(!asset||photo.media.priorIds.has(asset.id)||(photo.receiptId&&photo.receiptId!==asset.id)||
     asset.altText!==(photo.cover.alt.trim()||null)||!current())throw new SettingsError('unknown');
  const content=await client.mediaContent(tenant,asset.id);
  if(content.tenantId!==tenant||content.assetId!==asset.id||content.mimeType!==asset.mimeType||
     'data:'+content.mimeType+';base64,'+content.contentBase64!==photo.cover.src||
     atob(content.contentBase64).length!==asset.bytes)throw new SettingsError('unknown');
}

async function uploadBusinessCover(client:CatalogProps['client'],tenant:string,id:string,photo:PhotoRetry,current:()=>boolean){
  if(!client.saveMedia||!photo.media||!current())throw new SettingsError('unsupported');
  const {expectedAssetId}=photo.media;
  const [header,contentBase64]=photo.cover.src.split(',');
  if(!contentBase64||!header||!['data:image/webp;base64','data:image/jpeg;base64'].includes(header))throw new SettingsError('invalid');
  try{
    const receipt=await client.saveMedia(tenant,{action:'upload',mimeType:header.slice(5,-7),contentBase64,
      altText:photo.cover.alt.trim()||null,cover:{serviceId:id,expectedAssetId}});
    validateLibrary(receipt,tenant);
    photo.receiptId=receipt.covers?.find(c=>c.serviceId===id)?.assetId;
    if(!photo.receiptId)throw new SettingsError('dependency');
  }catch(error){
    if(error instanceof SettingsError&&error.kind!=='unknown')throw error;
  }
  await checkBusinessCover(client,tenant,id,photo,current);
}
const journeyPath=(id:string,notes=false)=>'/services/'+encodeURIComponent(id)+'?tab=journey'+(notes?'&notes=1&service='+encodeURIComponent(id):'');
const journeyClient=(client:CatalogProps['client']):client is CatalogProps['client']&JourneyClient=>
  typeof client.journey==='function'&&typeof client.saveJourney==='function'&&typeof client.validateJourney==='function';
function searchEntries(search:string){
  const params=new URLSearchParams(search.startsWith('?')?search.slice(1):search);
  params.delete('notes');
  return [...params.entries()].sort((left,right)=>left[0].localeCompare(right[0])||left[1].localeCompare(right[1])).map(pair=>pair.join('=')).join('&');
}
function notesQueryOnly(before:string,after:string){
  const previous=new URLSearchParams(before.startsWith('?')?before.slice(1):before);
  const next=new URLSearchParams(after.startsWith('?')?after.slice(1):after);
  return previous.get('notes')==='1'&&!next.has('notes')&&searchEntries(before)===searchEntries(after);
}
type Item=InventoryService|InventoryResource|InventoryCategory;
type Failure={message:string;reload?:boolean};
const failed=(e:unknown):Failure=>{
  const kind=e instanceof SettingsError?e.kind:'dependency';
  return {reload:kind!=='invalid',message:{
    invalid:'Check the fields, resource requirements and location. The catalog rejected this change.',
    stale:'The catalog changed or this item has a conflicting commitment. Reload before editing again.',
    forbidden:'Only a business owner with current access can manage this catalog.',
    session:'Your session has expired. Sign in again to review your catalog.',
    unknown:'The change could not be verified. Reload the catalog and check the record before trying again.',
    dependency:'The catalog could not be loaded. Check your connection and retry.',
    unsupported:'Catalog management is unavailable for this business.',
  }[kind]};
};
function locationName(data:OwnerInventory,id:string|null){
  const loc=data.locations.find(l=>l.id===id);
  return loc?loc.name+(loc.active?'':' (inactive)'):'No fixed location';
}
function resourceName(data:OwnerInventory,s:InventoryService){
  const resource=data.resources.find(r=>r.id===s.resourceId),category=data.categories.find(c=>c.id===s.categoryId);
  if(resource)return resource.name+(!resource.active?' (inactive)':resource.maintenance?' (maintenance)':'');
  if(category)return category.name+(!category.active?' (inactive)':!data.resources.some(r=>r.categoryId===category.id&&r.active&&!r.maintenance)?' (no eligible units)':' · category');
  return 'No required resource';
}
function Summary({data,item,detail=false}:{data:OwnerInventory;item:Item;detail?:boolean}){
  const money=(amount:number)=>formatMoney({amount,currency:data.currency});
  if('questions' in item){
    const s=item;
    return <>
      <p>{modeNames[s.mode]}{s.mode!=='RESERVATION_GROUP'&&<> · {money(s.price)} {data.currency}
        {s.rental?' per '+s.rental.periodMinutes+' min':s.mode==='SCHEDULED_CAPACITY'?' per guest':s.mode==='EXCLUSIVE_RESOURCE_SLOT'?' per reservation':' base'}
        {!s.rental&&' · '+s.durationMinutes+' min'}</>}</p>
      {detail&&s.resourceId&&<Link to={'/services/resources/'+s.resourceId}>View assigned resource</Link>}
      {s.mode!=='RESERVATION_GROUP'&&<p>{resourceName(data,s)} · {locationName(data,s.locationId)}
        {s.detailing&&' · '+s.detailing.serviceMode+(s.detailing.serviceArea?' · '+s.detailing.serviceArea:'')}</p>}
      {detail&&<>
        <p>{s.description}</p>
        {s.mode==='RESERVATION_GROUP'?<p>This package outline cannot be activated.</p>:<>
          {s.rental&&<p>{s.rental.minPeriods}–{s.rental.maxPeriods} periods · Deposit {money(s.rental.depositAmount)}</p>}
          {(s.mode==='SCHEDULED_CAPACITY'||s.mode==='EXCLUSIVE_RESOURCE_SLOT')&&<p>Guest limit {s.capacity}</p>}
          {!!s.turnaroundMinutes&&<p>Turnaround {s.turnaroundMinutes} min</p>}
          <p>Tax {s.taxRateBp/100}%</p>
          {s.detailing&&<><h3>Vehicle types</h3><p>{s.detailing.vehicles.map(v=>v.label+' ('+v.multiplierBp/100+'%)').join(' · ')}</p>
            {s.detailing.serviceMode!=='Shop'&&<p>Mobile surcharge {money(s.detailing.mobileSurcharge)}</p>}</>}
          {!!s.addons.length&&<><h3>Add-ons</h3>{s.addons.map(a=><p key={a.id}>{a.name} · {money(a.price)}</p>)}</>}
          {!!s.questions.length&&<><h3>Questions</h3>{s.questions.map(q=><p key={q.id}>{q.prompt} · {q.required?'Required':'Optional'} · {
            q.kind==='quantity'?q.minQty+'–'+q.maxQty+' at '+money(q.unitPrice)+' each':
              (q.kind==='single_choice'?'Choose one':'Choose multiple')+' · '+q.choices.map(c=>c.label+' (+'+money(c.priceDelta)+')').join(', ')}</p>)}</>}
        </>}
      </>}
    </>;
  }
  if('kind' in item){
    const linked=data.services.filter(s=>s.resourceId===item.id||item.categoryId&&s.categoryId===item.categoryId);
    return <>
      <p>{item.kind} · {item.mode==='exclusive'?'Exclusive':'Shared capacity '+item.capacity} · {locationName(data,item.locationId)}
        {item.categoryId&&' · '+data.categories.find(c=>c.id===item.categoryId)?.name}</p>
      {item.maintenance&&<p><strong>Under maintenance</strong> · excluded from new allocation</p>}
      {item.vehicle&&<p>{item.vehicle.year} {item.vehicle.make} {item.vehicle.model} · {item.vehicle.plate} · {item.vehicle.odometer} km</p>}
      {!!linked.length&&<p>Assigned to {linked.map(s=>s.name).join(', ')}</p>}
    </>;
  }
  const members=data.resources.filter(r=>r.categoryId===item.id);
  return <><p>{item.description}</p><p>{members.length?<>Members · {members.map(r=><Link key={r.id} to={'/services/resources/'+r.id}>{r.name} </Link>)}</>:'No members yet'}</p></>;
}
function State({item}:{item:Item}){
  if('maintenance' in item&&item.active&&item.maintenance)return <span className="catalog-badge is-maintenance">Maintenance</span>;
  return <span className={'catalog-badge'+(item.active?' is-active':'')}>{item.active?'Active':'Inactive'}</span>;
}
const targetFor=(item:Item):EditTarget=>'questions' in item?{action:'service',item}:'kind' in item?{action:'resource',item}:{action:'category',item};

function LinkedOfferings({resource,data,save,locked}:{
  resource:InventoryResource;data:OwnerInventory;save:(change:unknown)=>Promise<void>;locked:boolean;
}){
  const [choice,setChoice]=useState('');
  const linked=data.services.filter(s=>s.resourceId===resource.id||!!resource.categoryId&&s.categoryId===resource.categoryId);
  // Existing assignments can be changed in the offering editor.
  const options=data.services.filter(s=>{
    if(s.resourceId||s.categoryId||s.mode==='RESERVATION_GROUP')return false;
    const request=SaveOwnerInventory.safeParse({action:'service',revision:data.revision,idempotencyKey:s.id,
      service:{...s,resourceId:resource.id}});
    return request.success&&!inventoryScopeError(data,request.data);
  });
  const selected=options.find(s=>s.id===choice);
  return <section className="inventory-detail"><h2>Linked offerings</h2>
    {linked.length?<ul>{linked.map(s=><li key={s.id}>
      <Link to={'/services/'+s.id}>{s.name}</Link>{s.resourceId!==resource.id?' · linked by category':''}
      {' · '}<Link to={'/services/'+s.id+'/edit'}>Edit requirement</Link>
    </li>)}</ul>:<p>No offerings currently reference this resource or its category.</p>}
    {options.length?<form onSubmit={e=>{
      e.preventDefault();
      if(selected&&!locked)void save({action:'service',service:{...selected,resourceId:resource.id}});
    }}>
      <label>Eligible offering<select disabled={locked} value={choice} onChange={e=>setChoice(e.target.value)} required>
        <option value="">Choose an offering</option>
        {options.map(s=><option key={s.id} value={s.id}>{s.name}{!s.active?' (inactive)':''}</option>)}
      </select></label>
      {selected&&<p>{selected.name} will require {resource.name} for future bookings.</p>}
      <button type="submit" disabled={!selected||locked}>Link offering</button>
    </form>:<p>{!resource.active||resource.maintenance?'This resource is unavailable for new assignments.':
      'No unassigned offering meets the resource requirements.'}</p>}
    <p><Link to="/services/new">Create an offering</Link> · <Link to="/services">Review offerings</Link></p>
  </section>;
}

export function OwnerInventoryPage(props:CatalogProps & {role?:string}){
  if(props.role!=='BUSINESS_OWNER')return <section><h1>Services</h1><p role="alert">Only a business owner can manage this catalog.</p></section>;
  return <Catalog key={props.tenantId} {...props}/>;
}

function Catalog({tenantId,client,legacy,journeyEnabled=false,calendarEnabled=false,mediaEnabled=false,journeyEdits,role}:CatalogProps & {role?:string}){
  const [data,setData]=useState<OwnerInventory>();
  const [failure,setFailure]=useState<Failure>();
  const [edit,setEdit]=useState<EditTarget>();
  const [saved,setSaved]=useState('');
  const [covers,setCovers]=useState<Map<string,Cover>>(()=>new Map());
  const [mediaTarget,setMediaTarget]=useState<MediaTarget>();
  const [retries,setRetries]=useState<Map<string,PhotoRetry>>(()=>new Map());
  const [retrying,setRetrying]=useState('');
  const [saving,setSaving]=useState(false);
  const [query,setQuery]=useState(''),[filter,setFilter]=useState('all');
  const [serial,setSerial]=useState(0);
  const busy=useRef(false),mounted=useRef(false),notice=useRef<HTMLDivElement>(null);
  const location=useLocation(),navigate=useNavigate();
  const [params]=useSearchParams();
  const path=location.pathname.replace(/\/+$/,'');
  const currentPath=useRef(path);
  currentPath.current=path;
  // A new address takes effect a moment after navigate(). Until then the edit
  // address must not open its form again, or it flashes up after a save or cancel.
  const leaving=useRef('');
  const resources=path==='/services/resources',categories=path==='/services/categories',creating=path==='/services/new';
  const list=path==='/services'||resources||categories;
  const editingService=path.startsWith('/services/')&&path.endsWith('/edit')&&!path.startsWith('/services/resources');
  const detailId=editingService?path.slice('/services/'.length,-'/edit'.length):path.startsWith('/services/')&&path!=='/services/new'&&!path.startsWith('/services/resources')&&path!=='/services/categories'?path.slice('/services/'.length):'';
  const detail=data?.services.find(s=>s.id===detailId);
  const journeyTab=!!detail&&detail.mode!=='RESERVATION_GROUP'&&params.get('tab')==='journey';
  const previewTab=!!detail&&!journeyTab&&params.get('preview')==='1';
  const [quickAccessId,setQuickAccessId]=useState('');
  const resourcePath=path.startsWith('/services/resources/');
  const resourceDetail=data?.resources.find(r=>path==='/services/resources/'+r.id);
  const title=resources?'Resources':categories?'Categories':'Offerings';
  const editorId=creating?null:edit?.action==='service'?edit.item?.id:undefined;
  const businessMedia=mediaEnabled&&editorId!==undefined&&mediaTarget?.editorId===editorId?mediaTarget:undefined;
  useEffect(()=>{
    setMediaTarget(undefined);
    if(!mediaEnabled||editorId===undefined||!client.media||!client.saveMedia||!client.mediaContent)return;
    let active=true;
    // Establish the comparison before the owner's choice. An unavailable
    // Media library must not turn an unknown cover into an empty one.
    void client.media(tenantId).then(library=>{
      validateLibrary(library,tenantId);
      if(active&&library.covers)setMediaTarget({editorId,priorIds:new Set(library.assets.map(asset=>asset.id)),
        expectedAssetId:library.covers.find(c=>c.serviceId===editorId)?.assetId??null});
    }).catch(()=>{/* Local gallery saving is independent of Media. */});
    return ()=>{active=false;};
  },[client,tenantId,mediaEnabled,editorId]);
  const reset=()=>{setEdit(undefined);setSaved('');setFailure(undefined);setQuery('');setFilter('all');};
  useEffect(()=>{
    let active=true;
    mounted.current=true;
    void client.inventory(tenantId).then(value=>{
      if(!active)return;
      if(value.tenantId!==tenantId){setFailure(failed(new SettingsError('forbidden')));return;}
      setData(value);
    },e=>{if(active)setFailure(failed(e));});
    return ()=>{active=false;mounted.current=false;};
  },[client,tenantId,serial]);
  useEffect(()=>{
    leaving.current='';
    setEdit(undefined);setQuery('');setFilter('all');
    setSaved(previous=>previous===path?previous:'');
    setFailure(previous=>previous?.reload?previous:undefined);
    if(!creating)document.querySelector<HTMLElement>('.owner-inventory h1')?.focus();
  },[path]);
  const previousSearch=useRef(location.search);
  useEffect(()=>{
    const before=previousSearch.current;
    previousSearch.current=location.search;
    if(before===location.search||notesQueryOnly(before,location.search))return;
    setEdit(undefined);
  },[location.search]);
  useEffect(()=>{if(edit)document.querySelector<HTMLElement>('.owner-inventory input[name=name]')?.focus();},[edit,data]);
  useEffect(()=>{
    if(!editingService||!detail||edit||leaving.current===path)return;
    setEdit({action:'service',item:detail});
  },[editingService,detail,edit,path]);
  useEffect(()=>{
    if(params.get('section')!=='scheduling'||!detail)return;
    document.getElementById('service-scheduling')?.scrollIntoView?.({block:'start'});
  },[params,detail]);
  useEffect(()=>{
    if(!data||failure?.reload||creating||edit||resources||categories||resourcePath)return;
    const ids=detail?[detail.id]:data.services.map(service=>service.id);
    if(!ids.length)return;
    let active=true;
    // Missing/blocked local storage does not invalidate a server catalog.
    void Promise.all([
      readServiceCovers(tenantId,ids).catch(()=>new Map<string,Cover>()),
      mediaEnabled ? linkedCovers(client,tenantId,ids,()=>active) : new Map<string,Cover>(),
    ]).then(([local,shared])=>{if(active)setCovers(new Map([...local,...shared]));},()=>{
      if(active)setCovers(new Map());
    });
    return ()=>{active=false;};
  },[client,mediaEnabled,tenantId,data,detail,creating,edit,resources,categories,resourcePath,failure?.reload,retrying]);
  useEffect(()=>{if(failure||saved)notice.current?.focus();},[failure,saved]);
  function reload(){
    reset();setData(undefined);setSerial(v=>v+1);
    if(creating)navigate('/services',{replace:true});
  }
  function start(target:EditTarget){
    reset();setEdit(target);
  }
  function leave(to:string,replace:boolean){
    leaving.current=path;navigate(to,{replace});
  }
  async function save(change:unknown,cover?:Cover,notes=false,shareCover=false){
    if(!data||busy.current||failure?.reload)return;
    setSaved('');
    const body=SaveOwnerInventory.safeParse({...change as object,revision:data.revision,idempotencyKey:crypto.randomUUID()});
    if(!body.success){
      const issue=body.error.issues[0];
      setFailure({message:issue?.code==='custom'?issue.message:'Check the names, amounts and number ranges. Enter all required values.'});
      return;
    }
    const request=body.data;
    if(shareCover&&(!cover||request.action!=='service'||!businessMedia||businessMedia.editorId!==request.service.id)){
      setFailure({message:'Review the image and Media connection before saving.'});return;
    }
    const problem=inventoryScopeError(data,request);
    if(problem){setFailure({message:problem});return;}
    setFailure(undefined);busy.current=true;setSaving(true);
    try{
      const next=await client.saveInventory(tenantId,request);
      if(!mounted.current)return;
      const prior=request.action==='service'?request.service:request.action==='category'?request.category:request.resource;
      const id=next.lastObjectId;
      if(!id||next.tenantId!==tenantId||next.currency!==data.currency||next.businessType!==data.businessType||
          !inventoryMatches(next,request)||
          (!prior.id&&[...data.services,...data.resources,...data.categories].some(item=>item.id===id)))
        throw new SettingsError('unknown');
      const newService=creating&&request.action==='service'&&!request.service.id;
      const savedService=request.action==='service'&&!!id;
      const prepareNotes=!!(newService&&notes&&journeyEnabled&&request.action==='service'&&request.service.mode!=='RESERVATION_GROUP');
      let photoFailed=false;
      if(savedService&&cover){
        const photo:PhotoRetry={cover,notes:prepareNotes,media:shareCover?businessMedia:undefined};
        try{
          if(shareCover)await uploadBusinessCover(client,tenantId,id,photo,()=>mounted.current);
          else await saveServiceCover(tenantId,id,cover);
        }catch(error){
          photoFailed=true;
          photo.conflict=error instanceof SettingsError&&error.kind==='stale';
        }
        if(!mounted.current)return;
        setRetries(previous=>{
          const updated=new Map(previous);
          if(photoFailed)updated.set(id,photo);else updated.delete(id);
          return updated;
        });
      }
      setData(next);reset();
      if(currentPath.current===path){
        if(prepareNotes&&!photoFailed){navigate(journeyPath(id,true),{replace:true});return;}
        const destination=request.action==='service'&&(creating||path.endsWith('/edit')||edit)?'/services/'+id:path;
        setSaved(destination);
        if(destination!==path)leave(destination,creating);
      }
    }catch(e){
      if(mounted.current)setFailure(failed(e));
    }
    finally{busy.current=false;if(mounted.current)setSaving(false);}
  }
  async function retryPhoto(id:string,retry:PhotoRetry){
    if(busy.current||!data?.services.some(service=>service.id===id))return;
    busy.current=true;setRetrying(id);
    try{
      if(retry.media)await checkBusinessCover(client,tenantId,id,retry,()=>mounted.current);
      else await saveServiceCover(tenantId,id,retry.cover);
      if(!mounted.current)return;
      setRetries(previous=>{const next=new Map(previous);next.delete(id);return next;});
      setCovers(previous=>new Map(previous).set(id,retry.media?{...retry.cover,linked:true}:retry.cover));
      if(retry.notes&&journeyEnabled&&currentPath.current===path)navigate(journeyPath(id,true));
    }catch{
      if(mounted.current)notice.current?.focus();
    }finally{busy.current=false;if(mounted.current)setRetrying('');}
  }
  const locked=saving||!!retrying;
  function journey(service:InventoryService){
    if(!journeyEnabled||service.mode==='RESERVATION_GROUP')return null;
    return <Link className="catalog-journey-link" to={journeyPath(service.id,retries.get(service.id)?.notes)}
      aria-disabled={locked} onClick={e=>{if(locked)e.preventDefault();}}>Booking Journey</Link>;
  }
  function thumbnail(service:InventoryService){
    const cover=covers.get(service.id);
    return cover?<img className="catalog-cover" src={cover.src} alt={cover.alt||service.name} loading="lazy"/>:null;
  }
  const action=(item:Item)=>'questions' in item&&item.mode==='RESERVATION_GROUP'?null:
    <button type="button" className={item.active?'inventory-deactivate':undefined} disabled={locked} onClick={()=>{const {action}=targetFor(item);void save({action,[action]:{...item,active:!item.active}});}}>
      {item.active?'Deactivate':'Activate'}
    </button>;
  const items:Item[]=!data?[]:resources?data.resources:categories?data.categories:data.services;
  const found=items.filter(s=>(filter==='all'||s.active===(filter==='active'))&&s.name.toLowerCase().includes(query.trim().toLowerCase()));
  const editor:EditTarget|undefined=creating?{action:'service'}:previewTab||journeyTab?undefined:edit;
  return <section className="owner-catalog owner-inventory">
    <header className="catalog-header"><div><p className="catalog-kicker">Business catalog</p>
      <h1 tabIndex={-1}>{detail?.name??resourceDetail?.name??(creating?'New offering':resourcePath?'Resource detail':resources?'Resources':categories?'Categories':'Services')}</h1>
      <p>{data?BusinessTypeLabels[data.businessType]+'. ':''}Catalog activation is separate from scheduling and publication.</p>
    </div></header>
    <section className="catalog-body">
      {!failure?.reload&&<nav className="catalog-heading" aria-label="Catalog sections">
        {(['Offerings','Resources','Categories'] as const).map(n=><NavLink end={n!=='Resources'} key={n}
          to={n==='Offerings'?'/services':'/services/'+n.toLowerCase()}
          aria-disabled={locked} onClick={e=>{if(locked)e.preventDefault();else reset();}}>{n}</NavLink>)}
      </nav>}
      <div tabIndex={-1} ref={notice}>
        {failure?<div className="catalog-message" role="alert"><p>{failure.message}</p>
          {failure.reload&&<button onClick={reload}>{data?'Reload catalog':'Retry'}</button>}</div>:
          saved===path?<p className="catalog-message" role="status">
            {detail&&retries.has(detail.id)?'Service saved and verified. Cover still needs attention.':'Saved and verified.'}
          </p>:
          !data||saving?<p role="status" className="catalog-message">{saving?'Saving and verifying…':'Loading catalog…'}</p>:null}
        {data&&!failure?.reload&&!editor&&data.services.map(service=>{
          const retry=retries.get(service.id);
          if(!retry||!(detail?.id===service.id||path==='/services'))return null;
          return <div key={service.id} role="alert" className="catalog-message catalog-cover-retry">
            {retry.media?<><p>{service.name} is saved. {retry.conflict?
              'Another edit changed the business cover. Your image did not replace it.':
              'The business cover could not be verified. Check Media before uploading another image.'}</p>
              {!retry.conflict&&<button type="button" disabled={locked} onClick={()=>void retryPhoto(service.id,retry)}>
                {retrying===service.id?'Checking Media…':'Check Media again'}</button>}
              <Link to="/media">Review Media</Link>
            </>:<><p>{service.name} is saved. Its cover could not be saved in this browser.
              Check browser storage and available photo space, then retry the photo.
              {retry.notes&&' Open Booking Journey to finish adding customer notes.'}</p>
            <button type="button" disabled={locked} onClick={()=>void retryPhoto(service.id,retry)}>
              {retrying===service.id?'Retrying photo…':'Retry photo'}
            </button></>}
          </div>;
        })}
      </div>
      {data&&!failure?.reload&&(editor?<InventoryForm key={path+editor.action} target={editor} data={data} busy={saving} businessMedia={businessMedia}
        journeyEnabled={journeyEnabled} save={save} cancel={()=>{reset();if(creating)navigate('/services',{replace:true});else if(editingService&&detailId)leave('/services/'+detailId,true);}}/>:
        list?<><div className="catalog-heading"><h2>{title} <span className="catalog-count" aria-hidden="true">{found.length}</span></h2>
          <span className="visually-hidden" role="status">{found.length} of {items.length} {title.toLowerCase()}</span>
          <button type="button" className="inventory-primary" disabled={locked} onClick={()=>{
            if(resources||categories)start({action:resources?'resource':'category'});
            else{reset();navigate('/services/new');}
          }}>{resources?'Add resource':categories?'Add category':'Add service'}</button>
        </div>
        <div className="catalog-tools">
          <label className="catalog-search">Search catalog<input type="search" value={query} onChange={e=>setQuery(e.target.value)}/></label>
          <label className="catalog-filter">Status<select value={filter} onChange={e=>setFilter(e.target.value)}>
            <option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option>
          </select></label>
        </div>
        {!found.length&&<p role="status" className="catalog-message">{items.length?'Nothing matches these filters.':'No '+title.toLowerCase()+' yet.'}</p>}
        <div className="inventory-results">{found.map(item=><article key={item.id} className="inventory-row">
          <div className="catalog-item-overview">{'questions' in item&&thumbnail(item)}
            <div><State item={item}/><h3>{'questions' in item?<Link to={'/services/'+item.id}>{item.name}</Link>:'kind' in item?<Link to={'/services/resources/'+item.id}>{item.name}</Link>:item.name}</h3><Summary data={data} item={item}/></div>
          </div>
          <div className="inventory-actions">{'questions' in item?
            <><button disabled={locked} onClick={()=>{reset();navigate('/services/'+item.id);}}>Open details</button>
              <button type="button" disabled={locked} aria-expanded={quickAccessId===item.id} onClick={()=>setQuickAccessId(current=>current===item.id?'':item.id)}>Quick access</button>
              {journey(item)}</>:
            <>{'kind' in item&&<button disabled={locked} onClick={()=>{reset();navigate('/services/resources/'+item.id);}}>Open details</button>}
              <button disabled={locked} onClick={()=>start(targetFor(item))}>Edit</button></>}{action(item)}</div>
          {'questions' in item&&quickAccessId===item.id?<nav className="inventory-quick-access" aria-label={item.name+' quick access'}>
            <Link to={'/services/'+item.id+'/edit'}>Details</Link>
            <Link to={'/services/'+item.id+'/edit'}>Pricing & options</Link>
            {item.mode!=='RESERVATION_GROUP'?<Link to={'/services/'+item.id+'?section=scheduling'}>Scheduling</Link>:null}
            {journeyEnabled&&item.mode!=='RESERVATION_GROUP'?<Link to={journeyPath(item.id)}>Booking Journey</Link>:null}
            <Link to={'/services/'+item.id+'?preview=1'}>Preview</Link>
          </nav>:null}
        </article>)}</div></>:resourcePath?<div className="inventory-detail-view">
          <Link to="/services/resources" onClick={reset}>Back to resources</Link>
          {resourceDetail?<><div className="catalog-heading"><State item={resourceDetail}/><div className="inventory-actions">
            <button className="inventory-primary" disabled={locked} onClick={()=>start({action:'resource',item:resourceDetail})}>Edit resource</button>{action(resourceDetail)}</div></div>
            <div className="inventory-detail-grid">
              <section className="inventory-detail"><h2>Resource details</h2><Summary data={data} item={resourceDetail}/>
              <p>Turnaround {resourceDetail.turnaroundMinutes} minutes</p>
              {calendarEnabled&&<p><Link to={'/calendar?resource='+resourceDetail.id}>View resource calendar</Link></p>}
              {resourceDetail.vehicle?.maintenanceNote&&<p>Maintenance note: {resourceDetail.vehicle.maintenanceNote}</p>}</section>
              <LinkedOfferings key={resourceDetail.id+":"+data.revision} resource={resourceDetail} data={data} save={save} locked={locked}/>
            </div>
            <p className="inventory-boundary">Availability and capacity are checked by the booking system. Resource edits do not rewrite an existing booking.</p></>:
            <p role="alert">This resource was not found in your business.</p>}
          </div>:<div className="inventory-detail-view">
          <Link to="/services" onClick={reset}>Back to offerings</Link>
          {detail?<><nav className="catalog-heading" aria-label="Selected service">
            <Link to={'/services/'+detail.id} aria-current={!journeyTab&&!previewTab?'page':undefined}>Setup</Link>
            {journeyEnabled&&detail.mode!=='RESERVATION_GROUP'?<Link to={journeyPath(detail.id)} aria-current={journeyTab?'page':undefined}>Booking Journey</Link>:null}
            {role==='BUSINESS_OWNER'&&journeyEnabled&&detail.mode!=='RESERVATION_GROUP'&&!journeyTab&&!previewTab&&<Link to={bookingFormPath(detail.id)}>Booking Form</Link>}
            <Link to={'/services/'+detail.id+'?preview=1'} aria-current={previewTab?'page':undefined}>Preview</Link>
          </nav>
          {previewTab?<section className="inventory-detail" aria-label="Read-only preview">
            <p className="catalog-message" role="note">Read-only preview. This does not create a booking, hold a time, or take a payment.</p>
            <div className="inventory-detail">{thumbnail(detail)}
              {covers.has(detail.id)&&<p className="catalog-cover-label">{covers.get(detail.id)?.linked?'Cover from Media':'Cover saved in this browser'}</p>}
              <Summary data={data} item={detail} detail/></div>
            <p><Link to={journeyEnabled&&detail.mode!=='RESERVATION_GROUP'?bookingFormPath(detail.id):'/embed'}>Open Booking Form</Link>
              {journeyEnabled&&detail.mode!=='RESERVATION_GROUP'?<> · <Link to={journeyPath(detail.id)}>Open Booking Journey</Link></>:null}</p>
            <p>Booking Form keeps the glass customer card. {journeyEnabled&&detail.mode!=='RESERVATION_GROUP'?'Open Booking Journey to preview the saved steps for this service.':''}</p>
          </section>:
          journeyTab&&journeyEnabled&&journeyClient(client)?
            <OwnerJourneyPage mediaEnabled={mediaEnabled} client={client as RuntimeClient['settings']} tenantId={tenantId} role={role} edits={journeyEdits??new Map()} serviceId={detail.id}/>:
          journeyTab&&journeyEnabled?<p className="catalog-message"><Link to={'/booking-journey?service='+encodeURIComponent(detail.id)}>Open Booking Journey for {detail.name}</Link></p>:
          <><div className="catalog-heading"><State item={detail}/><div className="inventory-actions">
            <button className="inventory-primary" disabled={locked} onClick={()=>start({action:'service',item:detail})}>Edit</button>{action(detail)}</div></div>
            <div className="inventory-detail-grid">
              <div className="inventory-detail">{thumbnail(detail)}
                {covers.has(detail.id)&&<p className="catalog-cover-label">{covers.get(detail.id)?.linked?'Cover from Media':'Cover saved in this browser'}</p>}
                <Summary data={data} item={detail} detail/></div>
              <ServiceReadiness data={data} item={detail}/>
            </div>
            <section className="inventory-detail" id="service-scheduling" aria-label="Scheduling">
              <h2>Scheduling</h2>
              {params.get('section')==='scheduling'?<p role="status">Scheduling for this service is shown here.</p>:null}
              <p>{detail.durationMinutes} minutes · capacity {detail.capacity} · turnaround {detail.turnaroundMinutes} minutes.</p>
              {detail.mode==='RESERVATION_GROUP'?<p>A package outline has no schedule. Scheduling applies after the outline is replaced by a bookable service.</p>:
              calendarEnabled&&client.calendar&&client.saveCalendar?
                <ConnectedServiceScheduling client={{calendar:client.calendar,saveCalendar:client.saveCalendar}} tenantId={tenantId} serviceId={detail.id}/>:
                <><p>Business hours stay on Calendar. Service hours, exceptions, and capacity stay on Availability.</p>
                <p><Link to="/calendar/availability">Open Availability</Link> · <Link to="/calendar">Open Calendar</Link></p></>}
            </section>
            <p className="inventory-boundary">Catalog activation, availability scheduling and the published booking Journey are separate steps. Editing here never rewrites an existing reservation or quote.</p></>}</>:
            <p role="alert">This offering was not found in your business.</p>}
        </div>)}
    </section>
    {data&&path==='/services'&&!failure?.reload&&!saving&&<div className="inventory-existing">{legacy(new Set(data.services.map(s=>s.id)))}</div>}
  </section>;
}
