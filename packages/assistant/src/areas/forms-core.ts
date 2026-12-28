import {z} from 'zod';
import {InventoryService,type AssistantChange,type BusinessType,type OwnerCalendar,type OwnerInventory} from '@lumin/contracts';
import {
  defaultJourney,inspectJourney,inspectJourneyStructure,JourneyDocument,siteContrast,SiteProfile,type JourneyStep,
} from '@lumin/workflow';
import {sameBinding} from '../binding';
import {describeChanges,same,touched,type Description} from '../changes';
import {defineKind} from '../kinds';
import type {BusinessView,JourneyView} from '../state';
import {percentLabel,priceLabel} from '../money';
import {dateLabel,instantLabel,pause} from '../time';
import type {BusinessSnapshot,FormStatus,Json,ReadPort,StepDraft,ToolContext} from '../types';

/** Booking forms and their websites: the commands, and how a form gets back online after a change. */

const id=z.guid();
const custom=(step:JourneyStep)=>step.kind==='question'||step.kind==='note';
const quoted=(name:string)=>'"'+name+'"';
export const named=(names:readonly string[])=>names.length<2?names.join(''):names.slice(0,-1).join(', ')+' and '+names.at(-1);
/** The only place with the code for a website. It also carries the photos, which exist nowhere but in the owner's browser. */
export const CODE='in the Portal: Booking Journey, choose the service, Website & installation';
/** Every new version makes the code on the website useless, and only the owner can replace it. */
export const newCode=(names:readonly string[])=>'Your website needs new code for '+named(names)+'. '+(names.length>1?'These forms do':'The form does')+
  ' not load there until the new code is on the page, in place of any old one. Copy it '+CODE+'.';
/** Support enables every address by hand. Null: this server cannot see whether they have. */
export const needsSupport=(origin:string,enabled:false|null)=>'Booking Lumin support has to enable '+origin+' before a form can load there. '+
  'Send them exactly this address.'+(enabled===null?' Whether they have enabled it cannot be seen here.':'');
/** Whether they have. A form that has loaded on the address proves it, also to a server that was not told. */
export const enabledAt=(origin:string,website:Pick<NonNullable<ReadPort['website']>,'originEnabled'>,{loadedOrigins}:Pick<BusinessSnapshot,'loadedOrigins'>):boolean|null=>
  website.originEnabled(origin)??(loadedOrigins.includes(origin)||null);

export const serviceIn=(inventory:OwnerInventory,serviceId:string):InventoryService=>
  inventory.services.find(service=>service.id===serviceId)??(()=>{throw Object.assign(new Error('NOT_AVAILABLE'),{code:'NOT_AVAILABLE'});})();
/** The place a rental customer collects from. The owner confirms it when a rental form is published. */
export function pickupOf(inventory:OwnerInventory,service:InventoryService):{id:string;name:string}|null{
  const location=service.rental?inventory.locations.find(item=>item.id===service.locationId):undefined;
  return location?{id:location.id,name:location.name}:null;
}

// ---- The form ---------------------------------------------------------------

/** A free id for a step the owner adds. */
export function newStepId(document:Pick<JourneyDocument,'steps'>):string{
  for(let n=1;;n++){
    const next='custom_'+n.toString(16).padStart(12,'0');
    if(!document.steps.some(step=>step.id===next))return next;
  }
}
/** Adds the owner's own questions and notes where the product allows them: after the phone number, before the review. */
export function withExtras(document:JourneyDocument,extras:readonly JourneyStep[]):JourneyDocument{
  const steps=document.steps.filter(step=>!custom(step));
  steps.splice(steps.findIndex(step=>step.kind==='review'),0,...extras);
  return JourneyDocument.parse({...document,steps});
}
/**
 * The first form of an offering. A cleaning or removal crew has to know where to
 * go and how to reach the customer, and the product's own default asks for neither.
 */
export function firstForm(service:InventoryService,type:BusinessType):JourneyDocument{
  const document=defaultJourney(service);
  if(type!=='HOUSEKEEPING'&&type!=='JUNK_REMOVAL')return document;
  return withExtras({...document,steps:document.steps.map(step=>step.kind==='phone'?{...step,required:true}:step)},
    [{id:newStepId(document),kind:'question',label:'What is the service address?',required:true,condition:null}]);
}
/**
 * Fits a form to an offering that has changed. The required steps come from the
 * offering, everything the owner worded, added or chose is kept: how the steps are
 * grouped, a seasonal price, and whether customers only send a request. A condition
 * that no longer makes sense is dropped, and `review` names the steps it was dropped from.
 */
