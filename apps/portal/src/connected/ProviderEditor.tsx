import {useEffect,useRef,useState} from 'react';
import type {ProviderSettingsRequest,ProviderSettingsState,ProviderKey,ProviderSettingsStatus} from '@lumin/contracts';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {createVerifier} from './connection-proof';

const providers={
  payment:['Payment','Test merchant','Checks the merchant account and its payment capabilities. No money moves.'],
  calendar:['Calendar','Test calendar','Checks access with a temporary calendar event. Booking Lumin still controls availability.'],
  email:['Email','Test email','Checks the email delivery adapter. No messages go to customers.'],
  sms:['SMS','Test SMS','Checks the SMS delivery adapter. No messages go to customers.'],
};
export const providerStateLabel:Record<ProviderSettingsStatus,string>={
  ACTION_REQUIRED:'Action required',NOT_CONNECTED:'Not connected',UNKNOWN:'Unknown',DEGRADED:'Degraded',
  CONNECTED:'Connected',DISCONNECTED:'Disconnected',AUTHORIZING:'Authorizing',EXPIRED:'Expired',
  CONNECTING:'Connecting',VERIFYING:'Verifying',
};
export const providerStateGuidance:Partial<Record<ProviderSettingsStatus,string>>={
  ACTION_REQUIRED:'Access needs attention. Reconnect to verify the account again.',
  UNKNOWN:'Verification was inconclusive. Check again before relying on this connection.',
  DEGRADED:'Some capabilities are unavailable. Check status again or reconnect.',
  AUTHORIZING:'Authorization is incomplete. You can start a new request if the dialog closed.',
  EXPIRED:'Authorization expired. Start a new connection request.',
};

export function providerStatus(snapshot:ProviderSettingsState|undefined,key:ProviderKey){
  const item=snapshot?.connections.find(c=>c.provider===key);
  if(!item)return providerStateLabel.UNKNOWN;
  return item.status==='CONNECTED'?'Configured':providerStateLabel[item.status];
}

type Decision=Extract<ProviderSettingsRequest,{action:'callback'}>['decision'];
type Pending={provider:ProviderKey;verifier:string;state:string;expiresAt:string};
type Props={initial:ProviderSettingsState;client:RuntimeClient['settings'];businessName:string;section:'payments'|'calendar'|'notifications'};

function Authorization({intent,businessName,decide}:{intent:Pending;businessName:string;decide:(decision:Decision)=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const element=dialog.current!;
    element.showModal();
    return ()=>element.close();
  },[]);
  return <dialog className="settings-authorization" ref={dialog} aria-labelledby="authorization-title"
    onCancel={e=>{e.preventDefault();decide('close');}}>
    <h2 id="authorization-title">Authorize test connection</h2>
    <p>{providers[intent.provider][1]} · Simulated account for <strong>{businessName}</strong></p>
    <p>{providers[intent.provider][2]}</p>
    <p>Access is limited to the selected test business. This request expires at {new Date(intent.expiresAt).toLocaleTimeString()}.</p>
    <div className="settings-actions">
      <button className="btn btn-primary" onClick={()=>decide('approve')}>Allow access</button>
      <button className="btn btn-secondary" onClick={()=>decide('deny')}>Deny</button>
      <button className="btn btn-secondary" onClick={()=>decide('close')}>Cancel</button>
    </div>
  </dialog>;
}

