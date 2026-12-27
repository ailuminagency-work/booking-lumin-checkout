import {useEffect,useRef,useState,type CSSProperties} from 'react';
import {formatMoney} from '@lumin/contracts';
import type {RuntimeClient,ServiceRow,PaidSimplePresentation} from '@lumin/runtime-client';
import {BookingCard,defaultFormDesign,formDesignHash,orderedSteps,readFormDesign,stepTitles,treatments,
  type FormDesign,type FormStep} from '@lumin/flow-ui/src/BookingCard';
import {CopyInstallationSnippet} from './CopyInstallationSnippet';
import {RAILWAY_STAGING_CHECKOUT_ORIGIN} from './stagingCheckoutOrigin';
import './booking-studio.css';

type Source={client:Partial<Pick<RuntimeClient,'formDesign'|'authContextRevision'>>; tenantId:string;flowId:string;revision?:number;creating?:boolean};
type Stored={key:string;revision:number;hash:string|null;phase:'ready'|'reading'|'writing'|'uncertain'};
const empty:Stored={key:'',revision:0,hash:null,phase:'ready'};
export function useBookingStyle({client,tenantId,flowId,revision,creating=false}:Source){
 const auth=client.authContextRevision?.();
 const key=flowId?tenantId+'/'+auth+'/'+flowId:'';
 const [saved,remember]=useState(empty);
 const [draft,setDraft]=useState(defaultFormDesign);
 const [step,go]=useState<FormStep>('service');
 const seq=useRef(0);
 const operation=useRef(false);
 const scope=useRef({client,key,revision});
 scope.current={client,key,revision};
 const current=key===saved.key?saved:empty;
 const locked=current.phase!=='ready'||!!revision&&!!client.formDesign&&current.key!==key;
 const dirty=formDesignHash(draft)!==(current.hash??formDesignHash(defaultFormDesign));
 const live=(at:number)=>at===seq.current&&scope.current.client===client&&scope.current.key===key&&
   scope.current.revision===revision&&auth===client.authContextRevision?.();
 async function sync(write:boolean,preserve=false){
   if(!key||!revision||!client.formDesign||operation.current||write&&(locked||!dirty||current.key!==key))return;
   const at=++seq.current;
   operation.current=true;
   remember({...current,key,phase:write?'writing':'reading'});
   try{
     const row=await client.formDesign(tenantId,flowId,revision,write?{revision:current.revision,design:formDesignHash(draft)}:undefined);
     if(!live(at))return;
     const design=row.design?readFormDesign(row.design):defaultFormDesign;
     if(!design)throw Error('Invalid design');
     if(preserve&&dirty&&row.design!==current.hash&&row.design!==formDesignHash(draft)){
       remember({...current,key,phase:'uncertain'});
       return;
     }
     remember({key,phase:'ready',revision:row.revision,hash:row.design});
     if(!preserve||!dirty)setDraft(design);
   }catch{
     if(live(at))remember({...current,key,phase:'uncertain'});
   }finally{if(at===seq.current)operation.current=false;}
 }
 const last=useRef({client,tenantId,auth,key:''});
 useEffect(()=>{
   const prev=last.current;
   const same=prev.client===client&&prev.auth===auth&&prev.tenantId===tenantId;
   // A first save allocates a flow id. Preserve the design made before it.
   const preserve=same&&(prev.key===key||(!prev.key&&creating));
   last.current={client,tenantId,auth,key};
   operation.current=false;
   if(!preserve){setDraft(defaultFormDesign);go('service');}
   if(!key||!client.formDesign||!preserve)remember(empty);
   if(revision&&key&&client.formDesign)void sync(false,preserve);
   return ()=>{seq.current++;operation.current=false;};
 },[key,revision,client,tenantId,auth,creating]);
 return {draft,setDraft,step,go,locked,dirty,saved:current,available:!!revision&&!!key&&current.key===key&&!!client.formDesign,
   save:()=>void sync(true),reload:()=>void sync(false),reset:()=>setDraft(readFormDesign(current.hash??'')??defaultFormDesign)};
}
type Studio=ReturnType<typeof useBookingStyle>;
const names={service:'Service',schedule:'Date & time',customer:'Contact',review:'Review',payment:'Payment',confirmation:'Confirmation'};
const cardNames={plain:'Plain',outline:'Outline',raised:'Elevated'};
function Choices<T extends string>({name,choices,value,onChange}:{name:string;choices:readonly (readonly [T,string])[];value:T;onChange:(v:T)=>void}){
 return <div className="bs-choice" role="group" aria-label={name}><span>{name}</span><div>{choices.map(([v,label])=>
 <button key={v} type="button" aria-pressed={value===v} onClick={()=>onChange(v)}>{label}</button>)}</div></div>;
}
export function StepDesign({studio,blocked}:{studio:Studio;blocked:boolean}){
 const {draft:d,step,go,setDraft}=studio;
 const setting=d.steps[step];
 const set=(change:Partial<FormDesign>)=>setDraft({...d,...change});
 const configure=(change:Partial<typeof setting>)=>set({steps:{...d.steps,[step]:{...setting,...change}}});
 return <div className="bs-design">
  <h3>Customer steps</h3>
  <div className="bs-step-list" role="group" aria-label="Edit a step">
   {orderedSteps(d).map((id,i)=><button type="button" key={id} aria-pressed={step===id} onClick={()=>go(id)}>
    <b>{i+1}</b><span>{names[id]}</span></button>)}
  </div>
  <fieldset disabled={blocked||studio.locked}>
   <label>Heading for {names[step].toLowerCase()}
    <select value={setting.title} onChange={e=>configure({title:Number(e.target.value) as 0|1|2})}>
     {stepTitles[step].map((label,i)=><option key={i} value={i}>{label}</option>)}
    </select>
   </label>
   <div role="group" aria-label="Card style" className="bs-cards">
    {treatments.map(card=><button key={card} type="button" aria-pressed={setting.card===card} onClick={()=>configure({card})}>
     <span data-sample={card} aria-hidden="true"><i/><i/></span>{cardNames[card]}</button>)}
   </div>
   <button type="button" className="bs-text" disabled={Object.values(d.steps).every(s=>s.card===setting.card)}
    onClick={()=>set({steps:Object.fromEntries(Object.entries(d.steps).map(([k,v])=>[k,{...v,card:setting.card}])) as FormDesign['steps']})}>Apply this card style to every step</button>
   {step==='payment'&&<p>A verified hold and test payment are required. Choose Request only for an inquiry without a charge.</p>}
   {step==='confirmation'&&<p>This screen opens only after the server confirms the booking.</p>}
   <h3>Across the form</h3>
   <Choices name="First after service" choices={[[ 'time','Date & time'],['details','Contact']]} value={d.contactFirst?'details':'time'} onChange={v=>set({contactFirst:v==='details'})}/>
   <Choices name="Headings" choices={[[ 'sans','Sans'],['serif','Serif']]} value={d.type} onChange={type=>set({type})}/>
   <Choices name="Corners" choices={[[ 'crisp','Crisp'],['soft','Soft'],['wide','Wide']]} value={d.corners} onChange={corners=>set({corners})}/>
   <Choices name="Buttons" choices={[[ 'square','Square'],['round','Rounded'],['pill','Pill']]} value={d.button} onChange={button=>set({button})}/>
   <Choices name="Progress" choices={[[ 'line','Line'],['dots','Dots'],['count','Count']]} value={d.progress} onChange={progress=>set({progress})}/>
   <Choices name="Transition" choices={[[ 'none','None'],['fade','Fade'],['slide','Slide']]} value={d.motion} onChange={motion=>set({motion})}/>
  </fieldset>
  <div className="bs-save">
   {studio.saved.phase==='uncertain'?<><p role="alert">Design unverified. Reload to check the saved version before editing. This replaces unsaved styling.</p>
     <button type="button" onClick={studio.reload}>Reload design</button></>:<>
     <button type="button" className="bs-strong" disabled={blocked||studio.locked||!studio.dirty||!studio.available} onClick={studio.save}>Save step design</button>
     <button type="button" disabled={blocked||studio.locked||!studio.dirty} onClick={studio.reset}>Reset changes</button>
     <p role="status">{studio.locked?'Checking saved design…':!studio.available?'Save the form draft first.':studio.dirty?'Unsaved step design':studio.saved.hash?'Saved step design · v'+studio.saved.revision:'Default design'}</p>
   </>}
  </div>
  <p>Step design travels with the guided link. Copy a new link or embed after changes. Existing embeds keep their original design.</p>
 </div>;
}

