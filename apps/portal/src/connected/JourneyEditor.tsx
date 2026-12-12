import {useRef} from 'react';
import type {InventoryService} from '@lumin/contracts';
import type {JourneyDocument,JourneyStep} from '@lumin/workflow';

type Props={service:InventoryService;document:JourneyDocument;change:(next:JourneyDocument)=>void};
const custom=(s?:JourneyStep)=>s?.kind==='note'||s?.kind==='question';

export function JourneyEditor({service,document,change}:Props){
  const list=useRef<HTMLDivElement>(null);
  const {steps}=document;
  const total=steps.filter(custom).length;
  function update(step:JourneyStep,patch:Partial<JourneyStep>){
    change({...document,steps:steps.map(s=>s===step?{...s,...patch}:s)});
  }
  function order(next:JourneyStep[],index:number){
    change({...document,steps:next});
    requestAnimationFrame(()=>list.current?.querySelectorAll<HTMLInputElement>('[data-label]')[index]?.focus());
  }
  function add(kind:'note'|'question'){
    const id='custom_'+crypto.randomUUID().replaceAll('-','').slice(0,12);
    const index=steps.findIndex(s=>s.kind==='review');
    const next=steps.slice();
    next.splice(index,0,{kind,id,label:'',condition:null,required:false});
    order(next,index);
  }
  function move(i:number,by:-1|1){
    const next=steps.slice();
    if(!custom(next[i])||!custom(next[i+by]))return;
    next.splice(i+by,0,...next.splice(i,1));
    order(next,i+by);
  }
  const mode=service.detailing?.serviceMode;
  const group=['SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT'].includes(service.mode)&&service.capacity>1;
  const category=service.rental&&service.categoryId;
  const canAdd=total<10&&steps.length<56&&steps.some(s=>s.kind==='review');
  return <div ref={list}>
    <div className="catalog-heading"><div><h2>Edit Journey</h2>
      <p>Rename steps below. Fixed steps protect the booking order. Custom questions and notes appear before review.</p></div>
    </div>
    {steps.map((s,i)=>{
      const c=s.condition;
      const outdated=c?.field==='location'?(!mode||(mode!=='Both'&&mode.toLowerCase()!==c.value)):
        c?.field==='category'?c.value!==category:c?.field==='guests'&&!group;
      const option=outdated?'outdated':c?.field==='location'?c.value:c?.field??'always';
      return <article data-step={s.id} key={s.id} className="journey-row">
        <div><span className="catalog-badge">{i+1} · {s.kind.replaceAll('_',' ')}</span>
          {!custom(s)&&<small>{s.kind==='mobile_address'?'Required for mobile service':s.required?'Required':'Optional'}</small>}
        </div>
        <label>Step label {i+1}
          <input data-label="" aria-label={'Step label '+(i+1)} value={s.label} required maxLength={200}
            aria-invalid={!s.label.trim()} onChange={e=>update(s,{label:e.target.value})}/>
        </label>
        {(s.kind==='question'||s.kind==='phone')&&<label className="journey-check">
          <input type="checkbox" checked={s.required} onChange={e=>update(s,{required:e.target.checked})}/>Required</label>}
        {custom(s)&&<>
          {(mode||category||group||c)&&<label>Show when
            <select aria-label="Show when" value={option} onChange={e=>{
              const v=e.target.value;
              update(s,{condition:v==='guests'?{field:'guests',op:'gt',value:1}:
                v==='category'&&category?{field:'category',op:'eq',value:category}:
                v==='mobile'||v==='shop'?{field:'location',op:'eq',value:v}:null});
            }}>
              <option value="always">Always</option>
              {outdated&&<option value="outdated" disabled>Previous rule no longer applies</option>}
              {mode&&mode!=='Shop'&&<option value="mobile">Mobile visit</option>}
              {mode&&mode!=='Mobile'&&<option value="shop">Shop visit</option>}
              {category&&<option value="category">This rental category</option>}
              {group&&<option value="guests">Group size</option>}
            </select></label>}
          {c?.field==='guests'&&<label>More than<input type="number" aria-label="More than" min={1} max={service.capacity-1}
            value={c.value||''} onChange={e=>update(s,{condition:{...c,value:Number(e.target.value)}})}/></label>}
          <div className="journey-actions">
            <button disabled={!custom(steps[i-1])} onClick={()=>move(i,-1)}>Move up</button>
            <button disabled={!custom(steps[i+1])} onClick={()=>move(i,1)}>Move down</button>
            <button onClick={()=>order(steps.filter(v=>v!==s),i)}>Remove</button>
          </div>
        </>}
      </article>;
    })}
    <div className="catalog-tools">
      <button disabled={!canAdd} onClick={()=>add('question')}>Add question</button>
      <button disabled={!canAdd} onClick={()=>add('note')}>Add note</button>
      <span>{total} of 10 custom steps</span>
    </div>
  </div>;
}
