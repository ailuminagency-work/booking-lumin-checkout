import {describe,expect,it} from 'vitest';
import {OwnerCalendar,type InventoryService,type InventoryResource} from '@lumin/contracts';
import {createWorkflowEngine} from './engine';
import {ArrangementQuestion,arrangementRequest,assistedArrangement,eligibleArrangements} from './journeyProposals';
import {JourneyArrangement,journeyScreens} from './ownerJourney';
import {matchesJourney,JourneyVersion} from './journeyWorkspace';
import {checkWebsitePreview} from './websiteAssurance';
import {SiteVariant,type SiteProfile,type WebsiteWorkspace} from './websiteAdaptation';
import {
  JourneyContract,JourneyDocument,JourneyStep,compileJourney,defaultJourney,inspectJourney,inspectJourneyStructure,
  journeyVisible,journeyWorkflow,
} from './ownerJourney';

const id=(n:number)=>'58d6090e-9654-4c42-a514-'+String(n).padStart(12,'0');
const tenantId=id(1),locationId=id(2),serviceId=id(3),resourceId=id(4),categoryId=id(5);
const allDays=Array.from({length:7},(_,weekday)=>({weekday,startMinute:480,endMinute:1080}));
function fixture(mode:Exclude<InventoryService['mode'],'RESERVATION_GROUP'>='CONFIGURABLE_PACKAGE'){
  const rental=mode==='DATE_RANGE_RESOURCE',scheduled=mode==='SCHEDULED_CAPACITY',privateTour=mode==='EXCLUSIVE_RESOURCE_SLOT';
  const detailing=mode==='CONFIGURABLE_PACKAGE';
  const unit:InventoryResource={id:resourceId,active:true,maintenance:false,locationId,vehicle:null,
    kind:rental?'vehicle':scheduled||privateTour?'vessel':detailing?'bay':'crew',mode:scheduled?'pooled':'exclusive',
    name:'Private inventory identifier',capacity:scheduled?20:1,categoryId:rental?categoryId:null,turnaroundMinutes:15};
  if(rental)unit.vehicle={make:'Sample',model:'Test',plate:'PRIVATE-PLATE',maintenanceNote:'Do not publish',year:2020,odometer:23};
  const offer:InventoryService={mode,id:serviceId,locationId,name:'Synthetic service',description:'Unpublished description',
    active:true,price:81725,taxRateBp:301,capacity:scheduled?20:privateTour?42:1,durationMinutes:rental?1440:60,
    categoryId:unit.categoryId,resourceId:rental?null:unit.id,turnaroundMinutes:rental?30:0,
    addons:[{id:'extra',name:'Optional extra',price:528}],
    questions:[{id:'option',prompt:'Choose a style',kind:'single_choice',required:true,unitPrice:0,minQty:0,maxQty:1,
      choices:[{id:'one',label:'First style',priceDelta:563}]}],
    detailing:detailing?{serviceMode:'Both',serviceArea:'North',mobileSurcharge:300,
      vehicles:[{id:'small',label:'Small car',multiplierBp:10000}]}:null,
    rental:rental?{periodMinutes:1440,minPeriods:1,maxPeriods:3,depositAmount:925}:null};
  const state=OwnerCalendar.parse({
    tenantId,timezone:'America/Aruba',revision:1,lastMutationId:id(7),defaults:null,date:'2030-06-19',days:7,
    now:'2030-06-19T11:00:00Z',events:[],blocks:[],inventory:{
      tenantId,businessType:rental?'VEHICLE_RENTAL':scheduled||privateTour?'TOURS_EXPERIENCES':detailing?'AUTO_DETAILING':'HOUSEKEEPING',
      currency:'USD',revision:4,lastMutationId:id(8),lastObjectId:serviceId,
      locations:[{id:locationId,name:'Sea front',active:true}],services:[offer],resources:[unit],
      categories:rental?[{id:categoryId,name:'Island car',active:true,description:'Private category details'}]:[],
    },schedules:[
      {scope:'business',targetId:null,windows:allDays,special:[],policy:null},
      {scope:'service',targetId:serviceId,windows:[],special:[],policy:{
        leadTimeMinutes:30,horizonDays:30,slotIntervalMinutes:15,capacity:scheduled?20:1,prepMinutes:0,cleanupMinutes:0,travelMinutes:0,
      }},
    ],
  });
  const doc=defaultJourney(offer);
  const insert=(condition:JourneyStep['condition'],overrides:Partial<JourneyStep>={})=>{
    const step:JourneyStep={id:'custom_123456abcdef',kind:'question',label:'Optional instructions',required:true,condition,...overrides};
    doc.steps.splice(doc.steps.findIndex(s=>s.id==='review'),0,step);
    return step;
  };
  return {state,doc,insert,service:state.inventory.services[0]!,resource:state.inventory.resources[0]!,
    compile:()=>compileJourney(state,doc),issues:()=>inspectJourney(state,doc)};
}

