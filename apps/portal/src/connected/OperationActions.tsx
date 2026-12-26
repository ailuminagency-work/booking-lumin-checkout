import {useEffect,useRef,useState,type FormEvent} from 'react';
import {Link} from 'react-router-dom';
import {formatMoney,PreviewOwnerMove,type MovePreview,type OperationAction,type OperationBooking} from '@lumin/contracts';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {instantLabel,toInstant,wallMinute} from './calendar-time';
import type {Workspace} from './OwnerOperationsPage';

type Props=Workspace&{booking:OperationBooking;client:RuntimeClient['settings']};
type Move='reschedule'|'extend';
type ActionProps=Props&{close:()=>void};
const labels:Record<OperationAction,[string,string]>={
  arrive:['Mark arrived','Confirm arrival'],
  dispatch:['Dispatch','Confirm dispatch'],
  start:['Start job','Confirm start'],
  checkIn:['Check in','Confirm check-in'],
  complete:['Complete','Confirm completion'],
  pickup:['Record pickup','Confirm pickup'],
  return:['Record return','Confirm return'],
  cancel:['Cancel booking','Confirm cancellation'],
  note:['Add note','Save note'],
  reschedule:['Reschedule','Confirm reschedule'],
  extend:['Extend rental','Confirm extension'],
};

function HandoverNotice({booking:b,data}:Pick<Props,'booking'|'data'>){
  const reference=b.blockedBy??b.nextReference;
  if(!reference)return null;
  const related=data.bookings.find(item=>item.reference===reference&&item.id!==b.id);
  const target=related?<Link to={'/bookings/'+related.id}>{reference}</Link>:<strong>{reference}</strong>;
  return <div role="note" className="handover-notice">
    {b.blockedBy?<>Pickup is unavailable until the vehicle on booking {target} is returned. Check its turnaround and maintenance before pickup.</>:
      <>A late return or required maintenance could affect booking {target}. Check that reservation and reschedule or cancel it if necessary.</>}
  </div>;
}

function Transition({action,booking:b,data,saving,save,close}:ActionProps&{action:Exclude<OperationAction,Move>}){
  const [issue,setIssue]=useState('');
  const pickup=action==='pickup',handover=pickup||action==='return';
  const minimum=pickup?b.odometer:b.startOdometer;
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const fields=new FormData(e.currentTarget);
    const note=String(fields.get('note')??'').trim();
    if(!note&&action==='note'){setIssue('Enter a note.');return;}
    const request={bookingId:b.id,revision:b.revision,action,note:note||undefined};
    if(handover){
      const at=toInstant(String(fields.get('at')),data.timezone);
      if(!at){setIssue('Enter a valid, unambiguous time in '+data.timezone+'.');return;}
      const odometer=Number(fields.get('odometer'));
      const maintenanceAt=pickup?b.maintenanceAt??fields.get('maintenanceAt'):null;
      if(maintenanceAt!==null&&maintenanceAt!==''&&Number(maintenanceAt)<=odometer){
        setIssue('The maintenance threshold must be above the starting odometer. Check the reading before pickup.');return;
      }
      save({...request,at,odometer,...(maintenanceAt?{maintenanceAt:Number(maintenanceAt)}:{})});
    }else save(request);
  }
  return <form onSubmit={submit} className="inventory-editor">
    <fieldset disabled={saving}>
      <legend>{labels[action][0]} · {b.reference}</legend>
      {action==='cancel'&&<p>This releases the remaining allocation. The payment record stays unchanged.</p>}
      {action==='complete'&&<p>Mark this booking complete. The payment record stays unchanged.</p>}
      {issue&&<p role="alert">{issue}</p>}
      {handover&&<p>Use local time in {data.timezone}. {minimum!==null&&<>Last recorded reading · {minimum} km.</>}</p>}
      <div className="inventory-fields">
        {handover&&<>
          <label>{pickup?'Pickup time':'Return time'}<input type="datetime-local" name="at" required
            defaultValue={wallMinute(data.now,data.timezone)}/></label>
          <label>{pickup?'Starting':'Ending'} odometer (km)<input type="number" name="odometer" inputMode="numeric"
            required min={minimum??0} max={10000000} step={1}/></label>
          {pickup&&(b.maintenanceAt!==null?<p>Existing vehicle maintenance threshold · {b.maintenanceAt} km</p>:
            <label>Maintenance due at (km)<input type="number" name="maintenanceAt" inputMode="numeric"
              min={1} max={10000000} step={1}/></label>)}
        </>}
        <label>{action==='cancel'?'Reason':'Internal note'}<input name="note" required={action==='note'} maxLength={1000}/></label>
      </div>
      <div className="inventory-actions">
        <button type="submit" className="inventory-primary">{labels[action][1]}</button>
        <button type="button" onClick={close}>Back</button>
      </div>
    </fieldset>
  </form>;
}

