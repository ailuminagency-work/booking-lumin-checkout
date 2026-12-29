import {useEffect,useId,useRef,useState,type ComponentType} from 'react';
import {LuminMark,portalWaitLimit} from '../components/PortalStart';

export type ConnectedRouteModule<P> = ()=>Promise<ComponentType<P>>;
type State<P>={load:ConnectedRouteModule<P>;phase:'ready';Page:ComponentType<P>}|{load:ConnectedRouteModule<P>;phase:'failed'};

/** Load an authenticated route only when it is actually opened. Keep the
 * authoritative client and its draft/recovery state in the parent during
 * in-app navigation. A missing asset must not sign out, write, or show demo data. */
export function ConnectedRouteLoader<P extends object>({title,load,pageProps,reloadPage=()=>window.location.reload()}:{title:string;load:ConnectedRouteModule<P>;pageProps:P;reloadPage?:()=>boolean|void}){
 const [state,setState]=useState<State<P>>();
 const [reloadBlocked,setReloadBlocked]=useState(false);
 const warningId=useId(),heading=useRef<HTMLHeadingElement>(null);
 useEffect(()=>{
  let active=true;
  const timer=window.setTimeout(()=>{
   active=false;
   setState({load,phase:'failed'});
  },portalWaitLimit);
  void Promise.resolve().then(load).then(Page=>{
   if(active)setState({load,phase:'ready',Page});
  },()=>{if(active)setState({load,phase:'failed'});}).finally(()=>window.clearTimeout(timer));
  return()=>{active=false;window.clearTimeout(timer);};
 },[load]);
 const current=state?.load===load?state:undefined;
 const failed=current?.phase==='failed';
 useEffect(()=>{if(failed)heading.current?.focus({preventScroll:true});},[failed]);
 if(current?.phase==='ready')return <current.Page {...pageProps}/>;
 return <section aria-label={title}>
  <h1 ref={heading} tabIndex={-1}>{title}</h1>
  {failed?<>
   <p role="alert">This page could not be opened. Your signed-in session remains available.</p>
   <button type="button" className="btn btn-secondary" aria-describedby={warningId} onClick={()=>{if(reloadPage()===false)setReloadBlocked(true);}}>Reload portal</button>
   {reloadBlocked&&<p role="alert">Reload could not safely retain your selected business. Use the navigation menu or sign out and back in.</p>}
   <p id={warningId}>Reloading restarts this page to recover missing files. Unsaved edits may be lost and you may need to sign in again. It does not retry a booking, save or payment. Check current records before repeating any action.</p>
  </>:<p className="lumin-route-wait" role="status" aria-live="polite"><LuminMark loading/>Opening {title}…</p>}
 </section>;
}
