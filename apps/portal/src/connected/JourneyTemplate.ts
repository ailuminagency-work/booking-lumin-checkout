import type {InventoryService} from '@lumin/contracts';
import {JourneyDocument,type JourneyStep} from '@lumin/workflow';

const format='booking-lumin/steps-v1';
const modes=new Set<InventoryService['mode']>([
  'CONFIGURABLE_PACKAGE','SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT','TIME_SLOT_SERVICE',
]);
const custom=(step:JourneyStep)=>step.kind==='question'||step.kind==='note';
const sameRule=(a:JourneyStep,b:JourneyStep)=>a.condition?.field===b.condition?.field&&
  a.condition?.op===b.condition?.op&&a.condition?.value===b.condition?.value;

// For examples only. Omit unchanged labels, example IDs and all offering data.
export function journeyTemplate(service:InventoryService,initial:JourneyDocument,draft:JourneyDocument){
  const parsed=JourneyDocument.safeParse(draft);
  if(!parsed.success||parsed.data.serviceId!==service.id||initial.serviceId!==service.id||!modes.has(service.mode))return;
  const changes=parsed.data.steps.filter(step=>{
    if(step.kind==='catalog'||step.kind==='addons'||step.condition?.field==='category')return false;
    const original=initial.steps.find(s=>s.id===step.id);
    return custom(step)||!!original&&(step.label!==original.label||step.required!==original.required);
  });
  if(changes.length)return {format,mode:service.mode,steps:changes};
}

type ImportResult={success:true;data:JourneyDocument}|{success:false;reason:'invalid'|'mode'};
const invalid={success:false,reason:'invalid'} as const;
const incompatible={success:false,reason:'mode'} as const;

// A normal owner export stays bound to its original service. Only the explicit
// template envelope may merge changes into a different offering. The caller
// must still verify the ID and request server validation before applying.
export function parseJourneyImport(value:unknown,service:InventoryService,saved:JourneyDocument):ImportResult{
  if(!value||typeof value!=='object'||Array.isArray(value))return invalid;
  if(!('format' in value)){
    const parsed=JourneyDocument.safeParse(value);
    return parsed.success?{success:true,data:parsed.data}:invalid;
  }
  if(value.format!==format||Object.keys(value).length!==3||!('mode' in value)||!('steps' in value)||
    saved.serviceId!==service.id)return invalid;
  if(value.mode!==service.mode||!modes.has(service.mode))return incompatible;
  const patch=JourneyDocument.safeParse({serviceId:service.id,steps:value.steps});
  if(!patch.success)return invalid;
  const steps=saved.steps.slice();
  for(const step of patch.data.steps){
    const index=steps.findIndex(s=>s.id===step.id);
    const current=steps[index];
    if(custom(step)){
      const c=step.condition,location=service.detailing?.serviceMode;
      if(c?.field==='category'||(c?.field==='location'&&location!=='Both'&&location?.toLowerCase()!==c.value)||
        (c?.field==='guests'&&c.value>=service.capacity))return incompatible;
      if(current){
        // Re-import is idempotent. An edited question with the same ID
        // must never silently replace a business's own question.
        if(current.kind!==step.kind||current.label!==step.label||current.required!==step.required||!sameRule(current,step))return invalid;
        continue;
      }
      const review=steps.findIndex(s=>s.kind==='review');
      if(review<0)return invalid;
      steps.splice(review,0,step);
      continue;
    }
    if(step.kind==='catalog'||step.kind==='addons')return invalid;
    if(!current||current.kind!==step.kind||!sameRule(current,step))return incompatible;
    if(step.kind!=='phone'&&current.required!==step.required)return invalid;
    // Keep the owner's required-phone policy even if only its label changed.
    steps[index]={...current,label:step.label,required:current.required||step.required};
  }
  const merged=JourneyDocument.safeParse({serviceId:service.id,steps});
  return merged.success?{success:true,data:merged.data}:invalid;
}
