import {useEffect,useRef,useState,type FormEvent} from 'react';
import type {RuntimeClient} from '@lumin/runtime-client';
import type {CalendarProof,OwnerCalendar} from '@lumin/contracts';
import {toInstant,instantLabel} from './calendar-time';
import {SettingsError} from '@lumin/runtime-client';

export function AvailabilityCheck({data,client}:{data:OwnerCalendar;client:RuntimeClient['settings']}){
  const services=data.inventory.services.filter(s=>s.active&&s.mode!=='RESERVATION_GROUP');
  const [id,setId]=useState(services[0]?.id||'');
  const [error,setError]=useState('');
  const [proof,setProof]=useState<CalendarProof>();
  const [busy,setBusy]=useState(false);
  const pending=useRef(false);
  const service=services.find(s=>s.id===id);
  function clear(){setError('');setProof(undefined);}
  useEffect(()=>{
    if(!proof)return;
    const expire=()=>{setProof(undefined);setError('This result is no longer current. Check the time again.');};
    const timer=setTimeout(expire,30000);
    document.addEventListener('visibilitychange',expire);
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',expire);};
  },[proof]);
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!service||pending.current)return;
    clear();
    const fields=new FormData(e.currentTarget),start=toInstant(String(fields.get('start')),data.timezone);
    if(!start){setError('Choose a valid local time outside skipped or repeated minutes.');return;}
    pending.current=true;setBusy(true);
    try{
      const result=await client.checkCalendar(data.tenantId,{serviceId:id,start,resourceId:null,
        periods:Number(fields.get('periods')??1),quantity:Number(fields.get('quantity')??1)},data);
      if(result.options.some(o=>o.resourceId&&!data.inventory.resources.some(r=>r.id===o.resourceId&&r.active&&!r.maintenance))){
        setError('The resource list changed. Reload before checking again.');return;
      }
      setProof(result);
    }catch(e){
      setError(e instanceof SettingsError&&e.kind==='session'?'Sign in again to check availability.':
        e instanceof SettingsError&&e.kind==='stale'?'The schedule or catalog changed. Reload the page and check again.':
        e instanceof SettingsError&&e.kind==='forbidden'?'Only a business owner can check this calendar.':
        'We could not verify this time. Review the saved schedule and try again.');
    }finally{pending.current=false;setBusy(false);}
  }
  return <section className="catalog-body">
    <div className="catalog-heading"><h2>Check a time</h2></div>
    {!service?<p className="catalog-message">No active offerings to check.</p>:
      <form onSubmit={submit} onChange={clear}>
        <fieldset className="calendar-fields" disabled={busy}>
          <p>Uses the saved hours in {data.timezone}. A check does not hold a place.</p>
          <div className="calendar-grid">
            <label>Check offering<select aria-label="Check offering" value={id} onChange={e=>setId(e.target.value)}>
              {services.map(s=><option value={s.id} key={s.id}>{s.name}</option>)}
            </select></label>
            <label>Start time<input type="datetime-local" name="start" required/></label>
            {service.rental&&<label>Rental periods<input key={id} name="periods" type="number" required
              min={service.rental.minPeriods} max={service.rental.maxPeriods} defaultValue={service.rental.minPeriods}/></label>}
            {['SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT'].includes(service.mode)&&
              <label>Quantity<input key={id} name="quantity" type="number" required min={1} max={service.capacity} defaultValue={1}/></label>}
          </div>
          <button type="submit" className="calendar-primary">{busy?'Checking…':'Check availability'}</button>
          {(proof||error)&&<div role="status">
            <h3>{!proof?'Could not verify':proof.options.length?'Available':'Not available'}</h3>
            {error&&<p role="alert">{error}</p>}
            {proof&&<p>{instantLabel(proof.start,data.timezone)} – {instantLabel(proof.end,data.timezone)}</p>}
            {proof?.options.map(o=><p key={o.resourceId||'capacity'}>
              <strong>{data.inventory.resources.find(r=>r.id===o.resourceId)?.name??service.name}</strong>
              {' · '}{o.remaining} {o.remaining===1?'unit':'units'} free before booking.
              {' '}Occupied range including buffers {instantLabel(o.occupiedStart,data.timezone)} – {instantLabel(o.occupiedEnd,data.timezone)}
            </p>)}
          </div>}
        </fieldset>
      </form>}
  </section>;
}
