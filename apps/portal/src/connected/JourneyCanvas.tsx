import {useEffect,useRef} from 'react';
import type {JourneyStep} from '@lumin/workflow';
import {PortalIcon} from '../components/icons';

export function stepType(step:JourneyStep){
  return step.kind==='question'?'Custom question':step.kind==='note'?'Information note':
    step.kind==='catalog'?'Catalog field':step.kind.replaceAll('_',' ');
}
export function conditionLabel(condition:JourneyStep['condition']){
  if(!condition)return 'Always shown';
  if(condition.field==='location')return condition.value==='mobile'?'Mobile visit':'Shop visit';
  if(condition.field==='guests')return `More than ${condition.value} guests`;
  return 'Matches the rental category';
}
export function StepIcon({step}:{step:JourneyStep}){
  const name=step.kind==='service'?'services':step.kind==='availability'||step.kind.includes('date')||step.kind.includes('time')?'calendar':
    step.kind==='payment'?'payments':step.kind==='confirmation'?'bookings':step.kind==='location'||step.condition?'journey':
    ['name','email','phone','driver'].includes(step.kind)?'customers':'form';
  return <span className="jc-icon"><PortalIcon name={name}/></span>;
}
export function JourneyCanvas({steps,active,select,jumpSelect,zoom,resize}:{steps:JourneyStep[];active:string;select:(id:string)=>void;jumpSelect:(id:string)=>void;zoom:number;resize:(n:number)=>void}){
  const viewport=useRef<HTMLDivElement>(null),map=useRef<HTMLDetailsElement>(null);
  const nodes=useRef(new Map<string,HTMLButtonElement>());
  // Selecting from the step list also reveals the corresponding graph node.
  // Scroll the canvas itself rather than the surrounding page.
  useEffect(()=>{
    const canvas=viewport.current,node=nodes.current.get(active);
    if(!canvas||!node||!canvas.getClientRects().length)return;
    const frame=canvas.getBoundingClientRect(),box=node.getBoundingClientRect();
    if(box.top<frame.top)canvas.scrollTop+=box.top-frame.top-12;
    else if(box.bottom>frame.bottom)canvas.scrollTop+=box.bottom-frame.bottom+12;
  },[active,zoom]);
  function jump(id:string){
    const canvas=viewport.current,node=nodes.current.get(id);
    if(!canvas||!node)return;
    if(map.current)map.current.open=false;
    jumpSelect(id);
    canvas.scrollTop+=node.getBoundingClientRect().top-canvas.getBoundingClientRect().top-12;
    node.focus({preventScroll:true});
  }
  return <section className="jc-panel jc-canvas-panel" aria-label="Journey canvas">
    <header className="jc-panel-head"><div><h2>Journey canvas</h2><p>Booking flow</p></div>
      <div className="jc-zoom" aria-label="Canvas scale">
        <button type="button" aria-label="Zoom out" disabled={zoom<=75} onClick={()=>resize(zoom-25)}>−</button>
        <output aria-live="polite">{zoom}%</output>
        <button type="button" aria-label="Zoom in" disabled={zoom>=150} onClick={()=>resize(zoom+25)}>+</button>
        <button type="button" disabled={zoom===100} onClick={()=>resize(100)}>Reset zoom</button>
      </div>
    </header>
    <details className="jc-map" ref={map}><summary>Minimap</summary>
      <ol aria-label="Jump to a canvas node">{steps.map((step,i)=><li key={step.id}>
        <button type="button" aria-label={`Jump to step ${i+1}: ${step.label||'Untitled step'}`}
          aria-current={step.id===active} onClick={()=>jump(step.id)}>{i+1}</button>
      </li>)}</ol>
    </details>
    <div className="jc-canvas" ref={viewport} tabIndex={0} role="region" aria-label="Scrollable booking flow">
      <ol className="jc-diagram" style={{zoom:zoom/100}}>
        {steps.map((step,i)=>{
          const node=<button type="button" className="jc-node" aria-current={active===step.id}
            ref={el=>{if(el)nodes.current.set(step.id,el);else nodes.current.delete(step.id);}} onClick={()=>select(step.id)}>
            <StepIcon step={step}/><span><strong>{step.label||'Untitled step'}</strong><small>{stepType(step)}</small></span>
            <span className="jc-index" aria-hidden="true">{i+1}</span>
          </button>;
          return <li key={step.id}>
            {i>0&&<span className="jc-wire" aria-hidden="true"/>}
            {step.condition?<>
              <span className="jc-condition"><PortalIcon name="journey"/>{conditionLabel(step.condition)}?</span>
              <div className="jc-fork"><div><small>Yes · Show step</small>{node}</div>
                <div><small>No · Skip</small><span className="jc-bypass" aria-hidden="true"/></div></div>
            </>:node}
          </li>;
        })}
      </ol>
    </div>
  </section>;
}