export function fittedForm(service:InventoryService,form:JourneyDocument,previous?:InventoryService):{document:JourneyDocument;review:string[]}{
  const next=defaultJourney(service),standard=previous?defaultJourney(previous).steps:[],review:string[]=[];
  const steps=next.steps.map(step=>{
    const old=form.steps.find(item=>item.id===step.id&&item.kind===step.kind);
    if(!old)return step;
    const worded=old.label!==standard.find(item=>item.id===step.id)?.label;
    return {...step,...(worded?{label:old.label}:{}),...(step.kind==='phone'?{required:old.required}:{})};
  });
  const mode=service.detailing?.serviceMode;
  const extras=form.steps.filter(custom).map(step=>{
    const c=step.condition;
    const pointless=c&&(c.field==='location'?!mode||mode!=='Both'&&mode.toLowerCase()!==c.value
      :c.field==='category'?!service.rental||c.value!==service.categoryId
      :!['SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT'].includes(service.mode)||c.value>=service.capacity);
    if(!pointless)return step;
    review.push(step.label);
    return {...step,condition:null};
  });
  return {document:withExtras({...form,serviceId:next.serviceId,steps},extras),review};
}

const when=(step:JourneyStep)=>{
  const c=step.condition;
  return !c?'':c.field==='location'?', only for '+(c.value==='mobile'?'work at the customer':'work in the shop')
    :c.field==='guests'?', only for more than '+c.value+' guests':', only for this category';
};
/** `15% off the fare, departures from Tue, Jun 1, 2027 to Tue, Aug 31, 2027`. */
export const seasonLabel=({kind,value,currency,startsOn,endsOn,enabled}:NonNullable<JourneyDocument['promotion']>)=>
  (kind==='percentage'?percentLabel(value)+' off the fare':priceLabel(value,currency)+' off each booking')+
  ', departures from '+dateLabel(startsOn)+' to '+dateLabel(endsOn)+(enabled?'':', switched off');
export const REQUEST_ONLY='send a quote request, nothing is booked, reserved or paid';
/**
 * Every step in words. The wording of the fixed steps is on one line, everything the owner decides has its own.
 * What customers can do is said where it is not the usual, or where `outcome` asks for it because it changes.
 */
export function describeForm(document:JourneyDocument,outcome=!!document.inquiryOnly):Description{
  const counters={question:0,note:0};
  const a=document.arrangement;
  return [
    ...(outcome?[['Customers can',document.inquiryOnly?REQUEST_ONLY:'book and pay'] as const]:[]),
    ...(document.promotion?[['Seasonal price',seasonLabel(document.promotion)] as const]:[]),
    ...(a?[['Customer screens',[a.layout,a.hideAddons&&'hide optional add-ons',a.separateQuestions&&'separate questions',
      a.splitCheckout&&'separate checkout'].filter(Boolean).join(', ')] as const]:[]),
    ['Steps',document.steps.filter(step=>!custom(step)).map(step=>step.label).join(' › ')],
    ['Phone number',document.steps.find(step=>step.kind==='phone')?.required?'required':'optional'],
    ...document.steps.filter(custom).map(step=>step.kind==='question'
      ?['Question '+(++counters.question),step.label+' ('+(step.required?'required':'optional')+when(step)+')'] as const
      :['Note '+(++counters.note),step.label+(step.condition?' ('+when(step).slice(2)+')':'')] as const),
  ];
}
/** The rows for what the owner added. */
export const NUMBERED=/^(Question|Note) \d/;
/**
 * What a card says when one version of a form takes the place of another. Questions and notes are numbered separately,
 * so a note between two questions needs a row for the order. If nothing but the order changes, that row is all there is.
 */
function formChanges(before:JourneyDocument|null,after:JourneyDocument|null):AssistantChange[]{
  const own=(form:JourneyDocument|null)=>form?.steps.filter(custom)??[];
  const outcome=[before,after].some(form=>form?.inquiryOnly),read=(form:JourneyDocument|null)=>form&&describeForm(form).flatMap(([field,value])=>NUMBERED.test(field)?[field[0]+value!]:[]).sort();
  const moved=same(read(before),read(after)),ordered=moved||[before,after].some(form=>/note.*question/.test(own(form).map(step=>step.kind).join()));
  const rows=(form:JourneyDocument|null):Description|null=>form&&[...describeForm(form,outcome).filter(([field])=>!moved||!NUMBERED.test(field)),
    ...(ordered?[['Order of questions and notes',own(form).map(step=>step.label).join(' › ')||null] as const]:[])];
  return describeChanges(rows(before),rows(after));
}

