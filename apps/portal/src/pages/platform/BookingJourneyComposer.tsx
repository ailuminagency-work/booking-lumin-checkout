import {useEffect, useMemo, useRef, useState} from 'react';
import type {InventoryService, Service} from '@lumin/contracts';
import {defaultJourney,JourneyDocument,journeyStructureIssues} from '@lumin/workflow';
import {AppearanceEditor,useJourneyAppearance} from '../../connected/JourneyAppearanceEditor';
import {JourneyEditor} from '../../connected/JourneyEditor';
import {journeyTemplate} from '../../connected/JourneyTemplate';
import '../../connected/service-catalog.css';
import '../../connected/owner-journey.css';
import {usePortal} from '../../components/PortalProvider';
import { demoServiceChoice, readDemoOnboarding } from '../../demo-onboarding/choice';
import { defaultJourneyFor, listJourneyBookings, readSavedJourney, saveJourney, tourEditorDocument } from '../../demo-onboarding/demoJourney';
import { JourneyWalkthrough } from './JourneyWalkthrough';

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

function initialJourney(offering: InventoryService, catalog?: Service[]) {
  const service = catalog?.find(item => item.id === offering.id);
  return (service && defaultJourneyFor(service)) ?? defaultJourney(offering);
}

export function BookingJourneyComposerPage({services,selected,catalog,timezone}:{services?:InventoryService[];selected?:InventoryService;catalog?:Service[];timezone?:string}={}){
  const chosenExamples=services?.length?[]:examplesForChosenService();
  const offerings=services?.length?services:services?[chosenExamples[0]??detailing]:chosenExamples;
  const [selectedId,setSelectedId]=useState(selected?.id);
  useEffect(()=>setSelectedId(selected?.id),[selected?.id]);
  const example=offerings.find(s=>s.id===selectedId)??selected??offerings[0]??detailing;
  const draftPreview=!!services?.length&&!catalog?.length;
  const [drafts,store]=useState<Record<string,JourneyDocument>>(()=>{
    const saved:Record<string,JourneyDocument>={};
    if(!catalog?.length)return saved;
    for(const offering of offerings){
      const document=readSavedJourney(offering.id);
      if(document)saved[offering.id]=document;
    }
    return saved;
  });
  const [savedIds,markSaved]=useState<Record<string,string>>(()=>{
    const marks:Record<string,string>={};
    for(const [id,document] of Object.entries(drafts))marks[id]=JSON.stringify(document);
    return marks;
  });
  const unsaved=!!catalog?.length&&offerings.some(item=>drafts[item.id]&&
    JSON.stringify(drafts[item.id])!==(savedIds[item.id]??JSON.stringify(initialJourney(item,catalog))));
  useEffect(()=>{
    if(!unsaved)return;
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true;};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[unsaved]);
  return <Example offerings={offerings} local={!!catalog?.length} draftPreview={draftPreview} catalog={catalog} key={example.id} example={example} choose={item=>setSelectedId(item.id)} saved={drafts[example.id]}
    savedMark={savedIds[example.id]} timezone={timezone}
    save={draft=>store(previous=>({...previous,[example.id]:draft}))}
    markSaved={document=>markSaved(previous=>({...previous,[example.id]:JSON.stringify(document)}))}/>;
}

