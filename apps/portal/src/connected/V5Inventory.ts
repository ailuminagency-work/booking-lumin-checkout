import {useEffect,useMemo,useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {formatMoney,type InventoryService,type OwnerInventory} from '@lumin/contracts';
import type {RuntimeClient} from '@lumin/runtime-client';
import {defaultJourney,journeyDraftDisplay,journeyScreens,type JourneyDisplay,type OwnerJourney} from '@lumin/workflow';
import type {PreviewQuestion,PreviewService,PreviewStep} from '@lumin/flow-ui/src/V5Preview';
import {inventoryOfferings,selectOffering} from './offering-selection';
import {approvedStagingCheckoutOrigin} from './stagingCheckoutOrigin';
import type {StudioSource} from './V5Sources';

type Row=JourneyDisplay['steps'][number];
const operation=['service','quote','hold','review','payment','confirmation'];
function question(row:Row,service:InventoryService,currency:string):PreviewQuestion{
  const {id,label,condition,kind,inputType}=row;
  const when=condition?{id:condition.field,op:condition.op,value:condition.value}:undefined;
  if(kind==='resource'||kind==='availability')return {id,label:label+' · Verified at checkout',type:'note'};
  const catalog=kind==='catalog'?service.questions.find(q=>'catalog_'+q.id===id):undefined;
  const money=(amount:number)=>formatMoney({amount,currency});
  return {id,label:catalog?.unitPrice?label+' · '+money(catalog.unitPrice)+' each':label,when,required:row.required,min:row.min??undefined,max:row.max??undefined,
    type:inputType==='phone'?'tel':inputType==='address'?'text':inputType==='none'?'note':inputType,
    choices:row.choices.map(c=>{
      const price=kind==='addons'?service.addons.find(a=>a.id===c.id)?.price:
        kind==='location'&&c.id==='mobile'?service.detailing?.mobileSurcharge:catalog?.choices.find(o=>o.id===c.id)?.priceDelta;
      const factor=kind==='vehicle'?service.detailing?.vehicles.find(v=>v.id===c.id)?.multiplierBp:undefined;
      const suffix=factor&&factor!==10000?' × '+factor/10000:price&&inputType==='select'?' +'+money(price):'';
      return {...c,label:c.label+suffix,price};
    })};
}

// Only project the existing workflow's display contract. No quote, availability,
// publish command or installation URL can be derived from this preview.
export function inventoryPreview(inventory:OwnerInventory,serviceId:string,workspace?:OwnerJourney):StudioSource{
  const service=selectOffering(inventory,serviceId);
  if(!service||workspace&&(workspace.tenantId!==inventory.tenantId||workspace.serviceId!==service.id||
    workspace.inventoryRevision!==inventory.revision||!approvedStagingCheckoutOrigin(workspace.checkoutOrigin))){
    throw Error('Offering and journey revisions do not match');
  }
  const display=journeyDraftDisplay({inventory,service,document:workspace?.draft??defaultJourney(service),timezone:workspace?.timezone});
  const {currency}=inventory;
  // Preserve the reservation template for switching back without projecting
  // its checkout steps or example prices into the request preview.
  if(display.inquiryOnly)return {kind:'inventory',selected:service.id,revision:workspace?.revision,
    services:[{id:service.id,name:service.name,currency}],
    steps:[{id:'inquiry',kind:'request',label:'Quote request'}]};
  const needsCalendar=!display.steps.some(s=>s.inputType==='date');
  const steps=journeyScreens(display.steps,display.arrangement).map((group):PreviewStep=>{
    const first=group[0]!;
    const has=(kind:Row['kind'])=>group.some(s=>s.kind===kind);
    const schedule=needsCalendar&&has('availability');
    const questions=group.filter(s=>!operation.includes(s.kind)&&!(schedule&&s.kind==='availability')).map(s=>question(s,service,currency));
    const kind=has('service')?'service':schedule?'schedule':questions.length?(first.kind==='addons'?'options':'questions'):
      has('review')?'review':has('payment')?'payment':has('confirmation')?'confirmation':has('hold')?'hold':'quote';
    return {id:first.id,label:first.label,kind,schedule,questions,noContact:true,combinedPayment:has('payment')&&kind!=='payment',
      calendarBefore:schedule?group.slice(group.findIndex(s=>s.kind==='availability')+1).find(s=>!operation.includes(s.kind))?.id:undefined,
      when:group.length===1?questions[0]?.when:undefined};
  });
  // Never infer a total from a unit rate, vehicle multiplier or quantity.
  const unit=service.mode==='SCHEDULED_CAPACITY'?'per guest':service.rental?'per rental period':
    service.detailing||service.questions.some(q=>q.kind==='quantity')?'base price':'';
  const rate=unit?formatMoney({amount:service.price,currency})+' '+unit:'';
  const preview:PreviewService={id:service.id,name:service.name,description:[service.description,rate].filter(Boolean).join(' · '),
    duration:service.durationMinutes,currency,price:unit?undefined:service.price,timezone:display.timezone};
  return {kind:'inventory',services:[preview],selected:service.id,steps,revision:workspace?.draft?workspace.revision:undefined,
    variable:display.steps.some(s=>s.condition)};
}

export function useInventoryStudio(client:RuntimeClient,tenantId:string,journeyEnabled:boolean){
  const [params,setParams]=useSearchParams();
  const [attempt,retry]=useState(0);
  const auth=client.authContextRevision();
  const scope=useMemo(()=>({client,tenantId,auth,attempt}),[client,tenantId,auth,attempt]);
  const [result,read]=useState<{scope:typeof scope;inventory?:OwnerInventory}>();
  const inventory=result?.scope===scope?result.inventory:undefined;
  const offerings=inventory?inventoryOfferings(inventory):[];
  const requested=params.get('service')?.toLowerCase();
  const earlier=requested===undefined&&params.get('view')==='legacy';
  const selected=inventory&&selectOffering(inventory,requested);
  const active=!earlier&&(requested!==undefined||!!selected||!inventory);
  const selection=useMemo(()=>({active,scope,selected,journeyEnabled}),[active,scope,selected,journeyEnabled]);
  const [journey,load]=useState<{selection:typeof selection;source?:StudioSource;workspace?:OwnerJourney}>();
  function select(id:string|null){
    const next=new URLSearchParams(params);
    if(id){next.set('service',id);next.delete('view');}
    else{next.delete('service');if(id===null)next.set('view','legacy');else next.delete('view');}
    setParams(next,{replace:true,preventScrollReset:true});
  }
  useEffect(()=>{
    let current=true;
    void (async()=>{
      const data=await client.settings.inventory(tenantId);
      if(data.tenantId!==tenantId.toLowerCase())throw Error('Wrong inventory');
      if(current&&auth===client.authContextRevision())read({scope,inventory:data});
    })().catch(()=>{if(current&&auth===client.authContextRevision())read({scope});});
    return ()=>{current=false;};
  },[scope]);
  useEffect(()=>{
    if(!active||!inventory||!selected)return;
    if(requested===undefined)select(selected.id);
    let current=true;
    void (async()=>{
      const workspace=journeyEnabled?await client.settings.journey(tenantId,selected.id):undefined;
      const source=inventoryPreview(inventory,selected.id,workspace);
      if(current&&auth===client.authContextRevision())load({selection,source,workspace});
    })().catch(()=>{if(current&&auth===client.authContextRevision())load({selection});});
    return ()=>{current=false;};
  },[selection]);
  const loaded=journey?.selection===selection?journey:undefined;
  const error=result?.scope!==scope?'':!inventory?'Could not verify Services.':
    !selected&&requested!==undefined?'This offering is unavailable in this business.':
    loaded&&!loaded.source?'Could not match the current offering and its journey. Check Booking Journey, then retry.':'';
  return {active,offerings,selected,select,journeyEnabled,source:loaded?.source,workspace:loaded?.workspace,
    error,reload:()=>retry(n=>n+1)};
}