const HOURS='Set business hours and a service policy with enough overlapping hours for the service and its buffers.';
/** What the product says about a form that cannot be published, in the owner's words. */
const REASONS:Record<string,string>={
  'Activate this offering before publishing.':'The service is switched off.',
  'Choose an active location in this business.':'The location of the service is switched off.',
  'Choose an active category in this business.':'The category of the service is switched off.',
  'Choose a resource that matches this service location, allocation mode and capacity.':
    'Its vehicle, boat, crew or item does not match the service. Check the location, the number of guests and whether it can be shared.',
  'No eligible resource is available for this service.':
    'None of its vehicles, boats, crews or items can be used. They are switched off, in maintenance or at a location that is switched off.',
  'Choose a guest threshold below the available guest limit.':'A question is only for groups larger than anybody can book.',
  'Restore the required steps, order and catalog fields for this offering.':'The service has changed since the form was saved, so the form no longer fits it.',
  'Use a discount that reduces the tour price and leaves a positive charge for one guest.':
    'Its seasonal price does not fit the price of the service any more: something has to be left to pay for one guest. Take a smaller discount, or none.',
  'Check the business type and currency for this promotion.':'Its seasonal price is not possible for this business. Take it off.',
};
/** What is missing before a form can be published. The product decides, this only says it more plainly. */
export function missingFor(calendar:OwnerCalendar,service:InventoryService,document:JourneyDocument):string[]{
  const issues=inspectJourney(calendar,document),has=(scope:string,targetId:string|null)=>calendar.schedules.some(row=>row.scope===scope&&row.targetId===targetId);
  const hours=[...(has('business',null)?[]:['The business has no opening hours yet.']),...(has('service',service.id)?[]:['The service has no booking rules yet.'])];
  // Without a usable unit or place there are no common hours either, but then the hours are not what the owner has to change.
  if(!hours.length&&!issues.some(issue=>/location|category|resource/.test(issue)))
    hours.push('The opening hours are too short for the service with its preparation, cleaning and travel time, or its unit is not available then.');
  return [...new Set(issues.flatMap(issue=>issue===HOURS?hours:REASONS[issue]??issue))];
}

const SaveForm=z.strictObject({serviceId:id,document:JourneyDocument});
export const saveForm=defineKind<z.output<typeof SaveForm>,{draft:Json;name:string}>({
  kind:'journey.save',area:'booking_form',object:'booking_form',command:SaveForm,
  writes:command=>['form:'+command.serviceId],reads:command=>['service:'+command.serviceId],
  // The name is the title that customers read on the form.
  facts:async(view,command)=>({draft:(await view.journey(command.serviceId)).draft as Json,name:serviceIn((await view.calendar()).inventory,command.serviceId).name}),
  show:(command,{draft,name})=>({target:{id:command.serviceId,name:'Booking form of '+quoted(name)},changes:formChanges(draft as unknown as JourneyDocument|null,command.document)}),
  async refusal(view,command){
    const calendar=await view.calendar(),service=calendar.inventory.services.find(item=>item.id===command.serviceId);
    if(!service)return 'This offering does not exist.';
    if(service.mode==='RESERVATION_GROUP')return 'A combined trip is only an outline and has no booking form.';
    const issues=inspectJourneyStructure(calendar,command.document);
    return issues.length?'The form cannot be saved like this. '+issues.map(issue=>REASONS[issue]??issue).join(' '):null;
  },
  project:{journey:(value,command)=>value.serviceId===command.serviceId?{...value,draft:command.document}:value},
  async apply({port,view,command,key}){
    const calendar=await view.calendar(),current=await port.journey!.read(command.serviceId),service=serviceIn(calendar.inventory,command.serviceId);
    await port.journey!.write({action:'save',serviceId:command.serviceId,revision:current.revision,inventoryRevision:calendar.inventory.revision,
      calendarRevision:calendar.revision,idempotencyKey:key,document:command.document});
    return {object:{type:'booking_form',id:command.serviceId,name:service.name},lines:['Saved the booking form of '+quoted(service.name)+' as a draft.']};
  },
});

