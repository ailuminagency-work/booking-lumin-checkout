import {createContext, useContext, useLayoutEffect} from 'react';
import {type ConditionalCustomerTextField, type ServiceQuestion} from '@lumin/contracts';
import type {ServiceRow} from '@lumin/runtime-client';
import type {PreviewQuestion,PreviewService,PreviewStep} from '@lumin/flow-ui/src/V5Preview';
import {orderedSteps, type FormDesign} from '@lumin/flow-ui/src/BookingCard';

export type SourceType='inventory'|'guided'|'detailing'|'request'|'ordered'|'fields';
export type StudioSource={
  kind:SourceType; services:PreviewService[]; selected?:string; steps:PreviewStep[];
  revision?:number; url?:string; legacy?:string; pending?:boolean; variable?:boolean; flowId?:string;
};
type Report=(kind:SourceType,source?:StudioSource)=>void;
export const StudioSources=createContext<Report|undefined>(undefined);

// The original route controllers retain their entire save, publish and recovery lifecycle.
// Project only a display model, without serializing any customer responses or authorization.
export function useStudioSource(kind:SourceType,source?:Omit<StudioSource,'kind'>){
  const report=useContext(StudioSources);
  const snapshot=report&&source?JSON.stringify({...source,kind}):'';
  useLayoutEffect(()=>{
    if(!report||!snapshot)return;
    report(kind,JSON.parse(snapshot) as StudioSource);
    return ()=>report(kind);
  },[kind,snapshot,report]);
}

export const step=(kind:PreviewStep['kind'],label:string,id:string=kind):PreviewStep=>({id,kind,label});
export const detailingPath=[
  step('service','Service selection'),step('quote','Quote'),step('schedule','Scheduling'),step('questions','Questions & forms'),
  step('review','Review'),step('hold','Reservation'),step('payment','Payment'),step('confirmation','Confirmation'),
];
export const requestPath=[{...step('questions','Request details'),schedule:true},step('request','Request status')];
export const paidService=({id,name,base_price,duration_minutes,currency}:ServiceRow):PreviewService=>({id,name,duration:duration_minutes,price:base_price,currency});
export function serviceQuestion(q:Pick<ServiceQuestion,'id'|'prompt'|'required'|'kind'|'minQty'|'maxQty'> & {choices:readonly {id:string;label:string;priceDelta?:number}[]}):PreviewQuestion{
  return {id:q.id,label:q.prompt,required:q.required,
    type:q.kind==='multi_choice'?'multi':q.kind==='quantity'?'number':'select',
    choices:q.choices?.map(c=>({id:c.id,label:c.label,price:c.priceDelta})),min:q.minQty,max:q.maxQty};
}
function textField(q:ConditionalCustomerTextField):PreviewQuestion{
  return {id:q.id,label:q.label,required:q.required,type:'text',max:q.maxLength,when:q.when?{id:q.when.fieldId,value:q.when.equals}:undefined};
}
export function guidedPath(d:FormDesign,fields:ConditionalCustomerTextField[]=[]){
  return orderedSteps(d).map((key):PreviewStep=>{
    if(key==='customer')return {...step('questions','Questions & forms'),questions:fields.map(textField)};
    return step(key,({service:'Service selection',schedule:'Scheduling',review:'Review',payment:'Payment',confirmation:'Confirmation'})[key]);
  });
}
type Stage={id:string;kind:string;enabled:boolean;label:string};
export function orderedPath(stages:readonly Stage[],fields:readonly ConditionalCustomerTextField[]=[],bindings:readonly {fieldId:string;stageId:string}[]=[]){
  return stages.filter(s=>s.enabled).map(({id,label,kind}):PreviewStep=>{
    switch(kind){
      case 'service':case 'schedule':case 'options':case 'confirmation':return step(kind,label,id);
      case 'review_payment':return {...step('review',label,id),combinedPayment:true};
      case 'informational':case 'information':return {...step('questions',label,id),noContact:kind==='informational',
        questions:fields.filter(f=>bindings.some(b=>b.fieldId===f.id&&b.stageId===id)).map(textField)};
      default:return step('unknown',label,id);
    }
  });
}