describe('journey presentation and bounded proposals',()=>{
  function scenario(){
    const f=fixture();
    const rule={field:'location',op:'eq',value:'mobile'} as const;
    f.insert(rule);
    f.insert(rule,{id:'custom_022222222222'});
    const scope={tenant:tenantId,service:f.service,document:f.doc,revision:4,inventoryRevision:2,calendarRevision:1};
    return {...f,scope};
  }
  it.each(['TIME_SLOT_SERVICE','DATE_RANGE_RESOURCE','CONFIGURABLE_PACKAGE','EXCLUSIVE_RESOURCE_SLOT','SCHEDULED_CAPACITY'] as const)(
    'keeps protected operations and the legacy shape for %s',mode=>{
      const {doc,compile}=fixture(mode);
      const previous=compile();
      expect(previous).not.toHaveProperty('arrangement');
      expect(journeyScreens(doc.steps)).toEqual(doc.steps.map(s=>[s]));
      for(const layout of ['single','guided','compact'] as const){
        doc.arrangement={layout,hideAddons:true};
        const next=compile();
        expect(next).toEqual({...previous,arrangement:doc.arrangement});
        expect(matchesJourney(doc,next)).toBe(true);
        expect(matchesJourney(doc,previous)).toBe(false);
        const groups=journeyScreens(next.steps,next.arrangement);
        expect(groups.flat()).toEqual(next.steps.filter(s=>!['confirmation','addons'].includes(s.kind)));
        expect(groups.length===1).toBe(layout==='single');
        const version={document:doc,contract:next,revision:2,publishedAt:'2026-03-03T12:00:00Z',versionId:id(6)};
        expect(JourneyVersion.safeParse(version).success).toBe(true);
        expect(JourneyVersion.safeParse({...version,contract:previous}).success).toBe(false);
      }
    });
  it('opens guided appointments on availability when service is the only selection',()=>{
    const {service}=fixture('TIME_SLOT_SERVICE');
    const {steps}=defaultJourney({...service,questions:[],addons:[]});
    const groups=journeyScreens(steps,{layout:'guided'});
    expect(groups[0]?.map(s=>s.kind)).toEqual(['service','availability','quote','hold']);
    expect(groups.flat()).toEqual(steps.slice(0,-1));
  });
  it.each([
    ['TIME_SLOT_SERVICE','Simple booking','availability'],
    ['TIME_SLOT_SERVICE','Calendar first','availability'],
    ['CONFIGURABLE_PACKAGE','Package-first booking with optional add-ons','package'],
    ['SCHEDULED_CAPACITY','Date-first booking','date'],
    ['EXCLUSIVE_RESOURCE_SLOT','Start with a date','date'],
  ] as const)('opens %s with its first supported input for "%s"',(mode,prompt,kind)=>{
    const original=fixture(mode).service;
    const service=mode==='TIME_SLOT_SERVICE'?{...original,addons:[],questions:[]}:original;
    const document=defaultJourney(service),scope={...scenario().scope,service,document};
    const request=arrangementRequest(scope,prompt),choices=request.resolve(request.local,scope);
    expect(choices).toHaveLength(1);
    expect(choices[0]!.groups[0]?.[1]?.kind).toBe(kind);
    expect(choices[0]!.groups.flat()).toEqual(document.steps.slice(0,-1));
    expect(choices[0]!.document.steps).toEqual(document.steps);
  });
  it('honors the one-card example without exposing data or dropping required, repeated or conditional inputs',()=>{
    const {scope,doc,compile}=scenario();
    const text='Customers choose a package, select a date and time, enter their details and pay. Keep it in one card. No add-ons.';
    const r=arrangementRequest(scope,text);
    const before=compile();
    expect(r.local.layouts).toEqual(['single']);
    const {document:next,groups}=r.resolve(r.local,scope)[0]!;
    expect(next.steps).toBe(doc.steps);
    expect(groups).toHaveLength(1);
    expect(groups.flat().filter(s=>s.kind==='question')).toHaveLength(2);
    expect(groups.flat().some(s=>s.kind==='addons')).toBe(false);
    expect(journeyScreens([{kind:'addons',required:true}],next.arrangement).flat()).toHaveLength(1);
    expect(doc.arrangement).toBeUndefined();
    expect(compile()).toEqual(before);
    for(const secret of [tenantId,scope.service.name,scope.service.description,'Optional instructions','81725',text])
      expect(JSON.stringify(r.context)).not.toContain(secret);
    const applied={...scope,document:next};
    const repeat=arrangementRequest(applied,text);
    expect(repeat.resolve(repeat.local,applied)[0]?.unchanged).toBe(true);
  });
  it('can split and regroup optional sections and keep earlier constraints through refinements',()=>{
    const {scope}=scenario();
    const select=(text:string,prior?:JourneyArrangement)=>{
      const r=arrangementRequest(scope,text,prior);
      return r.resolve(r.local,scope)[0]!;
    };
    const a=select('Remove add-ons');
    expect(a.document.arrangement.hideAddons).toBe(true);
    const b=select('Split checkout into its own screen',a.document.arrangement);
    expect(b.groups.at(-1)?.map(s=>s.kind)).toEqual(['review','payment']);
    expect(b.document.arrangement.hideAddons).toBe(true);
    const c=select('Separate questions',b.document.arrangement);
    expect(c.groups.at(-2)?.every(s=>s.kind==='question')).toBe(true);
    const visible=journeyScreens(scope.document.steps.filter(s=>journeyVisible(s,{location:'shop'})),c.document.arrangement);
    expect(visible.length).toBeLessThan(c.groups.length);
    const d=select('Combine questions with contact details',c.document.arrangement);
    expect(d.groups.find(g=>g.some(s=>s.kind==='name'))?.filter(s=>s.kind==='question')).toHaveLength(2);
    expect(select('Add optional service upgrade',d.document.arrangement).groups.flat().some(s=>s.kind==='addons')).toBe(true);
  });
  it('rejects stale or foreign scope, unknown component IDs, broken dependencies and changed rules',()=>{
    const {scope}=scenario();
    const r=arrangementRequest(scope,'compare arrangements');
    for(const change of [{tenant:id(99)},{revision:7},{inventoryRevision:3},{calendarRevision:5},
      {service:{...scope.service,categoryId:id(5)}},{document:{...scope.document,steps:scope.document.steps.slice(1)}}]){
      expect(()=>r.resolve(r.local,{...scope,...change})).toThrow(/changed/);
    }
    const {steps}=scope.document;
    for(const edited of [steps.slice(1),steps.filter(s=>s.kind!=='hold'),[...steps].reverse(),
      steps.map(s=>s.kind==='catalog'?{...s,id:'catalog_other'}:s),
      steps.map(s=>s.kind==='payment'?{...s,required:false}:s)]){
      expect(()=>arrangementRequest({...scope,document:{...scope.document,steps:edited}},'compare')).toThrow();
    }
    expect(()=>arrangementRequest({...scope,service:{...scope.service,id:id(99)}},'compare')).toThrow();
  });
  it('accepts only scoped ranks, without arbitrary configuration, unknown layout IDs or tool calls',()=>{
    const {scope}=scenario();
    const request=arrangementRequest(scope,'one card');
    for(const change of [{requestId:id(5)},{serviceId:id(8)},{revision:5},{tenantId},{steps:[]},{html:'<div>'},
      {action:'publish'},{layouts:[]},{layouts:['guided']},{layouts:['website']},{layouts:['single','single']},
      {layouts:['guided','single','compact','single']}]){
      expect(()=>request.resolve({...request.local,...change},scope)).toThrow();
    }
    for(const a of [{layout:'single',splitCheckout:true},{layout:'free'},{layout:'single',price:4},
      {layout:'single',css:'url()'},{layout:'single',hideAddons:1}]){
      expect(JourneyArrangement.safeParse(a).success).toBe(false);
    }
  });
  it('lets the assistant choose among everything this draft allows, and nothing else',()=>{
    const {scope,doc}=scenario(),text='Families should decide in small steps, and nobody needs the upsells';
    // The fixed patterns do not understand these words.
    expect(()=>arrangementRequest(scope,text)).toThrow(/Would you like/);
    const request=assistedArrangement(scope,text),{question}=request;
    expect(ArrangementQuestion.parse(question)).toEqual({requestId:question.requestId,serviceId:doc.serviceId,revision:scope.revision,inventoryRevision:scope.inventoryRevision,text,document:doc});
    expect(request.rule).toBeNull();
    const about={requestId:question.requestId,serviceId:question.serviceId,revision:question.revision,answer:'Small steps.'};
    const [first,second]=request.resolve({...about,arrangements:[{layout:'guided',hideAddons:true},{layout:'single'}]},scope);
    expect([first!.document.arrangement,second!.document.arrangement]).toEqual([{layout:'guided',hideAddons:true},{layout:'single'}]);
    expect(first!.document.steps).toBe(doc.steps);
    expect(first!.groups.flat().some(step=>step.kind==='addons')).toBe(false);
    // Guided steps have the payment on its own screen anyway, so this is the same grouping.
    expect(request.resolve({...about,arrangements:[{layout:'guided',splitCheckout:true}]},scope)[0]!.document.arrangement).toEqual({layout:'guided'});
    expect(request.resolve({...about,arrangements:[]},scope)).toEqual([]);
    for(const change of [{requestId:id(5)},{serviceId:id(8)},{revision:5},{tenantId},{steps:[]},{html:'<div>'},{action:'publish'},{answer:'x'.repeat(401)},{answer:undefined},
      {arrangements:[{layout:'website'}]},{arrangements:[{layout:'single',splitCheckout:true}]},{arrangements:[{layout:'guided',price:4}]},
      {arrangements:[{layout:'guided'},{layout:'guided',splitCheckout:true}]},{arrangements:[{layout:'single'},{layout:'guided'},{layout:'compact'},{layout:'compact',hideAddons:true}]}])
      expect(()=>request.resolve({...about,arrangements:[{layout:'guided'}],...change},scope),JSON.stringify(change)).toThrow(/verify/);
    for(const change of [{tenant:id(99)},{revision:7},{inventoryRevision:3},{calendarRevision:5}])
      expect(()=>request.resolve({...about,arrangements:[{layout:'guided'}]},{...scope,...change})).toThrow(/changed/);
  });
  it('never offers the assistant a grouping without the add-ons or questions that a form does not have',()=>{
    const {scope}=scenario(),bare={...scope.service,addons:[],questions:[]},document=defaultJourney(bare);
    expect(eligibleArrangements(document).every(a=>!a.hideAddons&&!a.separateQuestions)).toBe(true);
    const request=assistedArrangement({...scope,service:bare,document},'small steps please'),{requestId,serviceId,revision}=request.question;
    for(const arrangement of [{layout:'guided' as const,hideAddons:true}])
      // Hiding what is not there changes no screen, so it counts as the plain layout.
      expect(request.resolve({requestId,serviceId,revision,answer:'',arrangements:[arrangement]},{...scope,service:bare,document})[0]!.document.arrangement).toEqual({layout:'guided'});
  });
  it('says which rule stands in the way, whatever the assistant makes of the words',()=>{
    const {scope}=scenario();
    for(const [text,rule] of [['Skip the payment',/required steps stay/],['Inquiry only please',/requires a reservation/],['Put the calendar first',/needs a selection before scheduling/],
      ['Keep it short and friendly',null],['one card and also guided steps',null],['Keep everything in one card',null]] as const){
      const {rule:said,question}=assistedArrangement(scope,text);
      if(rule)expect(said,text).toMatch(rule);else expect(said,text).toBeNull();
      expect(question.text).toBe(text);
    }
    // What no assistant can work with is not sent at all.
    for(const text of ['','<script>','x'.repeat(801)])expect(()=>assistedArrangement(scope,text)).toThrow(/plain text/);
    expect(()=>assistedArrangement({...scope,document:{...scope.document,steps:scope.document.steps.filter(step=>step.kind!=='payment')}},'one card')).toThrow(/Restore/);
    expect(()=>assistedArrangement({...scope,document:{...scope.document,inquiryOnly:true}},'one card')).toThrow(/only collects quote requests/);
  });
  it.each(['Put calendar first','Website preselected service','Skip payment','inquiry only','no online payment',
    'Change price and use one card','single card and guided steps','<script>','', 'x'.repeat(801)])(
    'rejects unsupported or ambiguous text (#%#)',text=>{
      expect(()=>arrangementRequest(scenario().scope,text)).toThrow();
    });
});

