import {useEffect,useRef,useState,type FormEvent} from 'react';
import {dateAttributes,JourneyCalendar,type CalendarDesign} from '@lumin/flow-ui/src/journey-calendar';
import type {InventoryService,OwnerCalendar} from '@lumin/contracts';
import type {OwnerJourney} from '@lumin/workflow';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {instantLabel,toInstant} from './calendar-time';
import './journey-availability.css';

type Props={
  tenantId:string;
  service:InventoryService;
  workspace:Pick<OwnerJourney,'calendarRevision'|'inventoryRevision'|'timezone'>;
  client:Pick<RuntimeClient['settings'],'calendar'|'checkCalendar'>;
  disabled:boolean;
  design?:CalendarDesign;
};
type Result={range:string;options:string[]};
const missingSchedule='Save a schedule for this offering before checking dates.';

// Read only. The calendar API verifies the chosen start and resolves buffers,
// maintenance and capacity. Never infer availability from an empty events array.
export function JourneyAvailability({tenantId,service,workspace,client,disabled,design='native'}:Props){
  const [open,expand]=useState(false);
  const [picker,setPicker]=useState<{today:number;min:number;max:number;step:number;interval:number}>();
  const [selected,pick]=useState('');
  const [attempt,retry]=useState(0);
  const [calendarError,warn]=useState('');
  const custom=design!=='native';
  const [proof,show]=useState<Result>();
  const [error,fail]=useState('');
  const [busy,wait]=useState(false);
  const sequence=useRef(0),checking=useRef(false);
  const zone=workspace.timezone;
  function verify(snapshot:OwnerCalendar){
    if(snapshot.tenantId!==tenantId||snapshot.inventory.tenantId!==tenantId||
      snapshot.timezone!==zone||snapshot.inventory.revision!==workspace.inventoryRevision||
      snapshot.revision!==workspace.calendarRevision||
      !snapshot.inventory.services.some(s=>s.id===service.id&&s.active))throw new SettingsError('stale');
    return snapshot.schedules.find(s=>s.scope==='service'&&s.targetId===service.id)?.policy;
  }
  // Use the server's business day and saved horizon only as navigation bounds.
  // Every selected time still needs a fresh check, including on a previously visited day.
  useEffect(()=>{
    if(!open||!custom||!service.active)return;
    let active=true;
    setPicker(undefined);warn('');
    void client.calendar(tenantId,null,1).then(snapshot=>{
      if(!active)return;
      const policy=verify(snapshot);
      if(!policy){warn(missingSchedule);return;}
      const today=Date.parse(snapshot.date+'T00:00:00Z')/86400000;
      setPicker({today,min:today,max:today+policy.horizonDays,step:1,interval:policy.slotIntervalMinutes});
    }).catch(e=>{
      if(active)warn(problem(e));
    });
    return ()=>{active=false;};
  },[attempt,client,tenantId,service.id,service.active,open,custom,zone,workspace.inventoryRevision,workspace.calendarRevision]);
  function problem(e:unknown){
    const kind=e instanceof SettingsError?e.kind:'dependency';
    return kind==='stale'?'The catalog or calendar changed. Refresh the journey before checking again.':
      kind==='session'?'Sign in again to check this calendar.':
      kind==='forbidden'?'The business owner must authorize calendar access.':
      kind==='invalid'?'Review the time and booking details, then try again.':
      'Could not verify availability. Check the saved schedule and try again.';
  }
  function clear(){show(undefined);fail('');}
  function cancel(){
    sequence.current++;checking.current=false;wait(false);clear();
  }
  useEffect(()=>{
    function invalidate(){if(document.hidden)cancel();}
    document.addEventListener('visibilitychange',invalidate);
    return ()=>{sequence.current++;document.removeEventListener('visibilitychange',invalidate);};
  },[]);
  useEffect(()=>{
    if(!proof)return;
    const timer=setTimeout(()=>{show(undefined);fail('Availability can change. Check this time again.');},30000);
    return ()=>clearTimeout(timer);
  },[proof]);
  async function check(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(disabled||checking.current||!service.active)return;
    clear();
    if(custom&&!picker)return;
    const fields=new FormData(e.currentTarget);
    const local=(custom?selected+'T':'')+String(fields.get('start'));
    const start=toInstant(local,zone);
    if(!start){fail('Choose a valid time outside skipped or repeated minutes in '+zone+'.');return;}
    const quantity=Number(fields.get('quantity')??1),periods=Number(fields.get('periods')??1);
    const ticket=++sequence.current;
    checking.current=true;wait(true);
    try{
      const snapshot=await client.calendar(tenantId,local.slice(0,10),1);
      if(ticket!==sequence.current)return;
      if(!verify(snapshot)){fail(missingSchedule);return;}
      const result=await client.checkCalendar(tenantId,{serviceId:service.id,start,quantity,periods,resourceId:null},snapshot);
      if(ticket!==sequence.current)return;
      const options=result.options.map(option=>{
        const resource=snapshot.inventory.resources.find(r=>r.id===option.resourceId&&r.active&&!r.maintenance);
        if(option.resourceId&&!resource)throw new SettingsError('stale');
        const unit=service.mode==='SCHEDULED_CAPACITY'?'seat':'unit';
        return (resource?.name??service.name)+' · '+option.remaining+' '+unit+(option.remaining===1?'':'s')+' free before booking';
      });
      show({range:instantLabel(result.start,zone)+' – '+instantLabel(result.end,zone),options});
    }catch(e){
      if(ticket!==sequence.current)return;
      fail(problem(e));
    }finally{if(ticket===sequence.current){checking.current=false;wait(false);}}
  }
  return <details className="jc-panel jc-availability" onToggle={e=>{expand(e.currentTarget.open);if(!e.currentTarget.open)cancel();}}>
    <summary>Check availability <span>{zone}</span></summary>
    <p>{service.name} · Uses saved hours and capacity. Checking a time does not hold it or test payment.</p>
    {service.active?<form onSubmit={check} onChange={clear}>
      {custom&&open&&!picker&&(calendarError?<div>
        <p role="alert">{calendarError}</p><button type="button" onClick={()=>retry(n=>n+1)}>Retry calendar</button>
      </div>:<p role="status">Loading the saved calendar…</p>)}
      {custom&&picker&&<fieldset className="adapted-journey" disabled={busy||disabled}>
        <div className="journey-surface">
          <JourneyCalendar design={design} label="Booking date" value={selected} bounds={picker}
            choose={day=>{clear();pick(day);}}/>
          <p>Saved start interval · {picker.interval} minutes. Select a date and check the exact time below.</p>
        </div>
      </fieldset>}
      <fieldset disabled={busy||disabled||(custom&&!picker)}>
        {custom&&picker&&<label>Booking date<input type="date" value={selected} required
          {...dateAttributes(picker)} onChange={e=>pick(e.currentTarget.value)}/></label>}
        <label>Start time in {zone}<input name="start" type={custom?'time':'datetime-local'} required/></label>
        {['SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT'].includes(service.mode)&&
          <label>Guests<input name="quantity" type="number" defaultValue={1} required min={1} max={service.capacity}/></label>}
        {service.rental&&<label>Rental periods<input name="periods" type="number" defaultValue={service.rental.minPeriods}
          required min={service.rental.minPeriods} max={service.rental.maxPeriods}/></label>}
        <button type="submit" className="journey-primary">{busy?'Checking…':'Check this time'}</button>
      </fieldset>
      <div role="status" aria-atomic="true">
        {busy&&'Checking the saved calendar…'}
        {proof&&<><strong>{proof.options.length?'Available':'Not available'}</strong>
          <p>{proof.range}</p>{proof.options.map((value,i)=><p key={i}>{value}</p>)}</>}
      </div>
      {error&&<p role="alert">{error}</p>}
    </form>:<p>This offering is inactive. Activate it in Services before checking availability.</p>}
  </details>;
}
