import {useContext,useId,useLayoutEffect,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {serviceField,ServiceDraftContext,type ServiceDraft} from './service-draft';
import {fixedDurationLimit,formatMoney,inventoryModes,inventoryResourceKinds,inventoryScopeError,minorUnitFactor,SaveOwnerInventory,type OwnerInventory,
  type InventoryResource,type InventoryCategory,type InventoryQuestion,type InventoryService,type InventoryServiceMode,
  type InventoryResourceKind} from '@lumin/contracts';

import {preparePhoto} from './JourneyAppearanceEditor';
import './service-wizard.css';

export type EditTarget={action:'service';item?:InventoryService}|{action:'resource';item?:InventoryResource}|{action:'category';item?:InventoryCategory};
type Data=OwnerInventory;
export const modeNames:Record<InventoryServiceMode,string>={
  CONFIGURABLE_PACKAGE:'Detailing package',TIME_SLOT_SERVICE:'Appointment',DATE_RANGE_RESOURCE:'Date-range rental',
  SCHEDULED_CAPACITY:'Shared departure',EXCLUSIVE_RESOURCE_SLOT:'Private reservation',RESERVATION_GROUP:'Package outline',
};
const kindNames:Record<InventoryResourceKind,string>={vehicle:'Vehicle',atv:'ATV',motorcycle:'Motorcycle',bay:'Bay',
  crew:'Crew',technician:'Technician',equipment:'Equipment',vessel:'Vessel',table:'Table',other:'Other'};
const key=()=> 'o'+crypto.randomUUID().replaceAll('-','');
const choice=()=>({id:key(),label:'',priceDelta:0});
const question=():InventoryQuestion=>({id:key(),prompt:'',kind:'single_choice',required:true,choices:[choice(),choice()],unitPrice:0,minQty:0,maxQty:1});

function Field({name,title,value='',max=100,optional=false}:{name:string;title:string;value?:string;max?:number;optional?:boolean}){
  return <label>{title}<input name={name} aria-label={title} defaultValue={value} maxLength={max} required={!optional}/></label>;
}
function Count({name,title,value,min=0,max=10080}:{name:string;title:string;value?:number;min?:number;max?:number}){
  return <label>{title}<input name={name} aria-label={title} type="number" min={min} max={max} step={1} defaultValue={value} required/></label>;
}
function Decimal({name,title,value,factor}:{name:string;title:string;value?:number;factor:number}){
  const digits=Math.log10(factor);
  return <label>{title}<input name={name} aria-label={title} inputMode="decimal" maxLength={16}
    pattern={digits?'[0-9]+([.][0-9]{1,'+digits+'})?':'[0-9]+'}
    title={digits?'Use a nonnegative amount with up to '+digits+' decimal places.':'Use whole units.'}
    defaultValue={value===undefined?'':(value/factor).toFixed(digits)} required/></label>;
}
function Picker({name,title,value,children,change,required=false}:{name:string;title:string;value?:string|null;children:ReactNode;change?:(v:string)=>void;required?:boolean}){
  return <label>{title}<select name={name} aria-label={title} defaultValue={value??''} required={required}
    onChange={e=>change?.(e.target.value)}>{children}</select></label>;
}
function Location({data,value,required=false,change}:{data:Data;value?:string|null;required?:boolean;change?:(v:string)=>void}){
  return <Picker name="location" title="Location" value={value} required={required} change={change}>
    <option value="">{required?'Choose a location':'No fixed location'}</option>
    {data.locations.filter(l=>l.active||value===l.id).map(l=><option key={l.id} value={l.id}>{l.name}{l.active?'':' (inactive)'}</option>)}
  </Picker>;
}
// A section with an id is a jump target of the section navigation, which moves focus to it.
function Section({title,children,id,enabled=true}:{title:string;children:ReactNode;id?:string;enabled?:boolean}){
  return <fieldset className="inventory-fields" id={id} hidden={!enabled} disabled={!enabled} tabIndex={id?-1:undefined}><legend>{title}</legend>{children}</fieldset>;
}
type ReadinessRow={label:string;state:'ready'|'attention'|'pending';note:string};
// What the catalog itself answers for this saved offering when it is, or would
// be, active: the contract's activation rules, then the owner-scoped check that
// the catalog save and the Journey validation both run. Null means nothing
// blocks its location and resource. Otherwise this is the catalog's own reason.
function fulfillmentBlocker(data:Data,item:InventoryService):string|null{
  const request=SaveOwnerInventory.safeParse({action:'service',revision:data.revision,idempotencyKey:item.id,
    service:{...item,active:true}});
  if(!request.success)return request.error.issues.find(issue=>issue.code==='custom')?.message??
    'The saved record does not meet the catalog rules.';
  return inventoryScopeError(data,request.data);
}
// Readiness is derived from the saved catalog only, through the rules the
// catalog enforces. A tick never appears beside something the catalog reports
// as blocked, and no schedule, availability or publication is claimed here.
export function ServiceReadiness({data,item}:{data:Data;item?:InventoryService}){
  const rows:ReadinessRow[]=[];
  if(!item){
    for(const label of ['Required details','Pricing','Resource mapping','Catalog activation'])
      rows.push({label,state:'pending',note:'Not saved yet'});
  }else{
    // A saved offering always has its required name. The description is optional.
    rows.push({label:'Required details',state:'ready',
      note:item.description?'Name and description saved':'Name saved · description is optional'});
    if(item.mode==='RESERVATION_GROUP'){
      // An outline has no price or allocation to report and can never be activated.
      rows.push({label:'Catalog activation',state:'pending',note:'Package outlines cannot be activated'});
    }else{
      const blocker=fulfillmentBlocker(data,item);
      const resource=data.resources.find(r=>r.id===item.resourceId),category=data.categories.find(c=>c.id===item.categoryId);
      rows.push({label:'Pricing',state:'ready',note:'Saved in '+data.currency},
        {label:'Resource mapping',state:blocker?'attention':'ready',note:blocker??(resource?resource.name+' · eligible for this offering':
          category?category.name+' · category with an eligible unit':'No resource required')},
        // Catalog activation only. Schedules and availability are set and checked elsewhere.
        {label:'Catalog activation',state:item.active&&!blocker?'ready':'attention',
          note:!item.active?'Not activated':blocker?'Active, but the catalog reports a blocker':'Active in your catalog'});
    }
  }
  return <aside className="inventory-readiness" aria-label="Readiness checklist">
    <h2>Readiness checklist</h2>
    <p>From the saved catalog. Activation, scheduling and Journey publication are separate.</p>
    <ul>{rows.map(row=><li key={row.label} data-state={row.state}>
      <strong>{row.label}</strong><span>{row.note}</span>
    </li>)}</ul>
  </aside>;
}
function Remove({title,run}:{title:string;run:()=>void}){
  return <button type="button" onClick={run}>{title}</button>;
}

function ResourceInputs({data,item}:{data:Data;item?:InventoryResource}){
  const kinds=inventoryResourceKinds(data.businessType);
  const [kind,setKind]=useState(item?.kind??kinds[0]!);
  const [mode,setMode]=useState<string>(item?.mode??'exclusive');
  const fleet=['vehicle','atv','motorcycle'].includes(kind);
  const v=item?.vehicle;
  return <>
    <Section id="inv-allocation" title="Allocation">
      <Picker name="kind" title="Resource type" value={kind} change={s=>setKind(s as InventoryResourceKind)}>
        {kinds.map(k=><option key={k} value={k}>{kindNames[k]}</option>)}
      </Picker>
      <Location data={data} value={item?.locationId}/>
      <Picker name="category" title="Category" value={item?.categoryId}>
        <option value="">No category</option>
        {data.categories.filter(c=>c.active||c.id===item?.categoryId).map(c=><option key={c.id} value={c.id}>{c.name}{c.active?'':' (inactive)'}</option>)}
      </Picker>
      {fleet?<p>Each fleet unit is exclusive.</p>:<Picker name="allocation" title="Capacity model" value={mode} change={setMode}>
        <option value="exclusive">Exclusive</option><option value="pooled">Shared capacity</option></Picker>}
      {!fleet&&mode==='pooled'&&<Count name="capacity" title="Capacity" min={1} max={100000} value={item?.capacity}/>}
      <Count name="turnaround" title="Turnaround (minutes)" value={item?.turnaroundMinutes??0}/>
      <label className="inventory-box"><input type="checkbox" name="maintenance" defaultChecked={item?.maintenance}/>Under maintenance</label>
    </Section>
    {fleet&&(kind==='vehicle'||v)&&<Section title="Fleet record">
      <Field name="make" title="Make" value={v?.make}/><Field name="model" title="Model" value={v?.model}/>
      <Count name="year" title="Year" min={1886} max={2200} value={v?.year}/>
      <Field name="fleet" title="Fleet ID" max={40} value={v?.plate}/>
      <Count name="km" title="Odometer (km)" max={10000000} value={v?.odometer}/>
      <Field name="maintenanceNote" title="Maintenance notes" optional max={500} value={v?.maintenanceNote}/>
    </Section>}
  </>;
}

// Parse decimal text using the business currency scale. Never round excess precision.
function inputs(f:FormData){
  const str=(k:string)=>String(f.get(k)??'').trim();
  const int=(k:string)=>/^\d+$/.test(str(k))?Number(str(k)):NaN;
  const decimal=(k:string,factor:number)=>{
    const digits=Math.log10(factor),value=str(k),[whole,fraction='']=value.split('.');
    if(!/^\d+(?:\.\d+)?$/.test(value)||fraction.length>digits)return NaN;
    return Number(whole)*factor+Number(fraction.padEnd(digits,'0'));
  };
  return {str,int,decimal};
}

function readResource(f:FormData){
  const {str,int}=inputs(f);
  const mode=str('allocation')||'exclusive';
  return {kind:str('kind'),mode,locationId:str('location')||null,categoryId:str('category')||null,
    capacity:mode==='pooled'?int('capacity'):1,turnaroundMinutes:int('turnaround'),maintenance:f.has('maintenance'),
    vehicle:f.has('make')?{make:str('make'),model:str('model'),year:int('year'),plate:str('fleet'),odometer:int('km'),maintenanceNote:str('maintenanceNote')}:null};
}

type ModeProps={data:Data;mode:InventoryServiceMode;setMode:(mode:InventoryServiceMode)=>void};
function BookingMode({data,mode,setMode}:ModeProps){
  const modes=inventoryModes(data.businessType);
  return modes.length>1?<Picker title="Booking mode" name="mode" value={mode} change={v=>setMode(v as InventoryServiceMode)}>
    {modes.map(m=><option key={m} value={m}>{modeNames[m]}</option>)}
  </Picker>:<><input type="hidden" name="mode" value={mode}/><p>{modeNames[mode]}</p></>;
}

function Fulfillment({data,item,mode,restored}:{data:Data;item?:InventoryService;mode:InventoryServiceMode;restored?:FormData}){
  const rental=mode==='DATE_RANGE_RESOURCE', shared=mode==='SCHEDULED_CAPACITY', privateSlot=mode==='EXCLUSIVE_RESOURCE_SLOT';
  const required=(rental||shared||privateSlot)&&(item?.active??true);
  const [location,setLocation]=useState(String(restored?.get('location')??item?.locationId??''));
  const eligible=data.resources.filter(r=>r.active&&!r.maintenance&&
    (!r.locationId||data.locations.some(l=>l.id===r.locationId&&l.active))&&
    (!location||location===r.locationId)&&(shared?r.mode==='pooled':(!rental&&!privateSlot||r.mode==='exclusive')));
  const categories=data.categories.filter(c=>(c.active&&eligible.some(r=>r.categoryId===c.id))||item?.categoryId===c.id);
  const resources=data.resources.filter(r=>r.id===item?.resourceId||eligible.includes(r));
  const hasOptions=resources.length>0||(!shared&&categories.length>0);
  if(!item&&!required&&!hasOptions&&!data.locations.some(l=>l.active))return null;
  return <Section id="inv-fulfillment" title="Fulfillment">
    <Location data={data} required={rental&&required} value={item?.locationId} change={setLocation}/>
    {(required||hasOptions||item)&&<Picker key={item?.id??location} name="binding" title="Required resource"
      value={item?.resourceId??item?.categoryId} required={required}>
      <option value="">{required?'Choose a resource':'No resource required'}</option>
      {!!resources.length&&<optgroup label="Resources">{resources.map(r=><option key={r.id} value={r.id}>
        {r.name}{r.active&&!r.maintenance?'':' (disabled)'}{shared?' · '+r.capacity+' places':''}
      </option>)}</optgroup>}
      {!shared&&!!categories.length&&<optgroup label="Categories">{categories.map(c=><option key={c.id} value={c.id}>
        {c.name}{c.active?'':' (inactive)'}
      </option>)}</optgroup>}
    </Picker>}
    {required&&<p className="inventory-span">{!hasOptions?'No eligible resource here. Check your location and available resources.':
      shared?'Choose shared capacity with enough places.':'Choose an exclusive unit or a category with eligible units.'}</p>}
  </Section>;
}

function ServiceInputs({data,item,mode,setMode,sections,restored}:ModeProps&{item?:InventoryService;sections?:{addons:boolean;questions:boolean};restored?:FormData}){
  // Mount the original option rows before restoring the raw (possibly
  // incomplete) inputs. The normal review and save validators still run.
  const [serviceMode,setServiceMode]=useState<string>(String(restored?.get('serviceMode')??item?.detailing?.serviceMode??''));
  const [vehicles,setVehicles]=useState(()=>restored?.has('vehicle')?
    restored.getAll('vehicle').map(id=>({id:String(id),label:'',multiplierBp:10000})):
    item?.detailing?.vehicles??[{id:key(),label:'',multiplierBp:10000}]);
  const [addons,setAddons]=useState(()=>restored&&sections?.addons?
    restored.getAll('addon').map(id=>({id:String(id),name:'',price:0})):item?.addons??[]);
  const [questions,setQuestions]=useState<InventoryQuestion[]>(()=>restored&&sections?.questions?
    restored.getAll('question').map(String).map(id=>({...question(),id,kind:restored.get(id+'-kind') as InventoryQuestion['kind'],
      choices:restored.getAll(id+'-choice').map(c=>({...choice(),id:String(c)}))})):item?.questions??[]);
  const factor=minorUnitFactor(data.currency);
  const rental=mode==='DATE_RANGE_RESOURCE', shared=mode==='SCHEDULED_CAPACITY', privateSlot=mode==='EXCLUSIVE_RESOURCE_SLOT';
  const update=(q:InventoryQuestion)=>setQuestions(questions.map(x=>x.id===q.id?q:x));
  return <>
    {!sections&&<BookingMode data={data} mode={mode} setMode={setMode}/>}
    {mode==='RESERVATION_GROUP'?(sections?null:<p>Save a package outline only. It stays inactive and has no price or resource allocation.</p>):<>
      <Section id="inv-pricing" title={'Pricing · '+data.currency+(shared?' per guest':rental?' per period':privateSlot?' per private reservation':' per service')}>
        <Decimal key={mode} name="price" title="Price" value={item?.mode===mode?item.price:undefined} factor={factor}/>
        <Decimal name="tax" title="Tax rate (%)" value={item?.taxRateBp??0} factor={100}/>
        {rental?<><Picker name="period" title="Pricing period" value={String(item?.rental?.periodMinutes??1440)}>
          <option value="60">Hour</option><option value="1440">Day</option>
          {item?.rental&&![60,1440].includes(item.rental.periodMinutes)&&<option value={item.rental.periodMinutes}>{item.rental.periodMinutes} minutes</option>}
        </Picker>
          <Count name="minPeriods" title="Minimum periods" value={item?.rental?.minPeriods??1} min={1} max={10000}/>
          <Count name="maxPeriods" title="Maximum periods" value={item?.rental?.maxPeriods} min={1} max={10000}/>
          <Decimal name="deposit" title="Deposit" value={item?.rental?.depositAmount??0} factor={factor}/>
        </>:<Count name="duration" title="Duration (minutes)" value={item?.durationMinutes} min={5} max={fixedDurationLimit(mode)}/>}
        {(rental||privateSlot)&&<Count name="turnaround" title="Turnaround (minutes)" value={item?.turnaroundMinutes??0}/>}
        {(shared||privateSlot)&&<Count name="guests" title="Guest limit" value={item?.capacity} min={1} max={100000}/>}
      </Section>
      {!sections&&<Fulfillment data={data} item={item} mode={mode}/>}
      {mode==='CONFIGURABLE_PACKAGE'&&<Section id="inv-options" title="Package options">
        <Picker name="serviceMode" title="Service mode" value={serviceMode} required change={setServiceMode}>
          <option value="">Choose a service mode</option>{['Mobile','Shop','Both'].map(v=><option key={v}>{v}</option>)}
        </Picker>
        {serviceMode&&serviceMode!=='Shop'&&<>
          <Field name="area" title="Service area" max={300} value={item?.detailing?.serviceArea}/>
          <Decimal name="surcharge" title="Mobile surcharge" value={item?.detailing?.mobileSurcharge??0} factor={factor}/>
        </>}
        {vehicles.map((v,i)=><div key={v.id} className="inventory-line">
          <input type="hidden" name="vehicle" value={v.id}/>
          <Field name={v.id+'-label'} title={'Vehicle type '+(i+1)} value={v.label}/>
          <Decimal name={v.id+'-mult'} title={'Price multiplier '+(i+1)+' (%)'} value={v.multiplierBp} factor={100}/>
          {vehicles.length>1&&<Remove title={'Remove vehicle type '+(i+1)} run={()=>setVehicles(vehicles.filter(x=>x!==v))}/>}
        </div>)}
        {vehicles.length<5&&<button type="button" onClick={()=>setVehicles([...vehicles,{id:key(),label:'',multiplierBp:10000}])}>Add vehicle type</button>}
      </Section>}
      <Section id="inv-options-fallback" title="Optional extras" enabled={sections?.addons}>
        {addons.map((a,i)=><div key={a.id} className="inventory-line">
          <input type="hidden" name="addon" value={a.id}/>
          <Field name={a.id+'-name'} title={'Add-on name '+(i+1)} value={a.name}/>
          <Decimal name={a.id+'-price'} title={'Add-on price '+(i+1)} factor={factor} value={a.price}/>
          <Remove title={'Remove add-on '+(i+1)} run={()=>setAddons(addons.filter(x=>x!==a))}/>
        </div>)}
        {addons.length<(mode==='CONFIGURABLE_PACKAGE'?5:20)&&<button type="button" onClick={()=>setAddons([...addons,{id:key(),name:'',price:0}])}>Add add-on</button>}
      </Section>
      <Section id="inv-questions" title="Customer questions" enabled={sections?.questions}>
        {questions.map((q,i)=><div key={q.id} className="inventory-line">
          <input type="hidden" name="question" value={q.id}/>
          <Field name={q.id+'-prompt'} title={'Question '+(i+1)} value={q.prompt} max={200}/>
          <Picker name={q.id+'-kind'} title={'Question type '+(i+1)} value={q.kind}
            change={kind=>update({...q,kind:kind as InventoryQuestion['kind'],choices:q.choices.length?q.choices:[choice(),choice()]})}>
            <option value="single_choice">Single choice</option><option value="multi_choice">Multiple choices</option><option value="quantity">Quantity</option>
          </Picker>
          <label className="inventory-box"><input type="checkbox" name={q.id+'-required'} defaultChecked={q.required}/>Required question {i+1}</label>
          {q.kind==='quantity'?<>
            <Decimal name={q.id+'-unit'} title={'Unit price '+(i+1)} value={q.unitPrice} factor={factor}/>
            <Count name={q.id+'-min'} title={'Minimum quantity '+(i+1)} value={q.minQty} max={10000}/>
            <Count name={q.id+'-max'} title={'Maximum quantity '+(i+1)} value={q.maxQty} min={1} max={10000}/>
          </>:<>
            {q.choices.map((c,j)=><div key={c.id} className="inventory-line">
              <input type="hidden" name={q.id+'-choice'} value={c.id}/>
              <Field name={q.id+':'+c.id+'-label'} title={'Choice '+(i+1)+'.'+(j+1)} value={c.label}/>
              <Decimal name={q.id+':'+c.id+'-delta'} title={'Added price '+(i+1)+'.'+(j+1)} factor={factor} value={c.priceDelta}/>
              {q.choices.length>1&&<Remove title={'Remove choice '+(i+1)+'.'+(j+1)} run={()=>update({...q,choices:q.choices.filter(x=>x!==c)})}/>}
            </div>)}
            {q.choices.length<20&&<button type="button" onClick={()=>update({...q,choices:[...q.choices,choice()]})}>Add choice {i+1}</button>}
          </>}
          <Remove title={'Remove question '+(i+1)} run={()=>setQuestions(questions.filter(x=>x!==q))}/>
        </div>)}
        {questions.length<20&&<button type="button" onClick={()=>setQuestions([...questions,question()])}>Add question</button>}
      </Section>
    </>}
  </>;
}

function readService(f:FormData,data:Data,active:boolean){
  const {str,int,decimal}=inputs(f),amount=(name:string)=>decimal(name,minorUnitFactor(data.currency));
  const mode=str('mode');
  if(mode==='RESERVATION_GROUP')return {mode,active:false,price:0,durationMinutes:0,turnaroundMinutes:0,capacity:1,taxRateBp:0,
    locationId:null,resourceId:null,categoryId:null,addons:[],questions:[],detailing:null,rental:null};
  const bound=str('binding')||null,category=data.categories.some(c=>c.id===bound);
  const period=int('period');
  return {mode,active,price:amount('price'),durationMinutes:f.has('period')?period:int('duration'),taxRateBp:decimal('tax',100),
    capacity:f.has('guests')?int('guests'):1,turnaroundMinutes:f.has('turnaround')?int('turnaround'):0,
    locationId:str('location')||null,categoryId:category?bound:null,resourceId:category?null:bound,
    rental:mode==='DATE_RANGE_RESOURCE'?{periodMinutes:period,minPeriods:int('minPeriods'),maxPeriods:int('maxPeriods'),depositAmount:amount('deposit')}:null,
    detailing:mode==='CONFIGURABLE_PACKAGE'?{serviceMode:str('serviceMode'),serviceArea:str('area'),mobileSurcharge:f.has('surcharge')?amount('surcharge'):0,
      vehicles:f.getAll('vehicle').map(String).map(id=>({id,label:str(id+'-label'),multiplierBp:decimal(id+'-mult',100)}))}:null,
    addons:f.getAll('addon').map(String).map(id=>({id,name:str(id+'-name'),price:amount(id+'-price')})),
    questions:f.getAll('question').map(String).map(id=>{
      const kind=str(id+'-kind'),qty=kind==='quantity';
      return {id,kind,prompt:str(id+'-prompt'),required:f.has(id+'-required'),unitPrice:qty?amount(id+'-unit'):0,
        minQty:qty?int(id+'-min'):0,maxQty:qty?int(id+'-max'):1,
        // Colons cannot occur in either local ID. A hyphen could merge two
        // different question/choice pairs into the same price field.
        choices:f.getAll(id+'-choice').map(String).map(c=>({id:c,label:str(id+':'+c+'-label'),priceDelta:amount(id+':'+c+'-delta')}))};
    })};
}

// The jump list names only the sections the form renders for the current
// booking mode. A package outline renders no pricing, options, questions or
// fulfillment; only a detailing package has its own "Package options".
function serviceSections(mode:InventoryServiceMode):readonly (readonly [string,string])[]{
  if(mode==='RESERVATION_GROUP')return [['inv-general','General']];
  return [['inv-general','General'],['inv-pricing','Pricing'],
    [mode==='CONFIGURABLE_PACKAGE'?'inv-options':'inv-options-fallback','Options'],
    ['inv-questions','Questions'],['inv-fulfillment','Fulfillment']];
}

type Cover={src:string;alt:string};
type FormProps={data:Data;target:EditTarget;busy:boolean;journeyEnabled?:boolean;
  businessMedia?:{expectedAssetId:string|null};
  save:(value:unknown,cover?:Cover,notes?:boolean,shareCover?:boolean)=>void;cancel:()=>void};

export function InventoryForm(props:FormProps){
  if(props.target.action==='service')return <RecoverableService {...props}/>;
  return <RecordEditor {...props}/>;
}

function captureFields(form:HTMLFormElement){
  const fields:[string,string][]=[];
  for(const [name,value] of new FormData(form)){
    if(typeof value==='string'&&serviceField(name))fields.push([name,value]);
  }
  return fields;
}

function RecoverableService(props:FormProps){
  const scope=useContext(ServiceDraftContext),id=props.target.item?.id??null;
  const offer=scope?.recovery.offer(scope.actor,props.data,id);
  const [restored,setRestored]=useState<{fields:FormData;sections:ServiceDraft['sections']}>();
  const [,refresh]=useState(0);
  useLayoutEffect(()=>{
    if(!offer)return;
    const timer=setTimeout(()=>refresh(v=>v+1),Math.max(0,offer.expires-Date.now()));
    return ()=>clearTimeout(timer);
  },[offer?.expires]);
  if(!offer||!scope)return <ServiceWizard {...props} restored={restored}/>;
  const choose=(restore:boolean)=>{
    const draft=scope.recovery.take(scope.actor,props.data,id);
    if(restore&&draft){
      const fields=new FormData();
      for(const [name,value] of draft.fields)fields.append(name,value);
      setRestored({fields,sections:draft.sections});
    }
    refresh(v=>v+1);
  };
  return <section className="catalog-message" aria-label="Service draft">
    <h2>{offer.changed?'The catalog changed during sign-in':'Resume your unsaved service?'}</h2>
    {offer.submitted&&<p>Sign-in interrupted your save. Check the catalog for a saved service before trying again.</p>}
    {offer.changed?<p>We couldn’t verify that your draft still matches this catalog. Review your saved services.</p>:
      <p>You can restore the fields and review them before saving. Select any unsaved image again.</p>}
    <div className="inventory-actions">
      {!offer.changed&&<button type="button" className="inventory-primary" onClick={()=>choose(true)}>Restore service draft</button>}
      <button type="button" onClick={()=>{choose(false);props.cancel();}}>Discard draft</button>
    </div>
  </section>;
}

function RecordEditor({data,target,busy,save,cancel}:FormProps){
  const [invalid,setInvalid]=useState(false);
  const [mode,setMode]=useState<InventoryServiceMode>(()=>{
    const modes=inventoryModes(data.businessType);
    return (target.action==='service'?target.item?.mode:undefined)??(modes.includes('CONFIGURABLE_PACKAGE')?'CONFIGURABLE_PACKAGE':modes[0]!);
  });
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy)return;
    const f=new FormData(e.currentTarget),{str}=inputs(f);
    const base={id:target.item?.id??null,name:str('name'),active:target.item?.active??true};
    const fields=target.action==='resource'?readResource(f):
      {description:str('description'),...(target.action==='service'?readService(f,data,base.active):{})};
    save({action:target.action,[target.action]:{...base,...fields}});
  }
  const name=target.action==='category'?'Category name':target.action==='resource'?'Resource name':'Name';
  const jump=(id:string)=>()=>{
    const section=document.getElementById(id);
    if(!section)return;
    section.scrollIntoView({block:'start'});
    // Keyboard and screen-reader users continue from the section they jumped to.
    section.focus({preventScroll:true});
  };
  const sections:readonly (readonly [string,string])[]=target.action==='service'?serviceSections(mode):
    target.action==='resource'?[['inv-allocation','Allocation']]:[];
  return <div className="inventory-editor-workspace">
    <form className="inventory-editor" onSubmit={submit} onInvalid={()=>setInvalid(true)} onInput={()=>setInvalid(false)}>
      <fieldset disabled={busy}>
        <legend>{target.item?'Edit':'New'} {target.action}</legend>
        {!!sections.length&&<nav className="inventory-sections" aria-label="Offering sections">
          {sections.map(([id,label])=><button key={label} type="button" onClick={jump(id)}>{label}</button>)}
        </nav>}
        <div id="inv-general" role="group" aria-label="General" tabIndex={-1} className={target.action==='resource'?'inventory-general':''}>
          <Field name="name" title={name} value={target.item?.name}/>
          {target.action!=='resource'&&<Field name="description" title="Description" max={2000} value={target.item?.description} optional/>}
        </div>
        {target.action==='service'&&<ServiceInputs data={data} item={target.item} mode={mode} setMode={setMode}/>}
        {target.action==='resource'&&<ResourceInputs data={data} item={target.item}/>}
        {invalid&&<p role="alert">Check the highlighted field. Amounts must be nonnegative and use the business currency precision.</p>}
        <div className="inventory-actions"><button className="inventory-primary" type="submit">{busy?'Saving…':'Save '+target.action}</button>
          <button type="button" onClick={cancel}>Cancel</button></div>
      </fieldset>
    </form>
    {target.action==='service'&&<ServiceReadiness data={data} item={target.item}/>}
  </div>;
}