function Example({example,choose,saved,save,offerings,local,draftPreview,catalog,savedMark,markSaved,timezone}:{offerings:InventoryService[];local:boolean;draftPreview:boolean;catalog?:Service[];timezone?:string;example:InventoryService;choose:(next:InventoryService)=>void;
  saved?:JourneyDocument;savedMark?:string;save:(draft:JourneyDocument)=>void;markSaved:(document:JourneyDocument)=>void}){
  const design=useJourneyAppearance('demo/booking-journey/'+example.id);
  const [initial]=useState(()=>initialJourney(example,catalog));
  const draft=saved??initial;
  const [checked,check]=useState(false);
  const [message,announce]=useState('');
  const [bookingTick,refreshBookings]=useState(0);
  const notice=useRef<HTMLParagraphElement>(null);
  const portalService=catalog?.find(service=>service.id===example.id);
  const schedule=tourEditorDocument(draft,portalService);
  const valid=JourneyDocument.safeParse(draft).success&&!journeyStructureIssues(example,schedule.core).length;
  const template=journeyTemplate(example,initial,draft);
  const dirty=local&&JSON.stringify(draft)!==(savedMark??JSON.stringify(initial));
  function change(value:JourneyDocument){save(value);check(false);announce('');}
  function test(){announce('');check(true);requestAnimationFrame(()=>notice.current?.focus());}
  function persist(){
    if(!valid){announce('Review invalid labels and rules before saving.');return;}
    if(!saveJourney(draft)){announce('Could not save this journey in the browser. Your edits are still here.');return;}
    markSaved(draft);
    announce('Journey saved in this browser.');
  }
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
      <div className="jc-header-actions"><span className="jc-status" data-tone={dirty?'pending':local&&savedMark?'saved':'neutral'}>{local?(dirty?'Unsaved changes':savedMark?'Saved in this browser':'Local demo'):draftPreview?'Browser draft':'Local demo'}</span>
        {local&&<button type="button" className="journey-primary" onClick={persist}>Save journey</button>}
        <button type="button" className="journey-primary" onClick={test}>Test Journey</button></div>
    </header>
    <div className="jc-offering jc-panel">
      <label>{local?"Service":draftPreview?"Service draft":"Example offering"}<select value={example.id} disabled={design.pending} onChange={e=>{
        const next=offerings.find(s=>s.id===e.target.value);
        if(next)choose(next);
      }}>{offerings.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <div><strong>{local?"Save this journey":"Transfer your steps"}</strong>
        <p id="jc-template-help">{design.pending?'Apply or undo your design edits to switch offerings. ':
          !valid?'Review invalid labels and rules before downloading. ':
          local?(dirty?'Save the journey to keep these steps after reload.':'This journey uses the saved service. Follow it to create a booking in this browser.'):
          !template?'Edit a label or add a question or note to enable download. ':''}
          {!local&&' Download edits before leaving. Import them into a matching connected offering to validate and save. Reservations and publishing require a connected business.'}</p></div>
      {!local&&<button type="button" disabled={!template} aria-describedby="jc-template-help" onClick={download}>Download steps JSON</button>}
    </div>
    <p ref={notice} tabIndex={-1} className="journey-notice" role="status">{message||(checked&&(valid?
      'Local structure check passed. Schedule and publication were not checked.':
      'The local structure check found invalid labels or rules. Review the edited steps.'))}</p>
    <AppearanceEditor model={design} name={example.name} demo/>
    <JourneyEditor service={example} document={draft} change={change} demoSchedule={schedule.fields.length?schedule:undefined} validate={test} canValidate
      demoService={portalService} timezone={timezone} appearance={design.appearance}
      validationState={!valid?'Action required':checked?'Local check passed':'Not checked'} publicationState={local?(savedMark&&!dirty?'Saved in this browser':'Not saved'):draftPreview?'Sign in to publish':'Unavailable in demo'}
      settings={<section className="jc-panel jc-full-panel"><h2>Journey settings</h2><p>{local?"This journey stays in this browser.":draftPreview?"This service draft stays in this browser.":"This example has no connected records."}</p>
        <button type="button" onClick={()=>change(initial)}>{local||draftPreview?"Reset steps":"Reset example"}</button></section>}
      history={<section className="jc-panel jc-full-panel"><h2>Version history</h2><p>{local?(savedMark?'The saved journey in this browser is the current version.':'Save the journey to keep a version in this browser.'):draftPreview?'Only published journeys have a version history.':'Published versions are not available in this demo.'}</p></section>}/>
    {local&&portalService&&<OwnerWalkthrough service={portalService} document={draft} tick={bookingTick} onBooked={()=>refreshBookings(value=>value+1)}/>}
  </section>;
}

function OwnerWalkthrough({service,document,tick,onBooked}:{service:Service;document:JourneyDocument;tick:number;onBooked:()=>void}){
  const {ctx,store}=usePortal();
  const saved=useMemo(()=>listJourneyBookings(),[tick]);
  return <JourneyWalkthrough service={service} document={document} ctx={ctx} store={store} saved={saved} onBooked={onBooked}/>;
}
