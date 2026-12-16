import {useEffect,useState,type ComponentType} from 'react';

export type ConnectedRouteModule<P> = ()=>Promise<ComponentType<P>>;
type State<P>={attempt:number;load:ConnectedRouteModule<P>;phase:'ready';Page:ComponentType<P>}|{attempt:number;load:ConnectedRouteModule<P>;phase:'failed'};

/** Load an authenticated route only when it is actually opened. Keep the
 * authoritative client and draft/recovery state in the parent, not the split
 * module. A missing asset must not sign out, start a write, or show demo data. */
export function ConnectedRouteLoader<P extends object>({title,load,pageProps}:{title:string;load:ConnectedRouteModule<P>;pageProps:P}){
 const [attempt,setAttempt]=useState(0);
 const [state,setState]=useState<State<P>>();
 useEffect(()=>{
  let active=true;
  void Promise.resolve().then(load).then(Page=>{
   if(active)setState({attempt,load,phase:'ready',Page});
  },()=>{if(active)setState({attempt,load,phase:'failed'});});
  return()=>{active=false;};
 },[load,attempt]);
 const current=state?.load===load&&state.attempt===attempt?state:undefined;
 if(current?.phase==='ready')return <current.Page {...pageProps}/>;
 return <section aria-label={`${title} loading`}>
  <h1>{title}</h1>
  {current?.phase==='failed'?<>
   <p role="alert">This page could not be opened. Your signed-in session remains available.</p>
   <button type="button" className="btn btn-secondary" onClick={()=>setAttempt(n=>n+1)}>Try opening {title} again</button>
   <p>This retries opening the page, not any booking, save or payment. If it still fails, reload the portal and check current records before repeating any action. Unsaved edits may be lost on reload.</p>
  </>:<p role="status" aria-live="polite">Opening {title}…</p>}
 </section>;
}
