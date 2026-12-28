import {useState,type FormEvent} from 'react';
import {Link} from 'react-router-dom';
import {CalendarSchedule,SchedulingPolicy,isTourDateClosure,tourDateLimits,type OwnerCalendar,type SaveOwnerCalendar,type TourDates} from '@lumin/contracts';
import {useChosen} from './assistant-place';
import {changeDay,instantLabel,toInstant,wallMinute} from './calendar-time';

type Props={data:OwnerCalendar;save:(v:SaveOwnerCalendar)=>void;disabled:boolean;onEdit:()=>void;serviceId?:string};
const dayNames=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const blankHours={startMinute:540,endMinute:1020};
const hhmm=(v:number)=>Number.isFinite(v)?String(Math.floor(v/60)%24).padStart(2,'0')+':'+String(v%60).padStart(2,'0'):'';
function minutes(time:string){
  if(!time)return NaN;
  return Number(time.slice(0,2))*60+Number(time.slice(3));
}
function receipt(data:OwnerCalendar){
  return {revision:data.revision,inventoryRevision:data.inventory.revision,timezone:data.timezone,idempotencyKey:crypto.randomUUID()};
}
function scopeOf(data:OwnerCalendar,id:string):Pick<CalendarSchedule,'scope'|'targetId'>{
  return id==='business'?{scope:'business',targetId:null}:
    {scope:data.inventory.services.some(s=>s.id===id)?'service':'resource',targetId:id};
}
function targetName(data:OwnerCalendar,id:string|null){
  return !id?'Entire business':[...data.inventory.services,...data.inventory.resources].find(v=>v.id===id)?.name;
}
function Options({data}:{data:OwnerCalendar}){
  return <>
    <option value="business">Entire business</option>
    <optgroup label="Offerings">{data.inventory.services.filter(s=>s.mode!=='RESERVATION_GROUP')
      .map(s=><option key={s.id} value={s.id}>{s.name}{!s.active?' (inactive)':''}</option>)}</optgroup>
    <optgroup label="Resources">{data.inventory.resources.map(r=><option key={r.id} value={r.id}>
      {r.name}{r.maintenance?' (maintenance)':!r.active?' (inactive)':''}</option>)}</optgroup>
  </>;
}
type Span={startMinute:number;endMinute:number};
function Hours({span,onChange,start,end,disabled}:{span:Span;onChange:(s:Span)=>void;start:string;end:string;disabled?:boolean}){
  return <>
    <label>Opens<input aria-label={start} type="time" value={hhmm(span.startMinute)} required disabled={disabled}
      onChange={e=>onChange({...span,startMinute:minutes(e.target.value)})}/></label>
    <label>Closes<input aria-label={end} type="time" value={hhmm(span.endMinute)} required disabled={disabled}
      onChange={e=>onChange({...span,endMinute:e.target.value==='00:00'?1440:minutes(e.target.value)})}/></label>
  </>;
}

export function CalendarScheduleEditor(props:Props){
  const [target,setTarget]=useState(props.serviceId??'business');
  const [draft,setDraft]=useState<{revision:number;type:'hours'|'block'}>();
  const {data,disabled,onEdit,serviceId}=props;
  const editing=draft?.revision===data.revision?draft.type:undefined;
  const locked=serviceId??target,scope=scopeOf(data,target);
  // The assistant knows which one "this" is. In the page of a service the address says it.
  useChosen(scope.scope==='service'?'service':'unit',serviceId?null:scope.targetId);
  function begin(type:'hours'|'block'){onEdit();setDraft({revision:data.revision,type});}
  function cancel(){onEdit();setDraft(undefined);}
  return <>
    <section className="catalog-body">
      <div className="catalog-heading"><h2>Hours and limits</h2>
        {serviceId?<p>Schedule for {targetName(data,serviceId)}</p>:
        <label>Schedule for<select aria-label="Schedule for" value={target} disabled={disabled||!!editing}
          onChange={e=>{onEdit();setTarget(e.target.value);}}><Options data={data}/></select></label>}
      </div>
      {editing&&<p className="catalog-message">Save or cancel your {editing==='block'?'block':'schedule'} changes before switching.</p>}
      <HoursForm key={data.revision+locked} {...props} target={locked} onEdit={()=>begin('hours')} cancel={cancel}
        disabled={disabled||editing==='block'}/>
    </section>
    <Blocks {...props} serviceId={serviceId} onEdit={()=>begin('block')} cancel={cancel} editing={editing==='block'} disabled={disabled||editing==='hours'}/>
  </>;
}

