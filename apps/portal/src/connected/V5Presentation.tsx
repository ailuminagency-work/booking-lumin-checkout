import {useEffect,useRef,useState,type ReactNode} from 'react';
import {type Appearance} from '@lumin/flow-ui/src/v5-appearance';
import {installationFragment} from '@lumin/flow-ui/src/v5-codec';
import type {PreviewStep} from '@lumin/flow-ui/src/V5Preview';
import {approvedStagingCheckoutOrigin} from './stagingCheckoutOrigin';
import {step,type StudioSource} from './V5Sources';

const families:PreviewStep[]=[
  step('service','Service selection'),{...step('options','Options & add-ons'),options:[{id:'example',label:'Optional upgrade'}]},
  step('questions','Questions & forms'),step('schedule','Scheduling'),step('review','Review & checkout'),
  step('confirmation','Confirmation'),
];
export function screenChoices(path:PreviewStep[]){
  const samples=families.filter(f=>!path.some(s=>s.kind===f.kind||f.kind==='schedule'&&s.schedule))
    .map(s=>({...s,id:'sample-'+s.kind,label:s.label+' · Sample',sample:true}));
  return [...path,...samples];
}

export function verifiedLink(source:StudioSource|undefined,serviceId:string,value:Appearance){
  if(!source?.url||!serviceId||!source.revision||source.pending||source.selected!==serviceId||!source.services.some(s=>s.id===serviceId))return '';
  try{
    const url=new URL(source.url);
    if(!approvedStagingCheckoutOrigin(url.origin)||url.search||url.href!==source.url||
      source.url!==url.origin+url.pathname+url.hash||!/^\/checkout\/(?:detailing\/)?flow\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(url.pathname)||
      (url.pathname.startsWith('/checkout/detailing/')!==(source.kind==='detailing'))||
      (url.hash&&url.hash!==source.legacy))return '';
    return url.origin+url.pathname+installationFragment(value,source.legacy);
  }catch{return '';}
}

export function StudioDialog({title,close,children,large=false}:{title:string;close:()=>void;children:ReactNode;large?:boolean}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const node=ref.current!,before=document.activeElement;
    if(typeof node.showModal==='function')node.showModal();else node.setAttribute('open','');
    return ()=>{node.close?.();if(before instanceof HTMLElement&&before.isConnected)before.focus();};
  },[]);
  return <dialog ref={ref} aria-label={title} className={'vs-dialog'+(large?' vs-large':'')} onCancel={e=>{e.preventDefault();close();}}>
    <div className="vs-line"><h2>{title}</h2><button type="button" aria-label="Close" className="vs-link" onClick={close}>×</button></div>
    {children}
  </dialog>;
}

export function DeviceButtons({device,setDevice}:{device:string;setDevice:(v:string)=>void}){
  return <div className="vs-devices" role="group" aria-label="Preview size">
    {['Mobile','Tablet','Desktop'].map((name,i)=><button className="vs-btn" type="button" key={name}
      aria-label={name+' preview'} title={name} aria-pressed={device===name} onClick={()=>setDevice(name)}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.35">
        <rect x={[6,3,1][i]} y={[1,2,2][i]} width={[12,18,22][i]} height={[22,20,16][i]} rx={i===2?2:3}/>
        <path d={i===2?'M12 18v4m-6 0h12':'M10 19h4'}/>
      </svg></button>)}
  </div>;
}

type ShareProps={link:string;selector:ReactNode;open:(type:'hosted'|'embed')=>void;setup:()=>void;canPreview:boolean;saved:boolean};
export function V5Share({link,selector,open,setup,canPreview,saved}:ShareProps){
  const [height,setHeight]=useState('820');
  const [copied,setCopied]=useState('');
  const code=link?'<iframe title="Booking Form" src="'+link+'" referrerpolicy="no-referrer" width="100%" height="'+height+'" style="border:0"></iframe>':'';
  const message=!saved?'Save the appearance before copying a new link.':'Open Form setup and verify the publication for this service to enable copying.';
  async function copy(text:string){
    try{await navigator.clipboard.writeText(text);setCopied(text);}
    catch{setCopied('failed');}
  }
  function actions(embed:boolean){
    const body=embed?code:link;
    return <>
      {!link&&<p className="vs-warning">{message}</p>}
      <div className="vs-actions">
        <button type="button" className="vs-btn vs-primary" disabled={!link} onClick={()=>void copy(body)}>
          {body&&copied===body?'Copied ✓':embed?'Copy embed code':'Copy link'}</button>
        <button type="button" className="vs-btn" disabled={!canPreview} onClick={()=>open(embed?'embed':'hosted')}>{embed?'Preview embed':'Open preview'}</button>
      </div></>;
  }
  return <div className="vs-share">
    <section><h2>Hosted booking</h2><p>Share a verified staging installation with the saved appearance.</p>
      {selector}
      <label>Status<input readOnly value={link?'Verified staging publication':'Link unavailable'}/></label>
      <label>Public booking link<input readOnly value={link||'No verified link'} onFocus={e=>e.target.select()}/></label>
      {actions(false)}
      <button type="button" className="vs-link" onClick={setup}>Manage publication & health →</button>
    </section>
    <section><h2>Website embed</h2><p>Use the same saved design in a responsive inline frame.</p>
      <label>Presentation<input readOnly value="Inline"/></label>
      <label>Width<input readOnly value="Auto / 100%"/></label>
      <label>Height<select value={height} onChange={e=>setHeight(e.target.value)}>{['640','820','1000'].map(h=><option key={h} value={h}>{h} px</option>)}</select></label>
      {actions(true)}
      {link&&<details><summary>Embed code</summary><textarea aria-label="Embed code" readOnly value={code} onFocus={e=>e.target.select()}/></details>}
    </section>
    <p className="vs-footnote" role="status">{copied==='failed'?'Clipboard unavailable. Select and copy the link or code manually. ':''}
      Existing installations stay unchanged. Private media and browser-only images are excluded from shared links.</p>
  </div>;
}
