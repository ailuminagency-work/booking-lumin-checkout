import { useState } from "react";
import { usePortal } from "../../components/PortalProvider";
import { readDemoOnboarding } from "../../demo-onboarding/choice";

// For practice data only. Never mounted by connected routes. Refuse to
// overwrite unreadable records or a newer copy from another tab.
export function useDemoRecord<T>(kind:string,empty:T,valid:(input:unknown)=>input is T){
  const {ctx}=usePortal();
  const owner=readDemoOnboarding();
  const key=JSON.stringify(["lumin.demo.owner.v1",ctx.tenantId,ctx.userId,owner?.serviceKey,kind]);
  function read(){
    try{
      const raw=localStorage.getItem(key);
      const value:unknown=raw===null?empty:JSON.parse(raw);
      if(valid(value))return {key,raw,value,error:""};
    }catch{/* Storage is optional for reading the rest of the demo. */}
    return {key,raw:null,value:empty,error:"Cannot read the local copy. Check browser storage."};
  }
  const [record,setRecord]=useState(read);
  const current=key===record.key?record:{...record,value:empty,error:"Workspace changed. Reload to continue."};
  function save(value:T){
    if(current.error||!valid(value))return false;
    try{
      if(localStorage.getItem(key)!==current.raw){
        setRecord({...record,error:"Another tab changed this record. Reload before editing."});return false;
      }
      const raw=JSON.stringify(value);
      localStorage.setItem(key,raw);
      const checked=read();
      if(!checked.error&&checked.raw===raw){setRecord(checked);return true;}
    }catch{/* Never claim a local write succeeded on a quota or privacy error. */}
    setRecord({...record,error:"The change could not be verified. Check browser storage and reload."});
    return false;
  }
  return {...current,save,refresh:()=>setRecord(read())};
}