const policyFields=[
  ['leadTimeMinutes','Lead time (minutes)',0,525600],['horizonDays','Booking horizon (days)',1,365],
  ['slotIntervalMinutes','Slot interval (minutes)',5,1440],['capacity','Capacity',1,100000],
  ['prepMinutes','Setup (minutes)',0,10080],['cleanupMinutes','Cleanup (minutes)',0,10080],
  ['travelMinutes','Travel (minutes)',0,10080],
] as const;
function HoursForm({data,save,target,disabled,onEdit,cancel}:Props&{target:string;cancel:()=>void}){
  const scope=scopeOf(data,target);
  const service=data.inventory.services.find(s=>s.id===target);
  const resource=data.inventory.resources.find(r=>r.id===target);
  const saved=data.schedules.find(s=>s.scope===scope.scope&&s.targetId===scope.targetId);
  const initial:CalendarSchedule=saved??{...scope,windows:[],special:[],policy:!service?null:{
    ...(data.defaults??SchedulingPolicy.parse({})),capacity:service.mode==='SCHEDULED_CAPACITY'?service.capacity:1,
    prepMinutes:0,cleanupMinutes:0,travelMinutes:0,
  }};
  const [draft,setDraft]=useState(initial);
  const limits=tourDateLimits(data.blocks,target);
  const tour=service?.mode==='SCHEDULED_CAPACITY'||service?.mode==='EXCLUSIVE_RESOURCE_SLOT';
  const first=limits[0]?wallMinute(limits[0].end,data.timezone).slice(0,10):'';
  const last=limits[1]?changeDay(wallMinute(limits[1].start,data.timezone).slice(0,10),-1):'';
  const initialDates={limited:!!limits.length,first,last};
  const [dates,setDates]=useState(initialDates);
  const [issue,setIssue]=useState('');
  function change(patch:Partial<CalendarSchedule>){
    setIssue('');onEdit();setDraft({...draft,...patch});
  }
  function submit(e:FormEvent){
    e.preventDefault();
    const parsed=CalendarSchedule.safeParse(draft);
    if(!parsed.success){setIssue(parsed.error.issues[0]?.message||'Review the hours and limits.');return;}
    let tourDates:TourDates|undefined;
    if(limits.length&&limits.length!==2){setIssue('The saved package dates are incomplete. Reload the schedule.');return;}
    const previous:TourDates['previous']=limits.length?[limits[0]!.id,limits[1]!.id]:null;
    if(dates.limited&&(dates.first!==first||dates.last!==last||!previous)){
      const start=toInstant(dates.first+'T00:00',data.timezone);
      const end=dates.last&&toInstant(changeDay(dates.last,1)+'T00:00',data.timezone);
      if(!start||!end||start>=end||!service||Date.parse(end)-Date.parse(start)<service.durationMinutes*60000){
        setIssue('Choose valid package dates that fit the trip. Both midnights must exist exactly once.');return;
      }
      tourDates={previous,next:{start,end}};
    }else if(!dates.limited&&previous)tourDates={previous,next:null};
    save({...receipt(data),action:'schedule',schedule:parsed.data,...(tourDates?{tourDates}:{})});
  }
  return <form onSubmit={submit}><fieldset className="calendar-fields" disabled={disabled}>
    <p>{!saved?'No schedule saved. ':''}{scope.scope==='business'?
      'Unchecked days are closed. Save the business hours and a policy for each offering to enable checks.':
      'Leave every day unchecked to follow business hours. A custom week narrows those hours to checked days.'}
      {' '}Closing at 00:00 means midnight at the end of the day.</p>
    {resource&&<p>{resource.active&&!resource.maintenance?'':'This resource is unavailable. '}
      Capacity {resource.capacity} · Turnaround {resource.turnaroundMinutes} min</p>}
    {service&&<p>{service.rental?'Rental period':'Duration'} {service.durationMinutes} min · Turnaround {service.turnaroundMinutes} min.
      {' '}<Link to="/services">Review duration and turnaround</Link></p>}
    {(tour||limits.length>0)&&<>
      <label className="calendar-toggle"><input type="checkbox" checked={dates.limited}
        onChange={e=>{change({});setDates({...dates,limited:e.target.checked});}}/>Limit package dates</label>
      {dates.limited?<><p>The whole trip and any setup or cleanup must fit these dates in {data.timezone}. The package keeps its own price.
        Multi-day trips use elapsed minutes and need continuous hours, including nights.</p>
        <div className="calendar-grid">
          <label>First package date<input type="date" value={dates.first} required min="1900-01-01" max="9998-12-30"
            onChange={e=>{change({});setDates({...dates,first:e.target.value});}}/></label>
          <label>Last package date<input type="date" value={dates.last} required min={dates.first||'1900-01-01'} max="9998-12-30"
            onChange={e=>{change({});setDates({...dates,last:e.target.value});}}/></label>
        </div></>:!!limits.length&&<p>Saving will remove the package date limits. Your regular schedule will still apply.</p>}
    </>}
    <h3>Weekly hours</h3>
    {[1,2,3,4,5,6,0].map(weekday=>{
      const span=draft.windows.find(w=>w.weekday===weekday),name=dayNames[weekday]!;
      const full=span?.startMinute===0&&span.endMinute===1440;
      const update=(hours?:Span)=>change({windows:[...draft.windows.filter(w=>w.weekday!==weekday),...(hours?[{...hours,weekday}]:[])]});
      return <div className="calendar-day" key={weekday}>
        <label className="calendar-toggle"><input aria-label={name} type="checkbox" checked={!!span}
          onChange={e=>update(e.target.checked?blankHours:undefined)}/>{name}</label>
        {span&&<>
          <Hours span={span} start={name+' start'} end={name+' end'} onChange={update}/>
          <label className="calendar-toggle"><input aria-label={name+' full day'} type="checkbox" checked={full}
            onChange={e=>update(e.target.checked?{startMinute:0,endMinute:1440}:blankHours)}/>Full day</label>
        </>}
      </div>;
    })}
    <h3>Special hours</h3><p>These hours replace the weekly hours for this schedule on the selected date.</p>
    {draft.special.map((s,i)=>{
      const update=(v:Partial<typeof s>)=>change({special:draft.special.map((row,j)=>i===j?{...row,...v}:row)});
      return <div key={i} className="calendar-day">
        <label>Special date {i+1}<input type="date" value={s.date} required aria-label={'Special date '+(i+1)}
          onChange={e=>update({date:e.target.value})}/></label>
        <Hours span={s} onChange={update} start={'Special start '+(i+1)} end={'Special end '+(i+1)}/>
        <button type="button" aria-label={'Remove special date '+(i+1)}
          onClick={()=>change({special:draft.special.filter((_,j)=>i!==j)})}>Remove</button>
      </div>;
    })}
    <button type="button" disabled={draft.special.length>=100}
      onClick={()=>change({special:[...draft.special,{date:'',...blankHours}]})}>Add special date</button>
    {draft.policy&&<>
      <h3>Booking limits</h3><p>{service?.rental?'Each rental requires one eligible vehicle or item for the full period. Pickup and return must fall within opening hours.':
        'Capacity is also limited by eligible resources.'}
        {(!service?.rental&&service?.detailing?.serviceMode!=='Shop'||!!draft.policy.travelMinutes)&&' Travel time applies on both sides.'}</p>
      <div className="calendar-grid">{policyFields.map(([key,label,min,max])=>{
        if(key==='capacity'&&service?.rental)return null;
        if(key==='travelMinutes'&&!draft.policy?.travelMinutes&&(service?.rental||service?.detailing?.serviceMode==='Shop'))return null;
        const value=draft.policy![key];
        return <label key={key}>{label}<input aria-label={label} type="number" required min={min} max={max}
          value={Number.isFinite(value)?value:''} onChange={e=>change({policy:{...draft.policy!,[key]:e.target.valueAsNumber}})}/></label>;
      })}</div>
    </>}
    {issue&&<p role="alert">{issue}</p>}
    <div className="calendar-actions"><button className="calendar-primary" type="submit">Save schedule</button>
      <button type="button" onClick={()=>{cancel();setIssue('');setDraft(initial);setDates(initialDates);}}>Cancel edits</button></div>
  </fieldset></form>;
}