export function GuidedInstall({url,studio}:{url:string;studio:Studio}){
 if(!url.startsWith(RAILWAY_STAGING_CHECKOUT_ORIGIN+'/checkout/flow/')||
    !/^\/checkout\/flow\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(url.slice(RAILWAY_STAGING_CHECKOUT_ORIGIN.length)))return null;
 if(studio.locked||studio.dirty)return <p role="status">Verify and save the step design in Design before copying the guided embed.</p>;
 const link=url+formDesignHash(studio.draft);
 return <section className="bs-install" aria-label="Guided installation">
  <h3>Guided booking form</h3>
  <p>Use the link for a button, or paste the iframe into your staging site. Each version keeps its own step design.</p>
  <a href={link} rel="noopener noreferrer" target="_blank">Open guided test form ↗</a>
  <CopyInstallationSnippet label="Guided booking link" selection={link} value={link}/>
  <CopyInstallationSnippet label="Guided iframe code" selection={link} rows={4}
    value={'<iframe title="Booking form" src="'+link+'" width="100%" height="780" style="border:0" referrerpolicy="no-referrer"></iframe>'}/>
 </section>;
}

type Props={studio:Studio;service?:ServiceRow;name:string;presentation:PaidSimplePresentation;loading:boolean};
export function GuidedCanvas({studio,service,name,presentation,loading}:Props){
 const {draft:d,go,step}=studio;
 const [width,size]=useState(390);
 const [hold,reserve]=useState(false);
 useEffect(()=>{if(step!=='review')reserve(false);},[step]);
 const order=orderedSteps(d),index=order.indexOf(step);
 const [replay,play]=useState(0);
 const frame=useRef<HTMLDivElement>(null);
 const focusAfterJump=useRef(false);
 const jump=(id:FormStep)=>{
   focusAfterJump.current=id!==step&&!!frame.current?.contains(document.activeElement);
   reserve(false);
   go(id);
 };
 useEffect(()=>{
   if(focusAfterJump.current)frame.current?.querySelector('h2')?.focus();
   focusAfterJump.current=false;
 },[step]);
 const price=service&&!loading?formatMoney({amount:service.base_price,currency:service.currency}):null;
 const action=step==='confirmation'?'Start over':step==='payment'?'Preview confirmation':
   step==='review'?hold?'Preview payment':'Preview hold':'Continue';
 const next=()=>step==='review'&&!hold?reserve(true):jump(order[index+1]??'service');
 const back=()=>step==='review'&&hold?reserve(false):jump(order[index-1]??'service');
 const accent=presentation.accentColor;
 return <aside aria-label="Guided form preview" className="bs-preview" style={{'--bs-tint':accent} as CSSProperties}>
  <header><span>Guest preview</span><div role="group" aria-label="Preview size">
    {([['Phone',390],['Tablet',768],['Desktop',1024]] as const).map(([label,pixels])=>
     <button type="button" key={label} aria-pressed={width===pixels} onClick={()=>size(pixels)}>{label}</button>)}
  </div></header>
  <div className="bs-viewport">
   <div ref={frame} className="bs-frame" style={{width}} data-phone={width===390}>
    <div className="bs-sheet">
     <div className="bs-cap"><span>Preview only</span><span>Test payment</span></div>
     <h3>{name.trim()||service?.name||'Your booking form'}</h3>
     <BookingCard key={replay} design={d} step={step} accent={accent} compact={presentation.layout==='compact'} preview>
      {(step==='service'||step==='review'||step==='payment')&&
       (service&&price?<div className="guided-offer"><strong>{service.name}</strong><span>{service.duration_minutes} min</span><strong>{price} {service.currency}</strong></div>:
        <p>{loading?'Checking services…':'Select a service in Build to see its price and duration.'}</p>)}
      {step==='schedule'&&<><label>Requested date<input type="date" disabled/></label><label>Available time<select disabled><option>From your availability</option></select></label>
       <p>Customers see live times after choosing a date.</p></>}
      {step==='customer'&&<><label>Your name<input disabled placeholder="Full name"/></label><label>Email<input type="email" disabled placeholder="Email address"/></label></>}
      {step==='review'&&<p>{hold?'After the request is saved, the guest reserves the selected time.':'Guests check their contact details and time before sending an unconfirmed request.'}</p>}
      {step==='payment'&&<p>A valid hold opens the test payment. No money moves in this preview.</p>}
      {step==='confirmation'&&<p>The booking reference, service and time appear here after successful confirmation. No reservation was made in this preview.</p>}
      <div className="bl-controls">
        {index!==0&&<button type="button" className="bl-back" onClick={back}>Back</button>}
        <button type="button" className="bl-next" onClick={next}>{action}</button>
      </div>
     </BookingCard>
    </div>
   </div>
  </div>
  <div className="bs-jump">
   <select aria-label="Jump to preview step" value={step} onChange={e=>jump(e.target.value as FormStep)}>
    {order.map((s,i)=><option key={s} value={s}>{i+1} · {names[s]}</option>)}
   </select>
   <button type="button" disabled={d.motion==='none'} onClick={()=>play(n=>n+1)}>Replay motion</button>
  </div>
  <small>{width} px target · Fits this panel · Preview only</small>
 </aside>;
}