function MoveForm({action,booking:b,client,data,saving,close,save,fail,clear}:ActionProps&{action:Move}){
  const [date,setDate]=useState(wallMinute(b.start,data.timezone).slice(0,10));
  const [periods,setPeriods]=useState(String(b.periods+1));
  const [checking,setChecking]=useState(false);
  const [result,setResult]=useState<{request:PreviewOwnerMove;preview:MovePreview}>();
  const [selection,setSelection]=useState<number>();
  const [issue,setIssue]=useState('');
  const mounted=useRef(false),busy=useRef(false);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  const reset=()=>{setResult(undefined);setSelection(undefined);setIssue('');clear();};
  async function check(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy.current||saving)return;
    reset();
    const parsed=PreviewOwnerMove.safeParse({action,bookingId:b.id,revision:b.revision,
      ...(action==='extend'?{periods:Number(periods)}:{date})});
    if(!parsed.success){setIssue('Check the date or total rental periods.');return;}
    busy.current=true;setChecking(true);
    try{
      const preview=await client.previewOwnerMove(data.tenantId,parsed.data);
      if(!mounted.current)return;
      if(preview.tenantId!==data.tenantId||preview.bookingId!==b.id||preview.revision!==b.revision)
        throw new SettingsError('stale');
      setResult({request:parsed.data,preview});
    }catch(e){
      if(!mounted.current)return;
      if(e instanceof SettingsError&&['session','forbidden','stale','unsupported'].includes(e.kind))fail(e);
      else setIssue(e instanceof SettingsError&&e.kind==='invalid'?'Check the date and rental limits.':
        'Availability could not be verified. Check your connection and try again.');
    }finally{
      busy.current=false;
      if(mounted.current)setChecking(false);
    }
  }
  const time=(iso:string)=>instantLabel(iso,data.timezone);
  const preview=result?.preview;
  const options=preview?.options??[];
  const option=selection===undefined?undefined:options[selection];
  const conflict=preview?.issue==='CONFLICT'||!preview?.issue&&!options.length;
  const payable=preview&&(preview.due>0||preview.issue==='PAYMENT_REQUIRED');
  return <div className="inventory-editor">
    <form onSubmit={check}>
      <fieldset disabled={checking||saving}>
        <legend>{labels[action][0]} · {b.reference}</legend>
        <p>Current schedule · {time(b.start)} – {time(b.end)} · {b.resourceName}</p>
        {action==='reschedule'?<label>New date<input type="date" required value={date} onChange={e=>{reset();setDate(e.target.value);}}/></label>:
          <>
            <p>Enter the new total number of periods. This rental covers {b.periods} periods of {b.periodMinutes} minutes.</p>
            <label>Rental periods<input type="number" min={b.periods+1} max={b.maxPeriods} required value={periods}
              onChange={e=>{reset();setPeriods(e.target.value);}}/></label>
          </>}
        <div className="inventory-actions">
          <button type="submit">Check availability</button>
          <button type="button" onClick={close}>Back</button>
        </div>
      </fieldset>
    </form>
    {checking&&<p role="status">Checking the full occupied interval…</p>}
    {issue&&<p role="alert">{issue}</p>}
    {preview&&(conflict?<p role="alert">Conflict. No availability for this change. The original schedule is unchanged.</p>:
      preview.issue==='PRICE_CHANGED'?<p role="alert">The price changed. The current booking and payment are unchanged.</p>:
      payable?<p role="alert">Additional payment required{preview.due>0?' · '+formatMoney({amount:preview.due,currency:preview.currency},'en-US','code'):''}. The current booking and payment are unchanged.</p>:
      <form onSubmit={e=>{e.preventDefault();if(option&&result)save({...result.request,option});}}>
        <fieldset disabled={saving}>
          <legend>Choose a new schedule</legend>
          <p role="status">The existing allocation stays in place until you confirm. The payment record stays unchanged.</p>
          {options.map((item,index)=><label className="inventory-box" key={index}>
            <input required type="radio" name="option" checked={selection===index} onChange={()=>setSelection(index)}/>
            <span>{time(item.start)} – {time(item.end)}{item.resourceName?' · '+item.resourceName:''}
              {(item.start!==item.occupiedStart||item.end!==item.occupiedEnd)&&<small>
                Occupied {time(item.occupiedStart)} – {time(item.occupiedEnd)}
              </small>}
            </span>
          </label>)}
          <button className="inventory-primary" type="submit" disabled={!option}>{labels[action][1]}</button>
        </fieldset>
      </form>)}
  </div>;
}

export function BookingActions(props:Props){
  const {booking,saving,clear}=props;
  const [action,setAction]=useState<OperationAction>();
  const trigger=useRef<OperationAction>(),panel=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(action)panel.current?.querySelector<HTMLElement>('input,button')?.focus();
    else if(trigger.current)panel.current?.querySelector<HTMLButtonElement>('[data-action="'+trigger.current+'"]')?.focus();
  },[action]);
  function close(){if(!saving){clear();setAction(undefined);}}
  if(action)return <div data-testid="operations-action" ref={panel} onKeyDown={e=>{if(e.key==='Escape')close();}}>
    <HandoverNotice {...props}/>
    {action==='reschedule'||action==='extend'?<MoveForm {...props} close={close} action={action}/>:
      <Transition {...props} close={close} action={action}/>}
  </div>;
  const actions=booking.actions.filter(a=>a!=='pickup'||!booking.blockedBy);
  return <><HandoverNotice {...props}/>{actions.length>0&&<div ref={panel} className="inventory-actions operations-actions">
    {actions.map(a=><button type="button" key={a} disabled={saving} data-action={a}
      className={a!=='note'&&a!=='cancel'&&a!=='reschedule'&&a!=='extend'?'inventory-primary':''}
      onClick={()=>{clear();trigger.current=a;setAction(a);}}>{labels[a][0]}</button>)}
  </div>}</>;
}
