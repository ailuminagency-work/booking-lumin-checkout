import {useLayoutEffect,useRef} from 'react';
import {journeyScreens,type JourneyStep,type JourneyArrangement} from '@lumin/workflow';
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
// A pane can be display:none when a selection changes. Its measurements
// become meaningful on reveal, on rotation, or after labels wrap. Keep
// scrolling local to the pane so opening the map doesn't pull focus away.
export function keepStepVisible(view:HTMLElement, node:HTMLElement){
  function reveal(){
    if(!view.getClientRects().length||!node.getClientRects().length)return;
    const frame=view.getBoundingClientRect(),box=node.getBoundingClientRect();
    if(box.top<frame.top||box.height>frame.height)view.scrollTop+=box.top-frame.top-8;
    else if(box.bottom>frame.bottom)view.scrollTop+=box.bottom-frame.bottom+8;
  }
  reveal();
  if(typeof ResizeObserver==='undefined')return;
  const observer=new ResizeObserver(reveal);
  observer.observe(view);
  observer.observe(node);
  return ()=>observer.disconnect();
}

export function JourneyCanvas({steps,arrangement,active,select,jumpSelect,zoom,resize}:{steps:JourneyStep[];arrangement?:JourneyArrangement;active:string;select:(id:string)=>void;jumpSelect:(id:string)=>void;zoom:number;resize:(n:number)=>void}){
  const screens=arrangement?journeyScreens(steps,arrangement):[];
  const viewport=useRef<HTMLDivElement>(null),map=useRef<HTMLDetailsElement>(null);
  const nodes=useRef(new Map<string,HTMLButtonElement>());
  useLayoutEffect(()=>{
    const canvas=viewport.current,node=nodes.current.get(active);
    if(canvas&&node)return keepStepVisible(canvas,node);
  },[active,zoom,steps]);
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
          const start=screens.findIndex(g=>g[0]===step);
          const status=!arrangement?'':step.kind==='addons'&&arrangement.hideAddons&&!step.required?' · Hidden':
            ['quote','hold','review','payment','confirmation','availability'].includes(step.kind)?' · Protected':
            ['package','catalog','addons','vehicle','resource','location'].includes(step.kind)?' · Linked':'';
          const node=<button type="button" className="jc-node" aria-current={active===step.id}
            ref={el=>{if(el)nodes.current.set(step.id,el);else nodes.current.delete(step.id);}} onClick={()=>select(step.id)}>
            <StepIcon step={step}/><span><strong>{step.label||'Untitled step'}</strong><small>{stepType(step)}{status}</small></span>
            <span className="jc-index" aria-hidden="true">{i+1}</span>
          </button>;
          return <li key={step.id}>
            {i>0&&<span className="jc-wire" aria-hidden="true"/>}
            {start>=0&&<div className="ja-group">{screens.length===1?'Booking card':'Screen '+(start+1)}</div>}
            {arrangement&&step.kind==='confirmation'&&<div className="ja-group">Only after a verified booking</div>}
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