function Blocks({data,disabled,save,onEdit,cancel,editing,serviceId}:Props&{cancel:()=>void;editing:boolean}){
  const [target,setTarget]=useState(serviceId??'business');
  const [error,setError]=useState('');
  const scope=scopeOf(data,serviceId??target);
  const blocks=data.blocks.filter(b=>!isTourDateClosure(b)&&(!serviceId||b.scope==='service'&&b.targetId===serviceId));
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const values=new FormData(e.currentTarget);
    const start=toInstant(String(values.get('start')),data.timezone),end=toInstant(String(values.get('end')),data.timezone);
    if(!start||!end||start>=end){
      setError('Choose an end after the start. Avoid missing or repeated local times during clock changes.');return;
    }
    setError('');
    save({...receipt(data),action:'block',block:{...scope,start,end,label:String(values.get('label')),
      kind:scope.scope!=='resource'?'closure':values.get('kind')==='maintenance'?'maintenance':'unavailable'}});
  }
  return <section className="catalog-body"><div className="catalog-heading"><h2>Closures and maintenance</h2></div>
    <form key={data.revision} onSubmit={submit} onChange={()=>{setError('');onEdit();}}>
      <fieldset className="calendar-fields" disabled={disabled}>
        <div className="calendar-grid">
          {serviceId?<p>Block for {targetName(data,serviceId)}</p>:
          <label>Block for<select aria-label="Block for" value={target} onChange={e=>setTarget(e.target.value)}><Options data={data}/></select></label>}
          <label>Block type<select key={scope.scope} name="kind" aria-label="Block type">
            {scope.scope==='resource'?<><option value="maintenance">Maintenance</option>
              <option value="unavailable">Unavailable</option></>:<option value="closure">Closure</option>}
          </select></label>
          <label>Starts<input type="datetime-local" name="start" required/></label>
          <label>Ends<input type="datetime-local" name="end" required/></label>
          <label>Reason<input name="label" maxLength={140} required pattern=".*\S.*"/></label>
        </div>
        {error&&<p role="alert">{error}</p>}
        <div className="calendar-actions">
          <button type="submit" className="calendar-primary">Add block</button>
          {editing&&<button type="button" onClick={e=>{e.currentTarget.form?.reset();cancel();setTarget('business');setError('');}}>Cancel block</button>}
        </div>
      </fieldset>
    </form>
    {!blocks.length&&<p className="catalog-message">No scheduled blocks.</p>}
    {blocks.map(b=><article key={b.id} className="catalog-heading">
      <div><h3>{b.label}</h3><p>{targetName(data,b.targetId)} · {b.kind}</p>
        <p>{instantLabel(b.start,data.timezone)} – {instantLabel(b.end,data.timezone)}</p></div>
      <button disabled={disabled||editing} onClick={()=>save({...receipt(data),action:'remove',blockId:b.id})}>Remove block</button>
    </article>)}
  </section>;
}