describe('independent preview assurance',()=>{
  const origin='https://site.example.test';
  const profile:SiteProfile={origin,platform:'generic',headingFont:'Cal Sans',bodyFont:'Inter',surface:'#ffffff',
    text:'#191919',primary:'#033d4a',secondary:'#012830',radius:24,spacing:12,card:'flat',input:'outlined',
    button:'pill',motion:'none',mobile:390,tablet:810,desktop:1200,componentRefs:[]};
  const {doc,compile}=fixture();
  const contract=compile();
  const ids={siteId:id(9),installationId:id(10),versionId:id(11)};
  const version={versionId:ids.versionId,revision:2,publishedAt:'2030-01-01T00:00:00Z',document:doc,contract};
  const owner:WebsiteWorkspace={tenantId,serviceId,revision:2,lastMutationId:id(12),profile,
    installation:{...ids,origin,compatibility:1},health:'HEALTHY',issues:[]};
  const observed={origin,response:{...ids,revision:2,profile,contract},renderedVersion:ids.versionId,
    states:SiteVariant.options,fields:contract.steps.map(s=>s.id),calls:['/api/website-session'],interactiveAuthority:[],
    usableInputs:contract.steps.filter(s=>s.inputType!=='none').map(s=>s.id)};
  it('blocks a missing required input even when its label is still rendered',()=>{
    const name=contract.steps.find(s=>s.kind==='name')!.id;
    const result=checkWebsitePreview(owner,version,{...observed,usableInputs:observed.usableInputs.filter(id=>id!==name)});
    expect(result.status).toBe('BROKEN');
    expect(result.issues).toContain('MISSING_INPUT_'+name);
  });
  it('allows visual variation while keeping transactions disabled and unobserved evidence unknown',()=>{
    expect(checkWebsitePreview(owner,version).status).toBe('UNKNOWN');
    const revised={...profile,primary:'#002244'};
    expect(checkWebsitePreview({...owner,profile:revised},version,
      {...observed,response:{...observed.response,profile:revised}})).toMatchObject({status:'HEALTHY',transactionSupported:false});
    expect(checkWebsitePreview(owner,version,{...observed,requiredIntegration:'unknown'}).status).toBe('UNKNOWN');
    expect(checkWebsitePreview(owner,version,{...observed,renderedVersion:id(8)}).status).toBe('UPDATE_REQUIRED');
  });
  it.each([['availability','AVAILABILITY_NOT_AUTHORITATIVE'],['quote','NON_AUTHORITATIVE_PRICE'],
    ['hold','HOLD_REQUIRED'],['confirmation','CONFIRMATION_NOT_AUTHORITATIVE'],['payment','PAYMENT_NOT_AUTHORITATIVE']])(
    'blocks local authority for %s',(kind,issue)=>{
      const result=checkWebsitePreview(owner,version,{...observed,interactiveAuthority:[contract.steps.find(s=>s.kind===kind)!.id]});
      expect(result.status).toBe('BROKEN');expect(result.issues).toContain(issue);
    });
  it('blocks stale identity, missing methods, unhandled expiry and disconnected dependencies',()=>{
    for(const delta of [{calls:[]},{calls:[...observed.calls,'/charge']},{requiredIntegration:'disconnected' as const},
      {states:observed.states.filter(s=>s!=='HOLD_EXPIRED')},{origin:'https://other.example.test'},{fields:[]},
      {response:{...observed.response,contract:{...contract,requiredOperations:[]}}}]){
      expect(checkWebsitePreview(owner,version,{...observed,...delta}).status).toBe('BROKEN');
    }
  });
});

