import {useEffect,useLayoutEffect,useRef,useState} from 'react';

type BusinessNameClient={
  ownerBusinessContext(tenantId:string):Promise<{tenantId:string;name:string}>;
  authContextRevision():number;
};
/** One business in one sign-in: whose name a read is for, and which name may be shown. */
type Key={client:BusinessNameClient;tenantId:string;auth:number};
const same=(a:Key,b:Key)=>a.client===b.client&&a.tenantId===b.tenantId&&a.auth===b.auth;

/**
 * The business's own name, from the verified owner profile read.
 *
 * `read` says when the profile may be requested. The caller turns it on only where a screen
 * needs the name (Home), so screens with a fixed set of requests, such as Payments, never gain
 * one. The read costs two requests (ownerBusinessContext checks the owner membership before it
 * reads the profile), so it is made once per business and sign-in: a name that was read is kept
 * for that business and sign-in on every screen, and a return to Home does not read it again.
 * A read that has started also supplies the name when the owner has already left Home; its
 * answer is ignored only when the business or the sign-in changed meanwhile. Until a read
 * answers, and whenever it fails, the result is undefined and the caller keeps its neutral
 * label: a name is never guessed. A failed read is tried again on the next visit to Home.
 */
export function useBusinessName(client:BusinessNameClient|null|undefined,tenantId:string,enabled:boolean,read:boolean){
  const [known,setKnown]=useState<Key&{name:string}|null>(null);
  const auth=client&&enabled&&tenantId?client.authContextRevision():undefined;
  const key=client&&auth!==undefined?{client,tenantId,auth}:undefined;
  // The business on screen, for answers that arrive after the owner moved on.
  const shown=useRef<{client:BusinessNameClient|null|undefined;tenantId:string}>({client,tenantId});
  useLayoutEffect(()=>{shown.current={client,tenantId};});
  // Reads that have started and not settled, so a return to Home does not ask a second time.
  const asking=useRef<Key[]>([]);
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const name=known&&key&&same(known,key)?known.name:undefined;
  useEffect(()=>{
    if(!client||auth===undefined||!read||name!==undefined)return;
    const request={client,tenantId,auth};
    if(asking.current.some(started=>same(started,request)))return;
    asking.current.push(request);
    // The promise wrapper turns a client that throws before returning into the same quiet failure.
    new Promise<{tenantId:string;name:string}>(resolve=>resolve(client.ownerBusinessContext(tenantId))).then(context=>{
      // Ignore an answer for another business, or one that arrives after the business or the sign-in changed.
      if(!mounted.current||context.tenantId!==tenantId.toLowerCase()||client.authContextRevision()!==auth)return;
      if(shown.current.client!==client||shown.current.tenantId!==tenantId)return;
      setKnown({...request,name:context.name});
    }).catch(()=>{/* The neutral label stays. A failed name read must not disturb the workspace. */}).finally(()=>{
      asking.current=asking.current.filter(started=>started!==request);
    });
  },[client,tenantId,auth,read,name]);
  return name;
}