const PublishForm=z.strictObject({serviceId:id,pickup:z.strictObject({id,name:z.string()}).nullable()});
const liveOf=(form:JourneyView)=>form.versions.find(version=>version.versionId===form.activeVersionId);
/** Which published versions only take quote requests. A version never changes, and customers who are booking wait while a form is read. */
const requestsOnly=new Map<string,boolean>();
/** Whether customers can only send a quote request with the published form. The state of a form does not say so, only the form does. */
export async function onlyRequests(view:BusinessView,serviceId:string):Promise<boolean>{
  if(!view.has('journey'))return false;
  const id=view.has('snapshot')?(await view.form(serviceId))?.versionId:null,known=id?requestsOnly.get(id):undefined;
  if(known!==undefined)return known;
  const live=liveOf(await view.journey(serviceId)),only=!!live?.document.inquiryOnly;
  // One that is only proposed can still be written again under the same id.
  if(live?.publishedAt){
    if(requestsOnly.size>9999)requestsOnly.clear();
    requestsOnly.set(live.versionId,only);
  }
  return only;
}
export const publishForm=defineKind<z.output<typeof PublishForm>,{draft:Json;live:Json;timezone:string}>({
  kind:'journey.publish',area:'booking_form',object:'booking_form',command:PublishForm,
  // Connecting a website needs the version this creates.
  creates:()=>true,
  writes:command=>['form:'+command.serviceId],reads:command=>['service:'+command.serviceId,'catalog','hours','business'],
  async facts(view,command){
    const [form,calendar]=[await view.journey(command.serviceId),await view.calendar()];
    // What is published and not which version it is: another waiting card may publish the same once more.
    return {draft:form.draft as Json,live:(liveOf(form)?.document??null) as Json,timezone:calendar.timezone};
  },
  async show(command,facts,view){
    const [inventory,form]=[await view.inventory(),await view.journey(command.serviceId)],service=serviceIn(inventory,command.serviceId);
    const {draft,live}=facts as unknown as {draft:JourneyDocument|null;live:JourneyDocument|null};
    // One that is offline may come back as the version it was, which only turns out on approval, see `already`.
    const [before,after]=!live?['Not published','Published']:form.publishedIssues.length?['Has to be published again','Published again']:['Published','New version published'];
    return {target:{id:command.serviceId,name:'Booking form of '+quoted(service.name)},changes:[
      {field:'Status',before,after},
      ...(command.pickup?[{field:'Pickup location',before:null,after:command.pickup.name}]:[]),
      ...formChanges(live,draft),
    ]};
  },
  async refusal(view,command){
    const calendar=await view.calendar(),form=await view.journey(command.serviceId),service=calendar.inventory.services.find(item=>item.id===command.serviceId);
    if(!service)return 'This offering does not exist.';
    if(!form.draft)return 'There is no booking form for this offering yet. Propose one first.';
    const missing=missingFor(calendar,service,form.draft);
    if(missing.length)return 'The booking form cannot be published yet. '+missing.join(' ');
    if(!same(command.pickup,pickupOf(calendar.inventory,service)))return 'The pickup location of this rental has changed.';
    const live=liveOf(form);
    return live&&!form.publishedIssues.length&&same(live.document,form.draft)?'This form is already published exactly like this.':null;
  },
  // It went offline because a unit, the service or the hours were switched off, and fits again now that they are back.
  async already(view,command){
    const form=await view.journey(command.serviceId),live=liveOf(form);
    if(!live||form.publishedIssues.length||!same(live.document,form.draft))return null;
    const {name}=serviceIn(await view.inventory(),command.serviceId);
    return {created:live.versionId,object:{type:'booking_form',id:command.serviceId,name},lines:['The booking form of '+quoted(name)+' is online again as it was.']};
  },
  project:{journey:(value,command,version)=>value.serviceId!==command.serviceId||!value.draft?value
    :{...value,activeVersionId:version,publishedIssues:[],versions:[{versionId:version,publishedAt:null,document:value.draft},...value.versions]}},
  async apply({port,view,command,key}){
    const calendar=await view.calendar(),current=await port.journey!.read(command.serviceId),service=serviceIn(calendar.inventory,command.serviceId);
    const saved=await port.journey!.write({action:'publish',serviceId:command.serviceId,revision:current.revision,inventoryRevision:calendar.inventory.revision,
      calendarRevision:calendar.revision,idempotencyKey:key,reviewedTimezone:calendar.timezone,...(command.pickup?{reviewedPickup:command.pickup}:{})});
    return {created:saved.activeVersionId!,object:{type:'booking_form',id:command.serviceId,name:service.name},
      lines:['Published the booking form of '+quoted(service.name)+'.']};
  },
});