export function ProviderEditor({client,initial,section,businessName}:Props){
  const [snapshot,setSnapshot]=useState(initial);
  const [busy,setBusy]=useState<{key:ProviderKey;status:'VERIFYING'|'CONNECTING'}>();
  const [pending,setPending]=useState<Pending>();
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const flight=useRef(false);
  const mounted=useRef(false);
  const focus=useRef<HTMLElement|null>(null);
  const keys:ProviderKey[]=section==='payments'?['payment']:section==='calendar'?['calendar']:['email','sms'];
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  useEffect(()=>{
    if(!pending)return;
    const timer=setTimeout(()=>{
      setPending(undefined);setError('Authorization expired. Check the latest status before reconnecting.');
    },Math.max(0,Date.parse(pending.expiresAt)-Date.now()));
    return ()=>clearTimeout(timer);
  },[pending]);
  useEffect(()=>{
    if(!pending&&!busy&&focus.current){
      focus.current.focus();focus.current=null;
    }
  },[pending,busy]);
  async function change(key:ProviderKey,action:'begin'|'refresh'|'disconnect'|'read'|Decision){
    if(flight.current)return;
    const item=snapshot.connections.find(c=>c.provider===key);
    if(!item)return;
    flight.current=true;
    setBusy({key,status:action==='begin'?'CONNECTING':'VERIFYING'});
    setNotice('');setPending(undefined);
    try{
      if(action==='read'){
        setSnapshot(await client.providers(initial.tenantId));setError('');setNotice('Current connection status loaded.');return;
      }
      const base={provider:key,revision:item.revision};
      let request:ProviderSettingsRequest,verifier='';
      if(action==='begin'){
        const pair=await createVerifier();
        if(!mounted.current)return;
        verifier=pair.verifier;
        request={...base,action,challenge:pair.challenge};
      }else if(action==='disconnect'||action==='refresh')request={...base,action};
      else{
        if(pending?.provider!==key)throw new SettingsError('stale');
        request={...base,action:'callback',decision:action,state:pending.state,verifier:pending.verifier};
      }
      const current=await client.changeProvider(initial.tenantId,request);
      if(!mounted.current)return;
      setSnapshot(current);
      if(action==='begin'&&current.intent)setPending({...current.intent,verifier});
      if(action==='deny'||action==='close')setNotice(action==='deny'?'Authorization denied.':'Authorization cancelled.');
    }catch(e){
      const kind=e instanceof SettingsError?e.kind:'dependency';
      setError(kind==='stale'?'Another request changed this connection. Check the latest status.':
        kind==='forbidden'||kind==='session'?'Authorization could not be verified. Check the current account or sign in again.':
        'Connection status is unknown. Read the current state before taking another action.');
    }finally{flight.current=false;setBusy(undefined);}
  }
  if(error)return <div role="alert">{error} <button className="btn btn-secondary" disabled={!!busy}
    onClick={()=>void change(keys[0]!,'read')}>{busy?'Verifying…':'Retry'}</button></div>;
  return <>
    <p><strong>{businessName}</strong> · Test providers only. Connections are checked against a simulator.</p>
    {snapshot.connections.filter(item=>keys.includes(item.provider)).map(item=>{
      const key=item.provider;
      const [name,title,purpose]=providers[key];
      const status=busy?.key===key?busy.status:item.status;
      const unbound=status==='NOT_CONNECTED'||status==='DISCONNECTED';
      const refreshable=item.accountLabel&&['CONNECTED','UNKNOWN','DEGRADED'].includes(status);
      return <section className="settings-record" key={key} aria-label={name+' provider'} tabIndex={-1}>
        <div className="settings-heading"><h2>{title}</h2>
          <span role="status" data-status={status}>{providerStateLabel[status]}</span>
        </div>
        <p>{purpose}</p>
        {providerStateGuidance[status]&&<p>{providerStateGuidance[status]}</p>}
        {status!=='CONNECTING'&&status!=='VERIFYING'&&<>
          {item.accountLabel&&<p>{item.accountLabel}</p>}
          {item.capabilities.length>0&&<p>Verified capabilities · {item.capabilities.join(' · ')}</p>}
          {item.checkedAt&&<p>Last check · <time dateTime={item.checkedAt}>{new Date(item.checkedAt).toLocaleString()}</time></p>}
        </>}
        <div className="settings-actions">
          <button disabled={!!busy} className="btn btn-primary" onClick={event=>{
            focus.current=event.currentTarget.closest('section');void change(key,'begin');
          }}>{unbound?'Connect':'Reconnect'}</button>
          {refreshable&&<button disabled={!!busy} className="btn btn-secondary" onClick={()=>void change(key,'refresh')}>Refresh status</button>}
          {item.accountLabel&&!unbound&&status!=='AUTHORIZING'&&status!=='EXPIRED'&&
            <button disabled={!!busy} className="btn btn-secondary" onClick={()=>void change(key,'disconnect')}>Disconnect</button>}
        </div>
      </section>;
    })}
    {notice&&<p role="status">{notice}</p>}
    {pending&&<Authorization intent={pending} businessName={businessName} decide={decision=>void change(pending.provider,decision)}/>}
  </>;
}
