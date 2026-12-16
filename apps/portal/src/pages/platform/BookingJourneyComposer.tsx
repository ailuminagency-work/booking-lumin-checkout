import {useRef,useState} from 'react';
import type {InventoryService} from '@lumin/contracts';
import {defaultJourney,JourneyDocument} from '@lumin/workflow';
import {AppearanceEditor,useJourneyAppearance} from '../../connected/JourneyAppearanceEditor';
import {JourneyEditor} from '../../connected/JourneyEditor';
import '../../connected/service-catalog.css';
import '../../connected/owner-journey.css';

// A clearly labeled, browser-only example. This never enters OwnerJourneyPage or the runtime client.
const example:InventoryService={id:'cf7aedc5-898d-4a19-b5cf-aaae171efffa',mode:'CONFIGURABLE_PACKAGE',
  name:'Example detailing service',description:'',active:true,price:0,taxRateBp:0,durationMinutes:60,capacity:1,
  turnaroundMinutes:0,resourceId:null,categoryId:null,locationId:null,addons:[],questions:[],rental:null,
  detailing:{serviceMode:'Both',serviceArea:'Example service area',mobileSurcharge:0,vehicles:[{id:'car',label:'Car',multiplierBp:10000}]}};
const initial=()=>defaultJourney(example);

export function BookingJourneyComposerPage(){
  const design=useJourneyAppearance('demo/booking-journey/'+example.id);
  const [draft,setDraft]=useState(initial);
  const [checked,check]=useState(false);
  const notice=useRef<HTMLParagraphElement>(null);
  const valid=JourneyDocument.safeParse(draft).success;
  function change(value:JourneyDocument){setDraft(value);check(false);}
  function test(){check(true);requestAnimationFrame(()=>notice.current?.focus());}
  return <section className="owner-catalog owner-journey">
    <header className="jc-header"><div><p className="catalog-kicker">Business / Booking Journey</p>
      <h1>Booking Journey Composer</h1><p>Design and validate the steps customers see when they book an offering.</p></div>
      <div className="jc-header-actions"><span className="jc-status" data-tone="neutral">Local demo</span>
        <button type="button" className="journey-primary" onClick={test}>Test Journey</button></div>
    </header>
    <div className="jc-offering jc-panel"><div><strong>{example.name}</strong>
      <p>Try the customer design here. Workflow edits last until you leave. Reservations and publishing require a connected business.</p></div></div>
    <AppearanceEditor model={design} name={example.name} demo/>
    <p ref={notice} tabIndex={-1} className="journey-notice" role="status">{checked&&(valid?
      'Local structure check passed. Schedule and publication were not checked.':
      'The local structure check found invalid labels or rules. Review the edited steps.')}</p>
    <JourneyEditor service={example} document={draft} change={change} validate={test} canValidate
      validationState={!valid?'Action required':checked?'Local check passed':'Not checked'} publicationState="Unavailable in demo"
      settings={<section className="jc-panel jc-full-panel"><h2>Journey settings</h2><p>This example has no connected records.</p>
        <button type="button" onClick={()=>change(initial())}>Reset example</button></section>}
      history={<section className="jc-panel jc-full-panel"><h2>Version history</h2><p>Published versions are not available in this demo.</p></section>}/>
  </section>;
}
