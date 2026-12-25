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
      if(!request.signal.aborted&&error.kind!=='left')setResult({scope,error});
    });
    return ()=>request.abort();
  },[scope,reload]);
  const active=result?.scope===scope?result:undefined;
  return {loading:!!assistant&&!!tenant&&revision!==undefined&&!active,available:!!active&&active.error?.kind!=='off',
    data:active?.data,error:active?.error,refresh:()=>{if(current.current===scope)setReload({});}};
}
