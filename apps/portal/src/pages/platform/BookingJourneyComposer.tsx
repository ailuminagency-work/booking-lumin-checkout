import {useRef,useState} from 'react';
import type {InventoryService} from '@lumin/contracts';
import {defaultJourney,JourneyDocument} from '@lumin/workflow';
import {AppearanceEditor,useJourneyAppearance} from '../../connected/JourneyAppearanceEditor';
import {JourneyEditor} from '../../connected/JourneyEditor';
import {journeyTemplate} from '../../connected/JourneyTemplate';
import '../../connected/service-catalog.css';
import '../../connected/owner-journey.css';
import { demoServiceChoice, readDemoOnboarding } from '../../demo-onboarding/choice';

// Browser-only examples. No runtime client, business session or reservation.
const detailing:InventoryService={id:'cf7aedc5-898d-4a19-b5cf-aaae171efffa',mode:'CONFIGURABLE_PACKAGE',
  name:'Example detailing service',description:'',active:true,price:0,taxRateBp:0,durationMinutes:60,capacity:1,
  turnaroundMinutes:0,resourceId:null,categoryId:null,locationId:null,addons:[],questions:[],rental:null,
  detailing:{serviceMode:'Both',serviceArea:'Example service area',mobileSurcharge:0,vehicles:[{id:'car',label:'Car',multiplierBp:10000}]}};
const examples:InventoryService[]=[detailing,
  {...detailing,id:'cf7aedc5-898d-4a19-b5cf-aaae171efffb',name:'Example shared tour',mode:'SCHEDULED_CAPACITY',
    detailing:null,capacity:12,active:false},
  {...detailing,id:'cf7aedc5-898d-4a19-b5cf-aaae171efffc',name:'Example private tour',mode:'EXCLUSIVE_RESOURCE_SLOT',
    detailing:null,capacity:8,active:false},
  {...detailing,id:'cf7aedc5-898d-4a19-b5cf-aaae171efffd',name:'Example appointment',mode:'TIME_SLOT_SERVICE',detailing:null},
];

function examplesForChosenService():InventoryService[]{
  const record=readDemoOnboarding();
  if(!record)return examples;
  const choice=demoServiceChoice(record.serviceKey);
  if(choice?.key==='car-detailing')return [detailing];
  if(choice?.key==='tours-experiences')return examples.filter(item=>item.name.includes('tour'));
  const appointment=examples.find(item=>item.name==='Example appointment')??detailing;
  return [{...appointment,name:`Example ${choice?.label??'service'}`,detailing:null}];
}

export function BookingJourneyComposerPage({services,selected}:{services?:InventoryService[];selected?:InventoryService}={}){
  const chosenExamples=examplesForChosenService();
  const offerings=services?.length?services:services?[chosenExamples[0]??detailing]:chosenExamples;
  const [example,choose]=useState(selected??offerings[0]??detailing);
  const [drafts,store]=useState<Record<string,JourneyDocument>>({});
  return <Example offerings={offerings} local={!!services?.length} key={example.id} example={example} choose={choose} saved={drafts[example.id]}
    save={draft=>store(previous=>({...previous,[example.id]:draft}))}/>;
}

function Example({example,choose,saved,save,offerings,local}:{offerings:InventoryService[];local:boolean;example:InventoryService;choose:(next:InventoryService)=>void;
  saved?:JourneyDocument;save:(draft:JourneyDocument)=>void}){
  const design=useJourneyAppearance('demo/booking-journey/'+example.id);
  const [initial]=useState(()=>defaultJourney(example));
  const draft=saved??initial;
  const [checked,check]=useState(false);
  const [message,announce]=useState('');
  const notice=useRef<HTMLParagraphElement>(null);
  const valid=JourneyDocument.safeParse(draft).success;
  const template=journeyTemplate(example,initial,draft);
  function change(value:JourneyDocument){save(value);check(false);announce('');}
  function test(){announce('');check(true);requestAnimationFrame(()=>notice.current?.focus());}
  function download(){
    if(!template)return;
    check(false);
    try{
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([JSON.stringify(template,null,2)],{type:'application/json'}));
      link.download='lumin-steps-'+example.mode.toLowerCase()+'.json';
      document.body.append(link);
      try{link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),30000);}
      announce('Steps prepared. In the connected composer, select a matching offering and use Import journey JSON. Review the validated changes before saving.');
    }catch{announce('Could not prepare the file. Your edits are still here. Try downloading again.');}
  }
  return <section className="owner-catalog owner-journey">
    <header className="jc-header"><div><p className="catalog-kicker">Business / Booking Journey</p>
      <h1>Booking Journey Composer</h1><p>Design and validate the steps customers see when they book an offering.</p></div>
      <div className="jc-header-actions"><span className="jc-status" data-tone="neutral">Local demo</span>
        <button type="button" className="journey-primary" onClick={test}>Test Journey</button></div>
    </header>
    <div className="jc-offering jc-panel">
      <label>{local?"Service draft":"Example offering"}<select value={example.id} disabled={design.pending} onChange={e=>{
        const next=offerings.find(s=>s.id===e.target.value);
        if(next)choose(next);
      }}>{offerings.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <div><strong>Transfer your steps</strong>
        <p id="jc-template-help">{design.pending?'Apply or undo your design edits to switch offerings. ':
          !valid?'Review invalid labels and rules before downloading. ':
          !template?'Edit a label or add a question or note to enable download. ':''}
          Download edits before leaving. Import them into a matching connected offering to validate and save. Reservations and publishing require a connected business.</p></div>
      <button type="button" disabled={!template} aria-describedby="jc-template-help" onClick={download}>Download steps JSON</button>
    </div>
    <p ref={notice} tabIndex={-1} className="journey-notice" role="status">{message||(checked&&(valid?
      'Local structure check passed. Schedule and publication were not checked.':
      'The local structure check found invalid labels or rules. Review the edited steps.'))}</p>
    <AppearanceEditor model={design} name={example.name} demo/>
    <JourneyEditor service={example} document={draft} change={change} validate={test} canValidate
      validationState={!valid?'Action required':checked?'Local check passed':'Not checked'} publicationState="Unavailable in demo"
      settings={<section className="jc-panel jc-full-panel"><h2>Journey settings</h2><p>{local?"This service draft stays in this browser.":"This example has no connected records."}</p>
        <button type="button" onClick={()=>change(initial)}>{local?"Reset steps":"Reset example"}</button></section>}
      history={<section className="jc-panel jc-full-panel"><h2>Version history</h2><p>Published versions are not available in this demo.</p></section>}/>
  </section>;
}
