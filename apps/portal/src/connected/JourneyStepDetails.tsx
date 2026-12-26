import {formatMoney,type InventoryService,type OwnerInventory} from '@lumin/contracts';
import type {JourneyContract,JourneyStep} from '@lumin/workflow';

type Props={service:InventoryService;step:JourneyStep;inventory:OwnerInventory;contract?:JourneyContract};

// Display the selected offering's catalog inputs only. Checkout owns the quote.
function Pricing({service:s,step,inventory}:Props){
  const money=(amount:number)=>formatMoney({amount,currency:inventory.currency},'en-US','code');
  const d=s.detailing,r=s.rental;
  switch(step.kind){
    case 'vehicle':
      return d?<><p>Vehicle multiplier on the subtotal, including add-ons and travel.</p>
        <ul>{d.vehicles.map(v=><li key={v.id}>{v.label} · {v.multiplierBp/10000}×</li>)}</ul></>:null;
    case 'location':
      return <p>{d&&d.serviceMode!=='Shop'?'Mobile surcharge · '+money(d.mobileSurcharge):'Shop visits only.'}</p>;
    case 'addons':
      return s.addons.length?<ul>{s.addons.map(a=><li key={a.id}>{a.name} · {money(a.price)}</li>)}</ul>:
        <p>No add-ons are configured.</p>;
    case 'catalog':{
      const q=s.questions.find(item=>'catalog_'+item.id===step.id);
      if(!q)return <p>This field is missing from the current catalog. Refresh the offering.</p>;
      return q.kind==='quantity'?<p>{money(q.unitPrice)} per unit · {q.minQty}–{q.maxQty} units</p>:
        <><p>Added for each selected option</p>
          <ul>{q.choices.map(c=><li key={c.id}>{c.label} · {money(c.priceDelta)}</li>)}</ul></>;
    }
    case 'service':case 'package':case 'guests':case 'quote':case 'review':case 'payment':
    case 'pickup_date':case 'pickup_time':case 'return_date':case 'return_time':
      if(r)return <><p>{money(s.price)} per {r.periodMinutes}-minute period</p>
        <p>Rental length · {r.minPeriods}–{r.maxPeriods} periods</p><p>Deposit · {money(r.depositAmount)}</p></>;
      if(s.mode==='SCHEDULED_CAPACITY')return <p>{money(s.price)} per guest</p>;
      if(s.mode==='EXCLUSIVE_RESOURCE_SLOT')return <p>Private booking · {money(s.price)} per slot</p>;
      return <p>{d?'Package price':'Base price'} · {money(s.price)}</p>;
    default:return <p>This step has no separate catalog charge.</p>;
  }
}

export function JourneyStepDetails({service,inventory,contract,step}:Props){
  const current=inventory.services.find(s=>s.id===service.id);
  if(!current||contract&&(contract.tenantId!==inventory.tenantId||contract.serviceId!==service.id||
    contract.inventoryRevision!==inventory.revision||contract.currency!==inventory.currency))
    return <p role="alert">Refresh the offering to check its prices and resources.</p>;
  const unit=inventory.resources.find(r=>r.id===current.resourceId);
  const category=inventory.categories.find(c=>c.id===current.categoryId);
  const location=inventory.locations.find(l=>l.id===current.locationId);
  return <>
    <details><summary>Pricing effects</summary>
      <Pricing service={current} step={step} inventory={inventory}/>
      <p>Checkout confirms the final price.</p>
    </details>
    <details><summary>Resources</summary>
      {unit?<p>{unit.name} · {unit.mode==='pooled'?'Shared':'Exclusive'}{!unit.active?' · Inactive':''}{unit.maintenance?' · In maintenance':''}</p>:
       category?<p>Category · {category.name}{!category.active?' · Inactive':''}</p>:
       <p>No dedicated resource is linked.</p>}
      {location&&<p>Location · {location.name}{!location.active?' · Inactive':''}</p>}
      {(current.mode==='SCHEDULED_CAPACITY'||current.mode==='EXCLUSIVE_RESOURCE_SLOT')&&
        <p>{contract?'Validated guest limit':'Catalog guest limit'} · {contract?.guestLimit??current.capacity}</p>}
      <p>Availability is checked for the requested time.</p>
    </details>
  </>;
}