/** `Version 2 (Thu, Dec 24, 2026, 9:00 AM)`, counted from the first one. */
export function versionName(form:JourneyView,version:JourneyView['versions'][number],zone:string):string{
  return 'Version '+(form.versions.length-form.versions.indexOf(version))+(version.publishedAt?' ('+instantLabel(version.publishedAt,zone)+')':'');
}
const RestoreForm=z.strictObject({serviceId:id,versionId:id});
export const restoreForm=defineKind<z.output<typeof RestoreForm>,{live:string|null}>({
  kind:'journey.rollback',area:'booking_form',object:'booking_form',command:RestoreForm,
  writes:command=>['form:'+command.serviceId],reads:command=>['service:'+command.serviceId,'catalog','hours','business'],
  facts:async(view,command)=>({live:(await view.journey(command.serviceId)).activeVersionId}),
  async show(command,facts,view){
    const [calendar,form]=[await view.calendar(),await view.journey(command.serviceId)];
    const from=form.versions.find(version=>version.versionId===facts.live),to=form.versions.find(version=>version.versionId===command.versionId);
    return {target:{id:command.serviceId,name:'Booking form of '+quoted(serviceIn(calendar.inventory,command.serviceId).name)},changes:[
      {field:'Published version',before:from?versionName(form,from,calendar.timezone):null,after:to?versionName(form,to,calendar.timezone):'Unknown version'},
      ...formChanges(from?.document??null,to?.document??null)]};
  },
  async refusal(view,command){
    const form=await view.journey(command.serviceId);
    return !form.versions.some(version=>version.versionId===command.versionId)?'This version does not exist.'
      :form.activeVersionId===command.versionId?'This version is already the published one.':null;
  },
  project:{journey:(value,command)=>value.serviceId===command.serviceId?{...value,activeVersionId:command.versionId,publishedIssues:[]}:value},
  async apply({port,view,command,key}){
    const calendar=await view.calendar(),current=await port.journey!.read(command.serviceId),service=serviceIn(calendar.inventory,command.serviceId);
    await port.journey!.write({action:'rollback',serviceId:command.serviceId,revision:current.revision,inventoryRevision:calendar.inventory.revision,
      calendarRevision:calendar.revision,idempotencyKey:key,versionId:command.versionId});
    return {object:{type:'booking_form',id:command.serviceId,name:service.name},lines:['The earlier booking form of '+quoted(service.name)+' is published again.']};
  },
});

// ---- The website ------------------------------------------------------------