const createSteps=['Service setup','Fill in details','Review service'] as const;
const editSteps=['Setup','Fill in details','Review'] as const;
type Step=0|1|2;
type Draft=ReturnType<typeof readDraft>;
function readDraft(form:HTMLFormElement,data:Data,item?:InventoryService){
  const values=new FormData(form);
  const {str}=inputs(values);
  return {id:item?.id??null,name:str('name'),description:str('description'),...readService(values,data,item?.active??true)};
}

function ServiceCard({data,draft,cover,notes,mode,review,previewId,returnToForm}:{
  data:Data;draft:Draft;cover?:Cover;notes:boolean;mode:InventoryServiceMode;review:boolean;
  previewId:string;returnToForm:()=>void;
}){
  const price=(amount:number)=>Number.isSafeInteger(amount)&&amount>=0&&amount<=1_000_000_000?
    formatMoney({amount,currency:data.currency}):'—';
  const outline=mode==='RESERVATION_GROUP',rental=draft.rental,detail=draft.detailing;
  const unit=mode==='SCHEDULED_CAPACITY'?'per guest':mode==='EXCLUSIVE_RESOURCE_SLOT'?'per reservation':
    rental?(rental.periodMinutes===60?'per hour':'per day'):'';
  return <aside className="service-card" id={previewId} tabIndex={-1} aria-label={review?'Service summary':'Live preview'}>
    <div className="service-card-status">{review?'Ready for review':'Live preview'}</div>
    {cover&&<img src={cover.src} alt={cover.alt||draft.name}/>}
    <div className="service-card-body">
      <p>{modeNames[mode]}</p>
      <h3>{draft.name||'Your service name'}</h3>
      {draft.description&&<p>{draft.description}</p>}
      {!outline&&<>
        <div className="service-card-price"><strong>{price(draft.price)}</strong> {data.currency} {unit}</div>
        {!rental&&Number.isFinite(draft.durationMinutes)&&<p>{draft.durationMinutes} min</p>}
        {rental&&Number.isFinite(rental.maxPeriods)&&<p>{rental.minPeriods}–{rental.maxPeriods} {rental.periodMinutes===60?'hours':'days'} · Deposit {price(rental.depositAmount)}</p>}
        {detail&&<><p>{detail.serviceMode}{detail.serviceMode!=='Shop'&&detail.serviceArea?' · '+detail.serviceArea:''}</p>
          {detail.mobileSurcharge>0&&<p>Mobile surcharge {price(detail.mobileSurcharge)}</p>}
          {detail.vehicles.some(v=>v.label)&&<div><h4>Vehicle types</h4>{detail.vehicles.filter(v=>v.label).map(v=>
            <p key={v.id}>{v.label} · {Number.isFinite(v.multiplierBp)?v.multiplierBp/100+'% of base price':'—'}</p>)}</div>}</>}
        {!!draft.addons?.length&&<div><h4>Add-ons</h4>{draft.addons.map(a=><p className="service-card-line" key={a.id}>
          <span>{a.name||'Add-on name'}</span><strong>+{price(a.price)}</strong></p>)}</div>}
        {!!draft.questions?.length&&<div><h4>Customer questions</h4>{draft.questions.map(q=><div key={q.id} className="service-card-question">
          <strong>{q.prompt||'Question'}{q.required?' *':''}</strong>
          {q.kind==='quantity'?<p>{Number.isFinite(q.minQty)&&Number.isFinite(q.maxQty)?q.minQty+'–'+q.maxQty+' · ':''}{price(q.unitPrice)} each</p>:
            <><p>{q.kind==='single_choice'?'Choose one':'Choose multiple'}</p>
              {q.choices.map(c=><p className="service-card-line" key={c.id}><span>{c.label||'Choice'}</span>
                {c.priceDelta!==0&&<strong>+{price(c.priceDelta)}</strong>}</p>)}</>}
        </div>)}</div>}
        {draft.taxRateBp>0&&<small>Tax rate {draft.taxRateBp/100}%</small>}
        {notes&&<small>Customer notes pending Journey setup</small>}
      </>}
      <button type="button" className="service-preview-jump" onClick={returnToForm}>
        {review?'Back to review':'Back to details'}
      </button>
    </div>
  </aside>;
}

