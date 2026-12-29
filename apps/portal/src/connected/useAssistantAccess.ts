import {useEffect,useMemo,useRef,useState} from 'react';
import type {AssistantClient,AssistantError} from '@lumin/runtime-client';
import type {AssistantOverview} from '@lumin/contracts';

type Result={scope:object;data?:AssistantOverview;error?:AssistantError};
export function useAssistantAccess(assistant:AssistantClient|undefined,tenant:string,revision:number|undefined){
  const scope=useMemo(()=>({assistant,tenant,revision}),[assistant,tenant,revision]);
  const [result,setResult]=useState<Result>();
  const [reload,setReload]=useState<object>({});
  const current=useRef(scope);
  useEffect(()=>{
    current.current=scope;
    if(!assistant||!tenant||revision===undefined){setResult(undefined);return;}
    const request=new AbortController();
    void assistant.overview(tenant,request.signal).then(data=>{
      if(!request.signal.aborted)setResult({scope,data});
    },(error:AssistantError)=>{
      if(request.signal.aborted||error.kind==='left')return;
      // The owner was verified in this sign-in. A connection that breaks later must not close an open conversation,
      // and the server checks every request again. Lost access does.
      setResult(old=>old?.scope===scope&&old.data&&error.kind==='dependency'?{...old,error}:{scope,error});
    });
    return ()=>request.abort();
  },[scope,reload]);
  const active=result?.scope===scope?result:undefined;
  // A failed dependency check is not evidence of access. The menu, chat and
  // payment shortcuts all need the same current owner and business.
  const data=active?.data?.role==='BUSINESS_OWNER'&&active.data.tenantId===tenant.toLowerCase()?active.data:undefined;
  return {loading:!!assistant&&!!tenant&&revision!==undefined&&!active,available:!!data,
    data,error:active?.error,refresh:()=>{if(current.current===scope)setReload({});}};
}