/** The same neutral look the Portal starts with. */
export const FIRST_PROFILE:Omit<SiteProfile,'origin'>={
  platform:'generic',headingFont:'Arial',bodyFont:'Arial',primary:'#203451',secondary:'#152340',surface:'#ffffff',text:'#171921',
  radius:16,spacing:16,button:'rounded',input:'outlined',card:'flat',motion:'none',mobile:390,tablet:768,desktop:1280,componentRefs:[],
};
const describeProfile=(profile:SiteProfile):Description=>[
  ['Website',profile.origin],['Website builder',profile.platform==='framer'?'Framer':'Any'],
  ['Heading font',profile.headingFont],['Text font',profile.bodyFont],
  ['Main colour',profile.primary],['Second colour',profile.secondary],['Background',profile.surface],['Text colour',profile.text],
  ['Rounded corners',profile.radius+' px'],['Spacing',profile.spacing+' px'],['Buttons',profile.button],['Input fields',profile.input],
  ['Cards',profile.card],['Movement',profile.motion],
  ['Screen widths','phone '+profile.mobile+', tablet '+profile.tablet+', desktop '+profile.desktop+' px'],
  ['Framer components',profile.componentRefs.join(', ')||null],
];
/** Why this look cannot be used, in words that say what to change. */
export function profileProblem(profile:SiteProfile):string|null{
  if(siteContrast(profile.surface,profile.text)<4.5)return 'The text colour is too close to the background to be read. Choose a darker or lighter one.';
  if(siteContrast(profile.surface,profile.primary)<3)return 'The main colour is too close to the background, so buttons would hardly be visible.';
  const parsed=SiteProfile.safeParse(profile);
  return parsed.success?null:'Check these values: '+parsed.error.issues.slice(0,4).map(issue=>issue.path.join('.')+' '+issue.message).join('; ');
}
const profileFields=z.custom<Partial<SiteProfile>>(value=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length>0);
const StyleWebsite=z.union([z.strictObject({serviceId:id,value:SiteProfile}),z.strictObject({serviceId:id,patch:profileFields})]);
type StyleWebsite=z.output<typeof StyleWebsite>;
const merged=(command:StyleWebsite,profile:SiteProfile|null):SiteProfile|null=>'value' in command?command.value:profile&&{...profile,...command.patch};
export const styleWebsite=defineKind<StyleWebsite,Json>({
  kind:'website.profile',area:'website',object:'website',command:StyleWebsite,
  writes:command=>['website:'+command.serviceId],reads:command=>['service:'+command.serviceId],
  async facts(view,command){
    const {profile}=await view.website(command.serviceId);
    return 'value' in command?{profile:profile as Json}:profile&&touched(profile,command.patch);
  },
  async show(command,_facts,view){
    const [inventory,{profile}]=[await view.inventory(),await view.website(command.serviceId)],next=merged(command,profile);
    return {target:{id:command.serviceId,name:'Website of '+quoted(serviceIn(inventory,command.serviceId).name)},
      changes:describeChanges(profile&&describeProfile(profile),next&&describeProfile(next))};
  },
  async refusal(view,command){
    const {profile}=await view.website(command.serviceId),next=merged(command,profile);
    if(!next)return 'No website is set for this offering yet. Give its address first.';
    if(profile&&same(profile,next))return 'The website already looks like this.';
    return profileProblem(next);
  },
  project:{website:(value,command)=>value.serviceId===command.serviceId?{...value,profile:merged(command,value.profile)}:value},
  async apply({port,view,command,key}){
    const current=await port.website!.read(command.serviceId),service=serviceIn(await view.inventory(),command.serviceId),profile=merged(command,current.profile)!;
    await port.website!.write({action:'save',serviceId:command.serviceId,revision:current.revision,idempotencyKey:key,profile});
    return {object:{type:'website',id:command.serviceId,name:service.name},lines:['Saved the website and look for '+quoted(service.name)+': '+profile.origin+'.']};
  },
});

const ConnectWebsite=z.strictObject({serviceId:id});
export const connectWebsite=defineKind<z.output<typeof ConnectWebsite>,{version:string|null;origin:string|null;connected:boolean}>({
  kind:'website.install',area:'website',object:'website',command:ConnectWebsite,
  writes:command=>['website:'+command.serviceId],reads:command=>['form:'+command.serviceId,'website:'+command.serviceId],
  async facts(view,command){
    const [form,website]=[await view.form(command.serviceId),await view.website(command.serviceId)];
    return {version:form?.versionId??null,origin:website.profile?.origin??null,connected:website.installation!==null};
  },
  async show(command,facts,view){
    const site=(await view.form(command.serviceId))?.site,service=serviceIn(await view.inventory(),command.serviceId);
    return {target:{id:command.serviceId,name:'Website of '+quoted(service.name)},changes:[{field:'Connection',
      before:site?(site.current?'The published form on ':'The form as it was on ')+site.origin:null,after:'The published form on '+facts.origin}]};
  },
  async refusal(view,command){
    const [form,website]=[await view.form(command.serviceId),await view.website(command.serviceId)];
    if(!form?.versionId)return 'The booking form has to be published before a website can be connected.';
    if(!form.current)return 'The published form no longer matches the offering. Publish it again first.';
    if(!website.profile)return 'Give the website address first.';
    return form.site?.current&&form.site.origin===website.profile.origin?'This website already shows the published form.':null;
  },
  async already(view,command){
    const form=await view.form(command.serviceId),site=form?.current?form.site:null,{profile}=await view.website(command.serviceId),{name}=serviceIn(await view.inventory(),command.serviceId);
    return site?.current&&site.origin===profile?.origin?{object:{type:'website',id:command.serviceId,name},
      lines:[quoted(name)+' is still connected to '+site.origin+'. The code on your website stays the same.']}:null;
  },
  project:{website:(value,command,site)=>value.serviceId!==command.serviceId||!value.profile?value:{...value,
    installation:{siteId:site,installationId:site,versionId:site,origin:value.profile.origin,compatibility:1}}},
  async apply({port,view,command,key}){
    const [journey,website]=[await port.journey!.read(command.serviceId),await port.website!.read(command.serviceId)],service=serviceIn(await view.inventory(),command.serviceId);
    const saved=await port.website!.write({action:'install',serviceId:command.serviceId,revision:website.revision,idempotencyKey:key,
      installationId:journey.installationId!,versionId:journey.activeVersionId!}),site=saved.installation!;
    const enabled=enabledAt(site.origin,port.website!,await view.snapshot());
    return {object:{type:'website',id:command.serviceId,name:service.name},
      lines:['Connected '+quoted(service.name)+' to '+site.origin+'.',...(enabled?[]:[needsSupport(site.origin,enabled)])],
      nextStep:{text:'Copy the new code for '+quoted(service.name)+' '+CODE+'. Put it on '+site.origin+'. Until then the form does not load there.',
        open:'website',id:command.serviceId}};
  },
});