function ServiceWizard({data,target,save,cancel,busy,journeyEnabled=false,restored,businessMedia}:FormProps&{
  restored?:{fields:FormData;sections:ServiceDraft['sections']};
}){
  const scope=useContext(ServiceDraftContext);
  const dirty=useRef(!!restored),submitted=useRef<ServiceDraft['fields']>();
  const item=target.action==='service'?target.item:undefined;
  const editing=!!item;
  const steps=editing?editSteps:createSteps;
  const [step,setStep]=useState<Step>(0);
  const [mode,setMode]=useState<InventoryServiceMode>(()=>{
    const saved=inventoryModes(data.businessType).find(m=>m===restored?.fields.get('mode'));
    if(saved)return saved;
    if(item)return item.mode;
    const modes=inventoryModes(data.businessType);
    return modes.includes('CONFIGURABLE_PACKAGE')?'CONFIGURABLE_PACKAGE':modes[0]!;
  });
  const [sections,setSections]=useState(restored?.sections??{
    image:!editing,description:!editing||!!item?.description,addons:!editing?false:true,questions:!editing?false:true,notes:false,
  });
  const [draft,setDraft]=useState<Draft>();
  const [cover,setCover]=useState<Cover>();
  const [shareCover,share]=useState(false);
  const [loading,setLoading]=useState(false);
  const [problem,setProblem]=useState('');
  const [revision,refresh]=useState(0);
  const form=useRef<HTMLFormElement>(null),heading=useRef<HTMLHeadingElement>(null),photoVersion=useRef(0);
  const previewId=useId();
  const jump=(target:HTMLElement|null)=>{
    target?.focus({preventScroll:true});
    target?.scrollIntoView?.({block:'start'});
  };
  const outline=mode==='RESERVATION_GROUP';
  const notes=journeyEnabled&&!outline&&sections.notes;
  const image=sections.image&&!outline?cover:undefined;
  const resource=data.resources.find(r=>r.id===draft?.resourceId);
  const category=data.categories.find(c=>c.id===draft?.categoryId);
  const location=data.locations.find(l=>l.id===draft?.locationId);
  const changeStep=(next:Step)=>{setProblem('');setStep(next);};
  useLayoutEffect(()=>{
    if(!form.current||!restored)return;
    for(const field of form.current.elements){
      if(!(field instanceof HTMLInputElement||field instanceof HTMLSelectElement)||!field.name||
        field.type==='file'||field.type==='hidden')continue;
      if(field instanceof HTMLInputElement&&field.type==='checkbox')field.checked=restored.fields.has(field.name);
      else if(restored.fields.has(field.name))field.value=String(restored.fields.get(field.name));
    }
  },[restored]);
  useLayoutEffect(()=>scope?.recovery.watch(scope.actor,()=>{
    if(!dirty.current||!form.current)return;
    const fields=busy?submitted.current:captureFields(form.current);
    if(!fields)return;
    return {tenant:data.tenantId,id:item?.id??null,revision:data.revision,currency:data.currency,
      businessType:data.businessType,sections,fields,submitted:busy};
  }),[scope,data,item,sections,busy]);
  useLayoutEffect(()=>{
    heading.current?.focus({preventScroll:true});
    heading.current?.scrollIntoView?.({block:'nearest'});
  },[step]);
  useLayoutEffect(()=>()=>{photoVersion.current++;},[]);
  // Read after React commits dynamic row additions, removals and mode changes.
  // The preview and final request use the same form serializer and currency scale.
  useLayoutEffect(()=>{
    if(step===1&&form.current&&!busy)setDraft(readDraft(form.current,data,item));
  },[step,revision,data,busy]);

  function resetPhoto(){
    photoVersion.current++;
    setLoading(false);
    share(false);
    setCover(undefined);
    setProblem('');
  }
  async function upload(file:File){
    const version=++photoVersion.current;
    setLoading(true);setProblem('');
    try{
      const next=await preparePhoto(file);
      if(photoVersion.current===version)setCover(next);
    }catch{
      if(photoVersion.current===version)setProblem('Choose a readable JPG, PNG or WebP image up to 8 MB and 40 megapixels.');
    }finally{
      if(photoVersion.current===version)setLoading(false);
    }
  }
  function toggle(name:keyof typeof sections,label:string){
    return <label className="inventory-box"><input type="checkbox" checked={sections[name]}
      onChange={e=>setSections({...sections,[name]:e.currentTarget.checked})}/>{label}</label>;
  }
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy||loading)return;
    if(step===2){
      if(draft){
        // The disabled saving fieldset is omitted by FormData. Capture only
        // the inputs, before submitting, never the mutation or photo.
        if(scope)submitted.current=captureFields(event.currentTarget);
        if(image&&shareCover)save({action:'service',service:draft},image,notes,true);
        else save({action:'service',service:draft},image,notes);
      }
      return;
    }
    const node=event.currentTarget;
    const invalid=Array.from(node.querySelectorAll<HTMLInputElement|HTMLSelectElement>('[data-step="'+step+'"] input,[data-step="'+step+'"] select'))
      .find(el=>el.willValidate&&(!el.validity.valid||el.required&&!el.value.trim()));
    if(invalid){
      const title=invalid.getAttribute('aria-label')||'this field';
      setProblem('Check '+title+'. '+(invalid.validity.patternMismatch?invalid.title:invalid.validationMessage||'Enter a value.'));
      invalid.focus();
      return;
    }
    if(step===0){changeStep(1);return;}
    const service=readDraft(node,data,item);
    const request=SaveOwnerInventory.safeParse({action:'service',service,revision:data.revision,idempotencyKey:crypto.randomUUID()});
    if(!request.success){
      const first=request.error.issues[0];
      const field=first?.path[1];
      const input=field==='price'?'price':field==='taxRateBp'?'tax':field==='durationMinutes'?'duration':'';
      const message=first?.code==='custom'?first.message:input==='tax'?'Enter a tax rate between 0 and 100%.':
        input==='price'?'Check the price and currency precision.':'Check the highlighted service details, amounts and limits.';
      setProblem(message);
      const target=input?node.querySelector<HTMLElement>('[name="'+input+'"]'):null;
      (target??heading.current)?.focus();
      return;
    }
    const scopeError=inventoryScopeError(data,request.data);
    if(scopeError){
      setStep(0);setProblem(scopeError);return;
    }
    setDraft(service);changeStep(2);
  }
  const refreshCard=()=>{if(step===1)refresh(v=>v+1);};
  return <div className="inventory-editor-workspace service-wizard">
    <form ref={form} noValidate className="inventory-editor" onSubmit={submit}
      onFocus={e=>{
        const node=e.target;
        // Moving a pressed control before pointerup can cancel its click.
        if(node.matches(':active'))return;
        if(!node.matches('input,select,button')||node.closest('.inventory-actions'))return;
        const bar=e.currentTarget.querySelector<HTMLElement>('.inventory-actions');
        if(!bar||getComputedStyle(bar).position!=='sticky')return;
        // Account for a wrapped action bar and hosts with their own scroll surface.
        if(node.getBoundingClientRect().bottom>bar.getBoundingClientRect().top-10)
          (node.closest('label')??node).scrollIntoView?.({block:'center'});
      }}
      onChange={()=>{dirty.current=true;setProblem('');refreshCard();}}
      onClick={event=>{if((event.target as Element).closest('button[type="button"]')){dirty.current=true;refreshCard();}}}>
      <fieldset disabled={busy}>
        <ol className="service-steps" aria-label="Service setup steps">{['Setup','Details','Review'].map((name,i)=>
          <li key={name} aria-current={step===i?'step':undefined} data-complete={i<step}><span>{i+1}</span>{name}</li>)}</ol>
        <h2 ref={heading} tabIndex={-1}>{steps[step]}</h2>
        {step!==0&&draft&&<button type="button" className="service-preview-jump" aria-controls={previewId}
          onClick={()=>jump(document.getElementById(previewId))}>{step===2?'View service card':'View live preview'}</button>}
        <div hidden={step!==0} data-step="0">
          {draft&&inventoryModes(data.businessType).length>1&&<p>Changing booking mode resets the price, resource selection and fields specific to the previous mode.</p>}
          <BookingMode data={data} mode={mode} setMode={setMode}/>
          {outline?<p>Save a package outline only. It stays inactive and has no price or resource allocation.</p>:
            <Fulfillment key={mode} data={data} item={item} mode={mode} restored={restored?.fields}/>}
          <fieldset className="service-sections">
            <legend>What should this service include?</legend>
            {toggle('description','Service description')}
            {!outline&&<>
              {toggle('image','Cover image')}
              {toggle('addons','Add-ons')}
              {toggle('questions','Customer questions')}
              {journeyEnabled&&!editing&&toggle('notes','Prepare a customer notes question in Booking Journey')}
            </>}
          </fieldset>
          {notes&&<p>After saving the service, review and save the optional question in your Journey draft.</p>}
        </div>
        <div hidden={step!==1} data-step="1">
          <div className="service-cover" hidden={!sections.image||outline}>
            <label className="service-cover-picker">{image?'Replace image':'Add image'}
              <input type="file" aria-label="Cover image file" accept="image/jpeg,image/png,image/webp"
              onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void upload(file);}}/></label>
            <small>Optional JPG, PNG or WebP up to 8 MB. {image&&shareCover
              ? 'This saves the resized image as a private business cover. Published pages stay unchanged.'
              : 'This photo stays in this browser for this service.'}</small>
            {loading&&<p role="status">Preparing image…</p>}
            {image&&<label>Image description<input maxLength={160} value={image.alt}
              onChange={e=>setCover({...image,alt:e.currentTarget.value})}/></label>}
            {image&&businessMedia&&<>
              <label className="inventory-box"><input type="checkbox" checked={shareCover}
                onChange={e=>share(e.currentTarget.checked)}/>Save to business Media</label>
              {businessMedia.expectedAssetId&&<small>{shareCover
                ? 'This replaces the service cover. The previous image stays in Media.'
                : 'The existing business cover still takes priority in service previews.'}</small>}
            </>}
            {(image||loading)&&<button type="button" onClick={resetPhoto}>{image?'Remove image':'Cancel upload'}</button>}
          </div>
          <Field name="name" title="Name" value={item?.name}/>
          <fieldset disabled={!sections.description} hidden={!sections.description}>
            <Field name="description" title="Description" max={2000} optional value={item?.description}/>
          </fieldset>
          <ServiceInputs data={data} item={item} mode={mode} setMode={setMode} sections={sections} restored={restored?.fields}/>
        </div>
        {step===2&&draft&&<section className="service-review" aria-label="Review details">
          <p>Check the service card and these details before saving.</p>
          <dl>
            <dt>Service</dt><dd>{draft.name}</dd>
            <dt>Type</dt><dd>{modeNames[mode]}</dd>
            <dt>Catalog status</dt><dd>{outline?'Inactive outline':editing?(item?.active?'Active':'Inactive'):'Active on save'}</dd>
            {!outline&&<>
              <dt>{draft.rental?'Price per '+(draft.rental.periodMinutes===60?'hour':'day'):
                mode==='SCHEDULED_CAPACITY'?'Price per guest':mode==='EXCLUSIVE_RESOURCE_SLOT'?'Price per reservation':'Base price'}</dt>
              <dd>{formatMoney({amount:draft.price,currency:data.currency})} {data.currency}</dd>
              <dt>Location</dt><dd>{location?.name??'No fixed location'}</dd>
              <dt>Resource</dt><dd>{resource?.name??category?.name??'None required'}</dd>
              {(mode==='SCHEDULED_CAPACITY'||mode==='EXCLUSIVE_RESOURCE_SLOT')&&<><dt>Guest limit</dt><dd>{draft.capacity}</dd></>}
              {draft.turnaroundMinutes>0&&<><dt>Turnaround</dt><dd>{draft.turnaroundMinutes} min</dd></>}
              <dt>Tax rate</dt><dd>{draft.taxRateBp/100}%</dd>
              <dt>Add-ons</dt><dd>{draft.addons.length}</dd>
              <dt>Questions</dt><dd>{draft.questions.length}</dd>
              {image&&<><dt>Cover image</dt><dd>{shareCover?'Business Media':'This browser only'}</dd></>}
            </>}
          </dl>
          {notes&&<p>Save the optional customer notes question in Booking Journey after the service is registered.</p>}
          {!outline&&<p>Scheduling and publication are separate from saving your service.</p>}
        </section>}
        {problem&&<p role="alert">{problem}</p>}
        <div className="inventory-actions">
          {step!==0&&<button type="button" disabled={loading} onClick={()=>changeStep(step===2?1:0)}>Back</button>}
          <button type="submit" className="inventory-primary" disabled={loading||busy}>
            {busy?'Saving…':step===0?'Continue to details':step===1?(editing?'Review':'Review service'):notes?'Save and open Booking Journey':'Save service'}
          </button>
          <button type="button" onClick={cancel}>Cancel</button>
        </div>
      </fieldset>
    </form>
    {step===0?<ServiceReadiness data={data} item={item}/>:draft&&<ServiceCard data={data} mode={mode} draft={draft} cover={image} notes={notes} review={step===2}
      previewId={previewId} returnToForm={()=>jump(heading.current)}/>}
  </div>;
}
