import {useState,type FormEvent,type ReactNode} from 'react';
import {inventoryModes,inventoryResourceKinds,inventoryScopeError,minorUnitFactor,SaveOwnerInventory,type OwnerInventory,
  type InventoryResource,type InventoryCategory,type InventoryQuestion,type InventoryService,type InventoryServiceMode,
  type InventoryResourceKind} from '@lumin/contracts';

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
function Location({data,value,required=false}:{data:Data;value?:string|null;required?:boolean}){
  return <Picker name="location" title="Location" value={value} required={required}>
    <option value="">{required?'Choose a location':'No fixed location'}</option>
    {data.locations.filter(l=>l.active||value===l.id).map(l=><option key={l.id} value={l.id}>{l.name}{l.active?'':' (inactive)'}</option>)}
  </Picker>;
}
// A section with an id is a jump target of the section navigation, which moves focus to it.
function Section({title,children,id}:{title:string;children:ReactNode;id?:string}){
  return <fieldset className="inventory-fields" id={id} tabIndex={id?-1:undefined}><legend>{title}</legend>{children}</fieldset>;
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

// The form owns the booking mode so its section navigation can follow it.
function ServiceInputs({data,item,mode,setMode}:{data:Data;item?:InventoryService;mode:InventoryServiceMode;
  setMode:(mode:InventoryServiceMode)=>void}){
  const modes=inventoryModes(data.businessType);
  const [serviceMode,setServiceMode]=useState<string>(item?.detailing?.serviceMode??'');
  const [vehicles,setVehicles]=useState(()=>item?.detailing?.vehicles??[{id:key(),label:'',multiplierBp:10000}]);
  const [addons,setAddons]=useState(item?.addons??[]);
  const [questions,setQuestions]=useState(item?.questions??[]);
  const factor=minorUnitFactor(data.currency);
  const rental=mode==='DATE_RANGE_RESOURCE', shared=mode==='SCHEDULED_CAPACITY', privateSlot=mode==='EXCLUSIVE_RESOURCE_SLOT';
  const required=(rental||shared||privateSlot)&&(item?.active??true);
  const update=(q:InventoryQuestion)=>setQuestions(questions.map(x=>x.id===q.id?q:x));
  return <>
    {modes.length>1?<Picker title="Booking mode" name="mode" value={mode} change={v=>setMode(v as InventoryServiceMode)}>
      {modes.map(m=><option key={m} value={m}>{modeNames[m]}</option>)}
    </Picker>:<><input type="hidden" name="mode" value={mode}/><p>{modeNames[mode]}</p></>}
    {mode==='RESERVATION_GROUP'?<p>Save a package outline only. It stays inactive and has no price or resource allocation.</p>:<>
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
        </>:<Count name="duration" title="Duration (minutes)" value={item?.durationMinutes} min={5} max={1440}/>}
        {(rental||privateSlot)&&<Count name="turnaround" title="Turnaround (minutes)" value={item?.turnaroundMinutes??0}/>}
        {(shared||privateSlot)&&<Count name="guests" title="Guest limit" value={item?.capacity} min={1} max={100000}/>}
      </Section>
      <Section id="inv-fulfillment" title="Fulfillment">
        <Location data={data} required={rental&&required} value={item?.locationId}/>
        <Picker name="binding" title="Required resource" value={item?.resourceId??item?.categoryId} required={required}>
          <option value="">{required?'Choose a resource':'No resource required'}</option>
          <optgroup label="Resources">{data.resources.filter(r=>item?.resourceId===r.id||
            (r.active&&!r.maintenance&&(shared?r.mode==='pooled':(!rental&&!privateSlot||r.mode==='exclusive'))))
            .map(r=><option key={r.id} value={r.id}>{r.name}{r.active&&!r.maintenance?'':' (disabled)'}</option>)}</optgroup>
          {!shared&&<optgroup label="Categories">{data.categories.filter(c=>c.active||item?.categoryId===c.id)
            .map(c=><option key={c.id} value={c.id}>{c.name}{c.active?'':' (inactive)'}</option>)}</optgroup>}
        </Picker>
        {required&&<p className="inventory-span">{shared?'Choose shared capacity with enough places.':'Choose an exclusive unit or a category with eligible units.'} Add resources first if needed.</p>}
      </Section>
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
      <Section id="inv-options-fallback" title="Optional extras">
        {addons.map((a,i)=><div key={a.id} className="inventory-line">
          <input type="hidden" name="addon" value={a.id}/>
          <Field name={a.id+'-name'} title={'Add-on name '+(i+1)} value={a.name}/>
          <Decimal name={a.id+'-price'} title={'Add-on price '+(i+1)} factor={factor} value={a.price}/>
          <Remove title={'Remove add-on '+(i+1)} run={()=>setAddons(addons.filter(x=>x!==a))}/>
        </div>)}
        {addons.length<(mode==='CONFIGURABLE_PACKAGE'?5:20)&&<button type="button" onClick={()=>setAddons([...addons,{id:key(),name:'',price:0}])}>Add add-on</button>}
      </Section>
      <Section id="inv-questions" title="Customer questions">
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

export function InventoryForm({data,target,busy,save,cancel}:{data:Data;target:EditTarget;busy:boolean;save:(value:unknown)=>void;cancel:()=>void}){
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