describe('owner journey server compiler',()=>{
  it('requires enough shared operating time and distinguishes catalog answers from contact details',()=>{
    const {state,resource,service}=fixture('TIME_SLOT_SERVICE');
    service.questions[0]!.id='email';
    const doc=defaultJourney(service);
    const hours=state.schedules[0]!;
    hours.windows=[{weekday:1,startMinute:480,endMinute:485}];
    expect(inspectJourney(state,doc)).toHaveLength(1);
    hours.windows[0]!.endMinute=540;
    expect(inspectJourney(state,doc)).toHaveLength(1);
    resource.turnaroundMinutes=0;
    const contract=compileJourney(state,doc);
    expect(contract.steps.find(s=>s.id==='catalog_email')?.binding).toBe('selection.answers.email');
    expect(contract.steps.find(s=>s.id==='email')?.binding).toBe('email');
    resource.turnaroundMinutes=15;
    hours.windows=[{weekday:1,startMinute:1380,endMinute:1440},{weekday:2,startMinute:0,endMinute:15}];
    expect(inspectJourney(state,doc)).toEqual([]);
  });
  it.each(['availability','hold','quote','payment','confirmation'])('rejects optional %s even in a matching workflow',kind=>{
    const {compile,doc}=fixture();
    const contract=compile();
    contract.steps.find(s=>s.kind===kind)!.required=false;
    doc.steps.find(s=>s.kind===kind)!.required=false;
    expect(JourneyContract.safeParse({...contract,workflow:journeyWorkflow(doc)}).success).toBe(false);
  });
  it.each([
    ['CONFIGURABLE_PACKAGE','package vehicle addons location mobile_address catalog_option availability'],
    ['DATE_RANGE_RESOURCE','pickup_location pickup_date return_date category catalog_option availability resource addons driver'],
    ['SCHEDULED_CAPACITY','date time guests catalog_option availability addons'],
    ['EXCLUSIVE_RESOURCE_SLOT','date time catalog_option availability guests addons'],
    ['TIME_SLOT_SERVICE','catalog_option addons availability'],
  ] as const)('derives %s from immutable service and calendar facts',(mode,body)=>{
    const {compile,issues,doc,state}=fixture(mode);
    expect(issues()).toEqual([]);
    const c=compile();
    expect(c.steps.map(s=>s.id).join(' ')).toBe('service '+body+' quote hold name email phone review payment confirmation');
    expect(c).toMatchObject({tenantId,serviceId,mode,inventoryRevision:4,calendarRevision:1,paymentMode:'staging_mock'});
    for(const [i,step] of c.steps.entries()){
      expect(step.next).toBe(c.steps[i+1]?.id??null);
      expect(step.operation).toBeTruthy();expect(step.failure.length).toBeGreaterThan(0);
      expect(step.recovery).toBeTruthy();expect(step.validation.length).toBeGreaterThan(0);
      expect(step.inputs.length).toBeGreaterThan(0);
    }
    expect(c.steps.find(s=>s.id==='catalog_option')).toMatchObject({binding:'selection.answers.option',inputType:'select',
      choices:[{id:'one',label:'First style'}]});
    expect(c.steps.find(s=>s.id==='addons')?.choices).toEqual([{id:'extra',label:'Optional extra'}]);
    expect(c.steps.find(s=>s.id==='confirmation')?.validation).toContain('server_confirmed_only');
    expect(c.steps.find(s=>s.id==='payment')?.validation).toContain('server_amount');
    expect(c.steps.find(s=>s.id==='payment')?.recovery).toBe('getPaymentStatus');
    expect(c.runtimeScope).toBe('preview_only');
    expect(c.requiredStates).toEqual(expect.arrayContaining(['LOADING','NOT_AVAILABLE','HOLD_EXPIRED','PRICE_CHANGED',
      'PAYMENT_PROCESSING','PAYMENT_FAILED','PAYMENT_UNKNOWN','CONFIRMED']));
    expect(c.requiredOperations).toEqual(expect.arrayContaining(['getAvailability','getQuote','createHold','getHold','getPaymentStatus','getBookingStatus']));
    expect(c.forbiddenLocalAuthority).toEqual(expect.arrayContaining(['pricing','payment','confirmation']));
    expect(JourneyContract.safeParse({...c,forbiddenLocalAuthority:['pricing']}).success).toBe(false);
    expect(JourneyContract.safeParse({...c,requiredStates:['CONFIRMED']}).success).toBe(false);
    expect(JourneyContract.safeParse({...c,requiredOperations:['getBookingStatus']}).success).toBe(false);
    expect(JourneyContract.safeParse({...c,runtimeScope:'live'}).success).toBe(false);
    expect(c.workflow).toEqual(journeyWorkflow(doc));
    expect(JourneyContract.parse(JSON.parse(JSON.stringify(c)))).toEqual(c);
    expect(JSON.stringify(c)).not.toMatch(/PRIVATE-PLATE|Do not publish|Private inventory identifier|Unpublished description|81725|priceDelta|odometer/);
    state.now='2030-06-20T00:00:00Z';state.date='2030-06-20';
    expect(compile()).toEqual(c);
  });
  it('uses the existing condition engine, preserving required mobile address and custom question order',()=>{
    const {doc,insert,compile}=fixture();
    const custom=insert({field:'location',op:'eq',value:'shop'});
    const note=insert(null,{kind:'note',id:'custom_123456abcde1',required:false,label:'Arrive at the reception.'});
    doc.steps.find(s=>s.id==='phone')!.required=true;
    doc.steps.find(s=>s.id==='vehicle')!.label='Your vehicle';
    const index=doc.steps.findIndex(s=>s.id===custom.id);
    doc.steps.splice(index,2,note,custom);
    const contract=compile(),engine=createWorkflowEngine();
    const mobile=engine.nextState(contract.workflow,{location:'mobile'}),shop=engine.nextState(contract.workflow,{location:'shop'});
    expect(mobile.requiredUnanswered).toContain('mobile_address');
    expect(mobile.requiredUnanswered).toContain('phone');
    expect(mobile.visibleSteps).not.toContain(custom.id);
    expect(shop.requiredUnanswered).not.toContain('mobile_address');
    expect(shop.requiredUnanswered).toContain(custom.id);
    expect(shop.visibleSteps.indexOf(note.id)).toBeLessThan(shop.visibleSteps.indexOf(custom.id));
    expect(contract.serviceArea).toBe('North');
    expect(contract.steps.find(s=>s.id==='mobile_address')?.validation).toContain('server_service_area_required');
    expect(contract.steps.find(s=>s.id==='vehicle')?.choices).toEqual([{id:'small',label:'Small car'}]);
    doc.steps.splice(index,2);
    expect(compile().steps.some(s=>s.kind==='question'||s.kind==='note')).toBe(false);
  });
  it('rejects impossible mobile questions on a shop-only package, even in drafts',()=>{
    const {state,service}=fixture();
    Object.assign(service.detailing!,{serviceMode:'Shop',serviceArea:'',mobileSurcharge:0});
    const doc=defaultJourney(service);
    expect(compileJourney(state,doc).steps.some(s=>s.id==='mobile_address')).toBe(false);
    doc.steps.splice(-3,0,{kind:'question',id:'custom_000000123abc',label:'Where?',required:true,
      condition:{field:'location',op:'eq',value:'mobile'}});
    expect(inspectJourneyStructure(state,doc)).not.toEqual([]);
    expect(()=>compileJourney(state,doc)).toThrow();
  });
  it('exposes only the active pickup and rental category and rejects stale or different category IDs',()=>{
    const {state,service,insert,compile}=fixture('DATE_RANGE_RESOURCE');
    const question=insert({field:'category',op:'eq',value:categoryId});
    const contract=compile();
    expect(contract.steps.find(s=>s.id==='category')?.choices).toEqual([{id:categoryId,label:'Island car'}]);
    expect(contract.steps.find(s=>s.id==='pickup_location')?.choices).toEqual([{id:locationId,label:'Sea front'}]);
    expect(journeyVisible(question,{category:categoryId})).toBe(true);
    expect(journeyVisible(question,{category:id(19)})).toBe(false);
    question.condition={field:'category',op:'eq',value:id(19)};expect(compile).toThrow();
    service.durationMinutes=60;service.rental!.periodMinutes=60;
    expect(compileJourney(state,defaultJourney(service)).steps.map(s=>s.id)).toContain('return_time');
  });
  it('enforces the max guests threshold separately from the private unit count',()=>{
    for(const mode of ['SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT'] as const){
      const {insert,compile}=fixture(mode);
      const step=insert({field:'guests',op:'gt',value:8});
      expect(compile().guestLimit).toBe(mode==='SCHEDULED_CAPACITY'?20:42);
      expect(journeyVisible(step,{})).toBe(false);
      expect(journeyVisible(step,{guests:8})).toBe(false);
      expect(journeyVisible(step,{guests:9})).toBe(true);
      step.condition={field:'guests',op:'gt',value:compile().guestLimit};expect(compile).toThrow();
    }
  });
  it('protects mandatory steps, order and field bindings from deletion, duplication or forged conditions',()=>{
    const {doc,state}=fixture();
    for(const i of doc.steps.keys()){
      const removed=structuredClone(doc);removed.steps.splice(i,1);
      expect(inspectJourneyStructure(state,removed)).not.toEqual([]);
      const optional=structuredClone(doc);optional.steps[i]!.required=!doc.steps[i]!.required;
      if(doc.steps[i]!.id!=='phone')expect(()=>compileJourney(state,optional)).toThrow();
      if(i>0){
        const swapped=structuredClone(doc);swapped.steps.splice(i-1,2,doc.steps[i]!,doc.steps[i-1]!);
        expect(()=>compileJourney(state,swapped)).toThrow();
      }
    }
    const changed=structuredClone(doc);changed.steps.find(s=>s.id==='mobile_address')!.condition=null;
    expect(()=>compileJourney(state,changed)).toThrow();
    const paid=doc.steps.find(s=>s.id==='payment')!;
    for(const forged of [{price:0},{required:false},{condition:{field:'location',op:'eq',value:'shop'}},
      {kind:'note'},{label:'   '},{label:'Bad\u0000label'},{operation:'confirm'}]){
      const invalid=structuredClone(doc);
      Object.assign(invalid.steps.find(s=>s.id===paid.id)!,forged);
      expect(()=>compileJourney(state,invalid)).toThrow();
    }
    expect(JourneyDocument.safeParse({...doc,steps:[...doc.steps,paid]}).success).toBe(false);
    expect(JourneyStep.safeParse({...paid,kind:'question',id:'constructor'}).success).toBe(false);
  });
  it('blocks inactive, stale, mismatched or unavailable configuration at publication, and permits an unconfigured draft',()=>{
    const {doc,service,resource,state,compile,issues}=fixture();
    resource.maintenance=true;expect(compile).toThrow();resource.maintenance=false;
    state.inventory.locations[0]!.active=false;expect(compile).toThrow();state.inventory.locations[0]!.active=true;
    resource.active=false;expect(compile).toThrow();resource.active=true;
    service.active=false;expect(compile).toThrow();service.active=true;
    state.tenantId=id(11);expect(compile).toThrow();state.tenantId=tenantId;
    state.schedules.push({scope:'resource',targetId:resource.id,windows:allDays.map(v=>({...v,startMinute:1100,endMinute:1350})),
      special:[],policy:null});
    expect(compile).toThrow();state.schedules.pop();
    expect(issues()).toEqual([]);
    state.schedules.pop();expect(compile).toThrow();
    expect(inspectJourneyStructure(state,doc)).toEqual([]);
    state.schedules=[];expect(compile).toThrow();
    service.questions=[];expect(inspectJourneyStructure(state,doc)).not.toEqual([]);
    state.inventory.services=[];expect(issues()).not.toEqual([]);
  });
  it('rejects unsupported group shells and customer condition payloads outside the allowlist',()=>{
    const {service}=fixture('TIME_SLOT_SERVICE');
    const shell={...service,mode:'RESERVATION_GROUP' as const,active:false,price:0,taxRateBp:0,
      categoryId:null,resourceId:null,locationId:null,durationMinutes:0,questions:[],addons:[]};
    expect(()=>defaultJourney(shell)).toThrow('CAPABILITY_UNSUPPORTED');
    const example={id:'custom_012345abcdef',kind:'question',required:false,label:'More information'};
    for(const invalid of [{field:'price',op:'eq',value:'0'},{field:'guests',op:'gt',value:0},
      {field:'guests',op:'lt',value:1},{field:'location',op:'eq',value:'shop',code:'run'}]){
      expect(JourneyStep.safeParse({...example,condition:invalid}).success).toBe(false);
    }
  });
});
