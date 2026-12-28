import {useEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {SaveOwnerCalendar,type OwnerCalendar} from '@lumin/contracts';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {CalendarScheduleEditor} from './CalendarScheduleEditor';
import {calendarError} from './OwnerCalendarPage';

type CalendarClient=Pick<RuntimeClient['settings'],'calendar'|'saveCalendar'>;

export function ConnectedServiceScheduling({client,tenantId,serviceId}:{client:CalendarClient;tenantId:string;serviceId:string}){
  const [snapshot,setSnapshot]=useState<OwnerCalendar>();
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [saved,setSaved]=useState(false);
  const [error,setError]=useState('');
  const [locked,setLocked]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const writing=useRef(false);
  const {calendar,saveCalendar}=client;
  useEffect(()=>{
    let active=true;
    setLoading(true);setSaved(false);setError('');setSnapshot(undefined);
    calendar(tenantId,null,1).then(value=>{
      if(!active)return;
      if(value.tenantId!==tenantId){setError(calendarError(new SettingsError('forbidden')));return;}
      setSnapshot(value);setLocked(false);
    }).catch(e=>{if(active)setError(calendarError(e));}).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[calendar,tenantId,serviceId,attempt]);
  async function save(input:SaveOwnerCalendar){
    if(writing.current||locked||!snapshot)return;
    setSaved(false);setError('');
    const request=SaveOwnerCalendar.safeParse(input);
    if(!request.success){setError(request.error.issues[0]?.message||'Check the dates, hours and limits.');return;}
    writing.current=true;setSaving(true);
    try{
      const result=await saveCalendar(tenantId,request.data,null,1);
      if(result.tenantId!==tenantId)throw new SettingsError('unknown');
      setSnapshot(result);setSaved(true);
    }catch(e){
      setError(calendarError(e));
      setLocked(!(e instanceof SettingsError&&e.kind==='invalid'));
    }finally{writing.current=false;setSaving(false);}
  }
  return <div className="connected-service-scheduling owner-calendar">
    <p>Business hours stay on Calendar. These controls save this service’s hours, exceptions, and capacity.</p>
    {loading&&<p role="status">Loading this service schedule…</p>}
    {saving&&<p role="status">Saving and checking the recorded changes…</p>}
    {saved&&<p role="status">Saved and verified.</p>}
    {error&&<p role="alert">{error}</p>}
    {error&&(!snapshot||locked)&&<button type="button" onClick={()=>setAttempt(value=>value+1)}>{snapshot?'Reload schedule':'Retry'}</button>}
    {snapshot&&!loading&&<CalendarScheduleEditor data={snapshot} save={save} disabled={saving||locked} serviceId={serviceId}
      onEdit={()=>{setSaved(false);if(!locked)setError('');}}/>}
    <p><Link to="/calendar">Open Calendar</Link></p>
  </div>;
}
