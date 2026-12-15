import {useEffect,useRef,useState} from 'react';
import {Link,useLocation,useSearchParams} from 'react-router-dom';
import {CalendarDate,SaveOwnerCalendar,type OwnerCalendar} from '@lumin/contracts';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {CalendarView} from './CalendarView';
import {CalendarScheduleEditor} from './CalendarScheduleEditor';
import {AvailabilityCheck} from './AvailabilityCheck';
import './service-catalog.css';
import './owner-calendar.css';

type Props={client:RuntimeClient['settings'];tenantId:string;role?:string};
const messages={
  stale:'The schedule changed or conflicts with a commitment. Reload and review it before trying again.',
  invalid:'Check the dates, hours and limits. We could not apply this request.',
  forbidden:'Only a current business owner can manage the calendar.',
  session:'Your session expired. Sign in again to review the calendar.',
  unknown:'Save outcome unknown. Reload and check the schedule before making another change.',
  dependency:'We could not verify the schedule. Check your connection and try again.',
  unsupported:'Calendar management is unavailable for this business.',
};
export function calendarError(e:unknown){
  return messages[e instanceof SettingsError?e.kind:'dependency'];
}

export function OwnerCalendarPage(props:Props){
  const {pathname}=useLocation();
  const [params]=useSearchParams();
  const settings=pathname.replace(/\/+$/,'')!=='/calendar';
  const date=settings?null:params.get('date');
  const days=!settings&&params.get('view')==='week'?7:1;
  if(props.role!=='BUSINESS_OWNER')return <p role="alert">{messages.forbidden}</p>;
  if(date!==null&&!CalendarDate.safeParse(date).success)return <p role="alert">
    Check the calendar date. <Link to="/calendar">Return to today</Link></p>;
  return <CalendarContent {...props} key={[props.tenantId,pathname,date,days].join('/')} settings={settings} date={date} days={days}/>;
}

function CalendarContent({client,tenantId,settings,date,days}:Props&{settings:boolean;date:string|null;days:1|7}){
  const [snapshot,setSnapshot]=useState<OwnerCalendar>();
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [saved,setSaved]=useState(false);
  const [error,setError]=useState('');
  const [locked,setLocked]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const writing=useRef(false);
  const notice=useRef<HTMLDivElement>(null);
  const reload=()=>setAttempt(n=>n+1);
  useEffect(()=>{
    let active=true;
    setLoading(true);setSaved(false);setError('');setSnapshot(undefined);
    client.calendar(tenantId,date,days).then(value=>{
      if(active){setSnapshot(value);setLocked(false);}
    }).catch(e=>{if(active)setError(calendarError(e));}).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[client,tenantId,date,days,attempt]);
  useEffect(()=>{
    if(!loading&&!saving&&(saved||error))notice.current?.focus();
  },[loading,saving,saved,error]);
  async function save(input:SaveOwnerCalendar){
    if(writing.current||locked||!snapshot)return;
    setSaved(false);setError('');
    const request=SaveOwnerCalendar.safeParse(input);
    if(!request.success){setError(request.error.issues[0]?.message||messages.invalid);return;}
    writing.current=true;setSaving(true);
    try{
      const result=await client.saveCalendar(tenantId,request.data,date,days);
      setSnapshot(result);setSaved(true);
    }catch(e){
      setError(calendarError(e));setLocked(!(e instanceof SettingsError&&e.kind==='invalid'));
      if(e instanceof SettingsError&&(e.kind==='session'||e.kind==='forbidden'))setSnapshot(undefined);
    }finally{writing.current=false;setSaving(false);}
  }
  return <section className="owner-catalog owner-calendar">
    <header className="catalog-header"><div>
      <p className="catalog-kicker">{settings?'Business settings':'Bookings'}</p>
      <h1>{settings?'Availability settings':'Calendar'}</h1>
      {snapshot&&<p>Times in {snapshot.timezone}</p>}
    </div><nav>
      {settings?<><Link to="/settings">Settings</Link><Link to="/calendar">Calendar</Link></>:
        <><Link to="/bookings">Bookings</Link><Link to="/settings/availability">Availability settings</Link></>}
    </nav></header>
    {loading&&<p role="status">Loading your calendar…</p>}
    {saving&&<p role="status">Saving and checking the recorded changes…</p>}
    {(error||saved)&&<div tabIndex={-1} ref={notice} className="calendar-notice">
      {saved?<span role="status">Saved and verified.</span>:<span role="alert">{error}</span>}
      {error&&(!snapshot||locked)&&<button onClick={reload}>{snapshot?'Reload schedule':'Retry'}</button>}
    </div>}
    {snapshot&&!loading&&<>
      {settings?<CalendarScheduleEditor data={snapshot} save={save} disabled={saving||locked}
        onEdit={()=>{setSaved(false);if(!locked)setError('');}}/>:
        <CalendarView data={snapshot} reload={reload}/>}
      {!saving&&!locked&&<AvailabilityCheck key={snapshot.revision} data={snapshot} client={client}/>}
    </>}
  </section>;
}
