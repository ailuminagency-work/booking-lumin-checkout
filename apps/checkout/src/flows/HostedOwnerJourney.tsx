import {useEffect,useState} from 'react';
import {JourneySurface} from '@lumin/flow-ui';
import '@lumin/flow-ui/src/journey-surface.css';
import {readJourneySession} from '@lumin/runtime-client';
import type {JourneySession} from '@lumin/workflow';

export default function HostedOwnerJourney({installationId,apiOrigin}:{installationId:string;apiOrigin:string}){
  const key='lumin:journey:'+apiOrigin+':'+installationId;
  const [attempt,retry]=useState(0);
  const [session,setSession]=useState<JourneySession>();
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    let current=true;
    setFailed(false);
    // StrictMode may tear down and immediately re-enter. Issue a session only
    // for the surviving mount. Keep no answers, URLs or credentials in links.
    void Promise.resolve().then(async()=>{
      if(!current)return;
      const raw=sessionStorage.getItem(key);
      const prior=raw===null?null:JSON.parse(raw);
      if(raw!==null&&(!prior?.token||!prior.versionId))throw new Error('Invalid session');
      const data=await readJourneySession(apiOrigin,installationId,prior?.token??null);
      if(!current)return;
      if(prior&&(data.versionId!==prior.versionId||data.expiresAt!==prior.expiresAt))throw new Error('Binding changed');
      sessionStorage.setItem(key,JSON.stringify({token:data.token,versionId:data.versionId,expiresAt:data.expiresAt}));
      setSession(data);
    }).catch(()=>{if(current)setFailed(true);});
    return ()=>{current=false;};
  },[key,installationId,apiOrigin,attempt]);
  function startOver(){
    try{sessionStorage.removeItem(key);setSession(undefined);retry(i=>i+1);}
    catch{setFailed(true);}
  }
  return <main style={{width:'min(100%, 46rem)',margin:'auto',padding:'1rem',boxSizing:'border-box',overflowWrap:'anywhere'}}>
    <h1>Booking form</h1>
    {failed?<div role="alert"><p>We could not verify this version. Your session may have expired or the offering may have changed.</p>
      <button onClick={()=>retry(i=>i+1)}>Retry</button>{' '}
      <button onClick={startOver}>Start with the latest version</button></div>:
      session?<><p>Published version · {session.versionId}</p>
        <JourneySurface contract={session.contract} versionId={session.versionId}/></>:
      <p role="status">Checking your booking form…</p>}
  </main>;
}