// ---- Back online ------------------------------------------------------------

export interface BackOnline {steps:StepDraft[];consequences:string[];warnings:string[]}
/**
 * A published form stops working as soon as its price, name, hours, units or
 * questions change, because customers must never see something that is no longer
 * true. This finds the forms a draft would take offline and adds the steps that
 * publish them again, so that one approval does both.
 */
export async function backOnline(context:ToolContext,changes:readonly StepDraft[]):Promise<BackOnline>{
  const result:BackOnline={steps:[],consequences:[],warnings:[]};
  if(!context.port.journey||!context.port.snapshot||!context.port.calendar)return result;
  const before=await context.planned.calendar(),afterwards=context.after(changes),after=await afterwards.calendar(),room=20-changes.length;
  const published:string[]=[],back:string[]=[],websites:string[]=[],kept:string[]=[];
  for(const service of after.inventory.services){
    const form=await context.planned.form(service.id),previous=before.inventory.services.find(item=>item.id===service.id);
    if(!form?.versionId||!previous||sameBinding(before,after,service.id))continue;
    // The change itself will be refused, with the reason.
    if(!InventoryService.safeParse(service).success)continue;
    const name=quoted(service.name),journey=await context.planned.journey(service.id);
    // One that is offline already only stays so.
    const offline=(why:string)=>{if(form.current)result.warnings.push('The booking form of '+name+' goes offline with this change'+why);};
    if(!form.draftIsLive||!journey.draft){
      offline('. It also has edits that were never published, so look at them and publish it separately.');
      continue;
    }
    await pause();
    const {document,review}=fittedForm(service,journey.draft,previous),missing=missingFor(after,service,document);
    if(missing.length){
      offline(' and cannot be published again yet. '+missing.join(' '));
      continue;
    }
    const steps:StepDraft[]=[
      ...(same(document,journey.draft)?[]:[{kind:'journey.save' as const,command:{serviceId:service.id,document} as unknown as Json}]),
      {kind:'journey.publish',command:{serviceId:service.id,pickup:pickupOf(after.inventory,service)}},
      ...(form.site&&context.port.website?[{kind:'website.install' as const,command:{serviceId:service.id}}]:[]),
    ];
    if(result.steps.length+steps.length>room){
      offline('. There is no room for it in this proposal, so publish it separately.');
      continue;
    }
    result.steps.push(...steps);
    // Only the server knows whether everything is as it was. Then it is the same version again, and the website keeps its code.
    const returns=!form.current&&same(document,journey.draft);
    (returns?back:published).push(name);
    if(form.site)(returns&&form.site.current?kept:websites).push(name);
    if(review.length)result.warnings.push('Check these questions of '+name+', which are now always asked: '+review.join('; ')+'.');
  }
  if(published.length)result.consequences.push('The booking '+(published.length===1?'form of ':'forms of ')+named(published)+
    (published.length===1?' is':' are')+' published again in the same step, with the new details.');
  if(back.length)result.consequences.push('The booking '+(back.length===1?'form of ':'forms of ')+named(back)+(back.length===1?' comes':' come')+' back online in the same step.'+
    (kept.length?' If nothing is different from when '+(back.length===1?'it was':'they were')+' published, your website keeps its code. '+
      'Otherwise it needs new code, and the receipt says so.':''));
  if(websites.length)result.warnings.unshift(newCode(websites));
  return result;
}
