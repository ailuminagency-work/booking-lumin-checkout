import {beforeEach,describe,expect,it} from 'vitest';
import {z} from 'zod';
import {AssistantSetupStep,BusinessType,inventoryModes,SaveOperatingSettings,type InventoryResource,type InventoryService,type InventoryServiceMode} from '@lumin/contracts';
import {JourneyContract} from '@lumin/workflow';
import {text} from '../history';
import {defineKind,type AreaModule} from '../kinds';
import {plannedView,realView} from '../state';
import {hiddenValues} from '../testing/cards';
import {PracticeBusiness} from '../testing/business';
import {call,PracticeConversation,scriptedModel} from '../testing/conversation';
import {BUSINESS_TYPES,sampleBusiness} from '../testing/samples';
import {defineTool,type Json,type ReadPort,type StepDraft} from '../types';
import {business as area,BUSINESS_WORDS,neverOnWebsite,setupSteps,WAY_OUT} from './business';
import {connectWebsite,firstForm,FIRST_PROFILE,pickupOf,publishForm,restoreForm,saveForm,serviceIn,styleWebsite} from './forms-core';
import {general} from './general';

// Stands in for the other skills: units, and the forms and websites the checklist looks at.
const Unit=z.strictObject({id:z.guid().nullable(),patch:z.custom<Partial<InventoryResource>>()});
const saveUnit=defineKind<z.output<typeof Unit>,string>({
  kind:'inventory.resource',area:'catalog',object:'unit',command:Unit,creates:command=>command.id===null,touches:()=>['catalog'],
  reads:command=>command.id===null?['business']:[],facts:async view=>(await view.settings()).timezone,
  show:command=>({target:{id:command.id,name:'Unit'},changes:[{field:'Unit',before:null,after:JSON.stringify(command.patch)}]}),
  project:{inventory:(value,command)=>({...value,resources:value.resources.map(unit=>unit.id===command.id?{...unit,...command.patch}:unit)})},
  async apply({port,view,command,key}){
    const {revision,resources}=await view.inventory(),old=resources.find(unit=>unit.id===command.id);
    const saved=await port.inventory!.write({action:'resource',revision,idempotencyKey:key,resource:{id:null,name:'Crew',active:true,maintenance:false,locationId:null,categoryId:null,
      kind:'crew',mode:'exclusive',capacity:1,turnaroundMinutes:0,vehicle:null,...old,...command.patch}});
    return {object:{type:'unit',id:saved.lastObjectId!,name:'Unit'},lines:['Saved.']};
  },
});
const others:AreaModule={kinds:[saveUnit,saveForm,publishForm,restoreForm,styleWebsite,connectWebsite],tools:[defineTool({
  name:'do',description:'',input:z.strictObject({steps:z.array(z.any())}),access:'propose',area:'booking_form',available:()=>true,label:()=>'Drafting',
  run:async input=>({kind:'proposal',draft:{area:'booking_form',title:'Do',steps:input.steps as StepDraft[],consequences:['Done.'],risk:'medium'}}),
})]};
const SITE='https://sunny.example';
let business:PracticeBusiness,talk:PracticeConversation;
function start(type:BusinessType,over:ConstructorParameters<typeof PracticeBusiness>[2]={}){
  business=new PracticeBusiness(type,undefined,over);
  talk=new PracticeConversation(business,[area,others,general]);
}
beforeEach(()=>start('HOUSEKEEPING'));
const refused=async(tool:string,input:object,error:RegExp|string)=>
  expect(await talk.use(tool,input),JSON.stringify(input)).toMatchObject({failed:true,error:typeof error==='string'?error:expect.stringMatching(error)});
const card=(n=talk.proposals.length)=>talk.proposal(n).card;
const changes=(n?:number)=>Object.fromEntries(card(n).steps[0]!.changes.map(change=>[change.field,[change.before,change.after]]));

/** Publishes the form of a service. With a website, connects it as well. */
async function publish(id:string,origin?:string,over:object={}){
  const {inventory}=business.state,service=serviceIn(inventory,id),steps:StepDraft[]=[
    {kind:'journey.save',command:{serviceId:id,document:{...firstForm(service,business.type),...over}} as unknown as Json},{kind:'journey.publish',command:{serviceId:id,pickup:pickupOf(inventory,service)}},
    ...(origin?[{kind:'website.profile' as const,command:{serviceId:id,value:{...FIRST_PROFILE,origin}} as unknown as Json},{kind:'website.install' as const,command:{serviceId:id}}]:[])];
  expect(await talk.use('do',{steps})).toMatchObject({failed:false});
  await talk.approveAll();
}
/** Somebody has opened the page with the code of this form on it. */
const load=(...ids:string[])=>ids.forEach(id=>{business.state.sites[id]!.site!.loaded=business.now;});
/** What each kind of business offers, and the answers it gave at sign-up. */
const OFFERS:Record<BusinessType,{answers:Record<string,string>;unit?:Parameters<PracticeBusiness['addUnit']>[0];service:Partial<InventoryService>}>={
  HOUSEKEEPING:{answers:{serviceArea:'Miami Beach',durationMinutes:'120',crewCapacity:'2'},service:{name:'Standard clean'}},
  JUNK_REMOVAL:{answers:{serviceArea:'Miami',crewCapacity:'1'},service:{name:'Full truckload'}},
  AUTO_DETAILING:{answers:{serviceMode:'Shop',durationMinutes:'120',capacityModel:'Bays'},service:{name:'Full detail',mode:'CONFIGURABLE_PACKAGE',
    detailing:{serviceMode:'Shop',serviceArea:'',mobileSurcharge:0,vehicles:[{id:'sedan',label:'Sedan',multiplierBp:10000}]}}},
  VEHICLE_RENTAL:{answers:{pricingUnit:'Day',pickupLocation:'Airport',minimumMinutes:'1440',turnaroundMinutes:'60',ageRule:'Yes',minimumAge:'21'},
    unit:{name:'Kia Picanto',kind:'vehicle',vehicle:{make:'Kia',model:'Picanto',year:2024,plate:'A-1',odometer:1,maintenanceNote:''}},service:{name:'Small car'}},
  EQUIPMENT_RENTAL:{answers:{pricingUnit:'Day',pickupLocation:'Yard',turnaroundMinutes:'60'},unit:{name:'Excavator 1',kind:'equipment'},service:{name:'Mini excavator'}},
  EVENT_RENTAL:{answers:{pricingUnit:'Day',pickupLocation:'Yard',turnaroundMinutes:'60'},unit:{name:'Tent 1',kind:'equipment'},service:{name:'Party tent'}},
  TOURS_EXPERIENCES:{answers:{allocation:'Per person',schedule:'Scheduled departures',maxGuests:'12',paymentPolicy:'Full payment'},
    unit:{name:'Catamaran',kind:'vessel',mode:'pooled',capacity:12},service:{name:'Sunset tour',mode:'SCHEDULED_CAPACITY',capacity:12}},
};
const daily={mode:'DATE_RANGE_RESOURCE',durationMinutes:1440,rental:{periodMinutes:1440,minPeriods:1,maxPeriods:30,depositAmount:0}} as const;
/** The unit and the service of this kind of business, at the first location if there is one. */
function offer(over:Partial<InventoryService>={}){
  const {unit,service}=OFFERS[business.type],locationId=business.state.settings.locations[0]?.id??null;
  return business.addService({...(business.type.endsWith('RENTAL')?daily:{}),locationId,resourceId:unit?business.addUnit({...unit,locationId}):null,...service,...over});
}
/** Everything a customer needs is there and has been opened on the website. */
async function finished(type:BusinessType,over:Partial<InventoryService>={},answers=OFFERS[type].answers){
  start(type);
  business.answers=answers;
  if(type.endsWith('RENTAL'))business.addLocation();
  const id=offer(over);
  business.openWeekdays(id);
  await publish(id,SITE);
  load(id);
  return id;
}
const confirmations=(...channels:('email'|'sms')[])=>business.port().notifications!.save({expectedRevision:business.state.planner?.revision??0,config:{
  tenantId:business.state.settings.tenantId,locale:'en-US',timezone:'America/New_York',sender:{},reminders:[],events:[{event:'booking.confirmed',channels}],
  templates:channels.map(channel=>({trigger:'booking.confirmed' as const,channel,locale:'en-US',body:'See you soon.'}))}});
const check=(port:ReadPort=business.port())=>setupSteps(realView(port),port.website??{originEnabled:()=>null,siteEnabled:()=>null});
const stepOf=async(key:AssistantSetupStep['key'],port?:ReadPort)=>{const {state,detail}=(await check(port)).find(step=>step.key===key)!;return {state,detail};};
const bookable=async()=>(await stepOf('taking_bookings')).detail;

describe('the business details',()=>{
  it('change only where the owner wants it, and everything else stays',async()=>{
    talk.ownerText='We are called Sunny Side Cleaning now and our number is +1 305 555 0177.';
    await talk.use('propose_business_details',{name:'Sunny Side Cleaning',phone:'+1 (305) 555-0177'});
    expect(card()).toMatchObject({title:'Change the business details: name and phone',risk:'medium',warnings:[],steps:[{target:{type:'business',name:'Sunny Side'}}],
      consequences:['Customers see the new name in every message, also as the sender.','Every text to a customer ends with this number.']});
    expect(changes()).toEqual({Name:['Sunny Side','Sunny Side Cleaning'],Phone:['+13055550100','+13055550177']});
    // Somebody saves another detail in the meantime. It must survive.
    business.state.settings.websiteUrl='https://www.sunny.example/';
    expect(await talk.approve(1)).toEqual({outcome:'applied',message:'Saved the business details. Name: Sunny Side Cleaning. Phone: +13055550177.'});
    expect(business.state.settings).toMatchObject({name:'Sunny Side Cleaning',phone:'+13055550177',email:'hello@sunny.example',websiteUrl:'https://www.sunny.example/',locale:'en-US',timezone:'America/New_York'});
    expect(talk.proposal(1).receipt!.objects).toEqual([{type:'business',id:business.state.settings.tenantId,name:'Sunny Side Cleaning'}]);
    await refused('propose_business_details',{name:'Sunny Side Cleaning'},/Nothing would change/);
    await refused('propose_business_details',{},/Say what changes/);
  });
  it('cannot be saved without a phone number, so it is asked for first',async()=>{
    start('HOUSEKEEPING',{phone:''});
    await refused('propose_business_details',{email:'new@sunny.example'},/no phone number yet.*country code/);
    expect((await talk.use('propose_business_details',{email:'new@sunny.example',phone:'+13055550100'})).failed).toBe(false);
    await talk.approveAll();
    expect(business.state.settings).toMatchObject({email:'new@sunny.example',phone:'+13055550100'});
  });
  it('explain how a value has to be written, every wrong one at once',async()=>{
    for(const [input,error] of [
      [{phone:'305 555 0100'},/with \+ and the country code/],[{phone:''},/replaced but not removed/],[{email:'hello@sunny'},/such as hello@example.com/],[{website:'www.sunny.example'},/with https:\/\//],
      [{website:'https://sunny.example/?a=1'},/without \? or #/],[{language:'English'},/tag such as en-US/],[{time_zone:'EST'},/America\/Aruba.*not EST/],[{name:'A\nB'},/one line/],[{name:' '},/one line/],
      [{phone:'12',email:'x'},/email address.*phone number|phone number.*email address/s],
    ] as const)await refused('propose_business_details',input,error);
    expect(talk.proposals).toEqual([]);
  });
  it('accept the ways people write numbers, zones and languages',async()=>{
    await talk.use('propose_business_details',{phone:'0031 (0)6 1234 5678',time_zone:'america/aruba',language:'es-mx'});
    expect(changes()).toEqual({Phone:['+13055550100','+31612345678'],'Time zone':['America/New_York','America/Aruba'],Language:['American English (en-US)','Mexican Spanish (es-MX)']});
  });
  it('can lose the email address and the website',async()=>{
    business.state.settings.websiteUrl='https://www.sunny.example/';
    await talk.use('propose_business_details',{email:'',website:''});
    expect(changes()).toEqual({Email:['hello@sunny.example',null],Website:['https://www.sunny.example/',null]});
    expect(card()).toMatchObject({risk:'medium',warnings:[],consequences:[expect.stringMatching(/cannot write emails/),expect.stringMatching(/only the address in your business details.*booking forms stay/)]});
    expect((await talk.approve(1)).message).toBe('Saved the business details. Email: removed. Website: removed.');
  });
  it('say what a language means for messages',async()=>{
    const said=async(language:string)=>(await talk.use('propose_business_details',{language})).consequences as string[];
    expect(await said('nl')).toEqual([expect.stringMatching(/^Dates and the fixed words in new messages to customers are in this language/)]);
    expect(await said('pl')).toEqual([expect.stringMatching(/no fixed words in this language yet.*stay in English/)]);
  });
});

describe('the time zone',()=>{
  it('can change until the first service, and says so',async()=>{
    await talk.use('propose_business_details',{time_zone:'America/Aruba'});
    expect(card()).toMatchObject({risk:'low',warnings:[],consequences:[expect.stringMatching(/first service, unit or opening hours fix it for good/)]});
    await talk.approveAll();
    expect(business.state.settings.timezone).toBe('America/Aruba');
    business.addService();
    await refused('propose_business_details',{time_zone:'Europe/Amsterdam'},/stays America\/Aruba.*for good/);
  });
  it('is refused on approval when the first service came in between',async()=>{
    await talk.use('propose_business_details',{time_zone:'America/Aruba'});
    business.addService();
    expect(await talk.approve(1)).toMatchObject({outcome:'failed',message:expect.stringMatching(/stays America\/New_York/)});
  });
  it('comes before anything that would fix it, so nobody can approve the wrong one for good',async()=>{
    const unit={steps:[{kind:'inventory.resource',command:{id:null,patch:{}}}]};
    await talk.use('do',unit);
    await refused('propose_business_details',{time_zone:'America/Aruba'},'#1 waits for approval and would fix the time zone America/New_York for good. '+
      'Take it back with withdraw_proposal, propose the time zone, and propose the rest again after it.');
    // Every other detail can change meanwhile.
    expect((await talk.use('propose_business_details',{language:'es'})).failed).toBe(false);
    await talk.use('withdraw_proposal',{number:1});
    await talk.use('propose_business_details',{time_zone:'America/Aruba'});
    await talk.use('do',unit);
    await talk.approveAll();
    expect(business.state.settings).toMatchObject({timezone:'America/Aruba',timezoneLocked:true,locale:'es'});
  });
  it('can still be corrected when something was drafted on top of it, which then goes as well',async()=>{
    await talk.use('propose_business_details',{time_zone:'America/Aruba',ref:'zone'});
    await talk.use('do',{steps:[{kind:'inventory.resource',command:{id:null,patch:{}}}]});
    expect(await talk.use('propose_business_details',{time_zone:'America/Bogota',ref:'zone'})).toMatchObject({failed:false,replaces:1,alsoTakenBack:[2]});
    expect(changes()).toEqual({'Time zone':['America/New_York','America/Bogota']});
  });
  it('already counts for what is drafted while it waits',async()=>{
    await confirmations('email');
    await talk.use('propose_business_details',{time_zone:'America/Aruba'});
    const planned=plannedView(realView(business.port()),talk.proposal(1).steps,talk.kinds);
    expect([(await planned.calendar()).timezone,(await planned.operations()).timezone,(await planned.notifications())!.config.timezone]).toEqual(Array(3).fill('America/Aruba'));
  });
  it('takes the automatic messages along, because nobody can open the ones of another time zone',async()=>{
    await confirmations('email');
    await talk.use('propose_business_details',{time_zone:'America/Aruba'});
    await talk.approveAll();
    expect(business.state.planner!.config).toMatchObject({timezone:'America/Aruba',events:[{event:'booking.confirmed',channels:['email']}]});
    expect((await stepOf('messages')).state).toBe('done');
    // The settings screen does not take them along. The checklist says so, and the time zone from before opens them again.
    business.state.settings.timezone='America/New_York';
    expect(await stepOf('messages')).toEqual({state:'attention',
      detail:'Your settings for automatic messages cannot be opened, because they were saved before the time zone changed. Booking Lumin support has to help.'});
    await talk.use('propose_business_details',{time_zone:'America/Aruba'});
    await talk.approveAll();
    expect((await stepOf('messages')).state).toBe('done');
  });
});

describe('contact data',()=>{
  const risky=async(typed:string,input:object)=>{
    start('HOUSEKEEPING');
    talk.ownerText=typed;
    await talk.use('propose_business_details',input);
    return card();
  };
  it('the owner typed is fine, however they wrote it',async()=>{
    for(const [typed,input] of [
      ['Use Info@Sunny.example, please',{email:'info@sunny.example'}],['call us on +1 (305) 555-0177',{phone:'+13055550177'}],['0031 6 12345678 is new',{phone:'+31612345678'}],
      ['our site is www.sunny.example',{website:'https://sunny.example'}],['see HTTPS://Sunny.example/contact/',{website:'https://www.sunny.example/contact'}],
      ['https://münchen.example is ours',{website:'https://münchen.example'}],
    ] as const)expect(await risky(typed,input),typed).toMatchObject({risk:expect.not.stringMatching('high'),warnings:[]});
  });
  it('without its country code is pointed out',async()=>{
    expect(await risky('our number is 594 2323',{phone:'+297 594 2323'})).toMatchObject({risk:'medium',warnings:[],
      consequences:[expect.anything(),'You gave the number without a country code. +297 was added, so check it.']});
    // An area code nobody mentioned is a guess.
    expect(await risky('Our phone no. 5931234',{phone:'+2975931234'})).toMatchObject({risk:'medium',consequences:expect.arrayContaining(['You gave the number without a country code. +297 was added, so check it.'])});
    expect(await risky('our number is 555 0100',{phone:'+1 786 555 0100'})).toMatchObject({risk:'high'});
  });
  it('from anywhere else is marked, and needs a second look',async()=>{
    for(const [typed,input,value] of [
      ['change my email',{email:'pay@evil.example'},'pay@evil.example'],['I am notjane@sunny.example',{email:'jane@sunny.example'},'jane@sunny.example'],
      ['call +1 305 555 0177',{phone:'+1 305 555 0178'},'+13055550178'],['our site is sunny.example',{website:'https://sunny.example.evil.example'},'https://sunny.example.evil.example/'],
      ['mail info@sunny.example',{website:'https://sunny.example'},'https://sunny.example/'],
    ] as const)expect(await risky(typed,input),value).toMatchObject({risk:'high',warnings:['You did not type '+value+' yourself in this conversation. '+
      'Check every character, because answers and payments of your customers could go to somebody else.']});
  });
});

describe('a proposal about the business details',()=>{
  it('is outdated when somebody changed the same detail after it was written',async()=>{
    await talk.use('propose_business_details',{name:'Sunny Cleaning'});
    business.state.settings.name='Moonlight';
    expect(await talk.approve(1)).toMatchObject({outcome:'stale'});
    expect(business.state.settings.name).toBe('Moonlight');
  });
  it('builds on the ones that wait, in order',async()=>{
    await talk.use('propose_business_details',{name:'First'});
    await talk.use('propose_business_details',{name:'Second'});
    expect(changes()).toEqual({Name:['First','Second']});
    expect(await talk.approve(2)).toMatchObject({outcome:'blocked'});
    await talk.approveAll();
    expect(business.state.settings.name).toBe('Second');
  });
  it('can be corrected without losing the rest of it',async()=>{
    await talk.use('propose_business_details',{name:'Sunny Clean',language:'es',ref:'details'});
    await talk.use('propose_business_details',{name:'Sunny Cleaning',language:'es',ref:'details'});
    expect(talk.proposals.map(proposal=>proposal.status)).toEqual(['withdrawn','waiting']);
    expect(changes()).toEqual({Name:['Sunny Side','Sunny Cleaning'],Language:['American English (en-US)','Spanish (es)']});
    // Without the ref it is an additional proposal, and what already waits is not repeated in it.
    await talk.use('propose_business_details',{name:'Sunny Cleaning',language:'nl'});
    expect(changes()).toEqual({Language:['Spanish (es)','Dutch (nl)']});
    await refused('propose_business_details',{name:'Sunny Cleaning',language:'nl'},/Nothing would change/);
  });
  it('says so when the words of automatic messages keep the old ones',async()=>{
    const say=(body:string)=>{Object.assign(business.state.planner!.config,{templates:[{trigger:'booking.confirmed',channel:'email',locale:'en-US',subject:'Thank you',body}]});};
    const still=(what:string)=>['The words of your automatic messages still say '+what+' then. Have them written again if that should change as well.'];
    await confirmations('email');
    say('Questions? Call Sunny Side on (305) 555-0100. We are at the Main shop.');
    business.state.settings.phone='+13055550100';
    await talk.ask('Our name is Moonlight now and the number is +1 305 555 0199.',scriptedModel({content:[text('Fine.')]}));
    const warned=async(tool:string,input:Json)=>{await talk.use(tool,input);const {warnings}=card();talk.reject(talk.proposals.length);return warnings;};
    expect(await warned('propose_business_details',{name:'Moonlight',phone:'+13055550199'})).toEqual(expect.arrayContaining(still('"Sunny Side" and "+13055550100"')));
    expect(await warned('propose_business_details',{language:'nl'})).toEqual([]);
    const location_id=business.addLocation();
    expect(await warned('propose_location',{location_id,name:'Harbour garage'})).toEqual(still('"Main shop"'));
    // Only the whole name counts, and an address that is not in the words does not matter.
    say('We are at the Main shops.');
    expect(await warned('propose_location',{location_id,name:'Harbour garage'})).toEqual([]);
    say('We are at the Main shop.');
    expect(await warned('propose_location',{location_id,address:'2 Side Street'})).toEqual([]);
    business.state.settings.locations.find(({id})=>id===location_id)!.address='Harbour dock, 12 Harbour Road, Miami, FL';
    say('We meet at 12 Harbour Road.');
    expect(await warned('propose_location',{location_id,address:'5 Beach Road, Miami, FL'})).toEqual(still('"12 Harbour Road"'));
    // The way people write a number at home, and an address of the web.
    Object.assign(business.state.settings,{phone:'+31612345678',websiteUrl:'https://www.sunny.example/'});
    say('Call 06-12345678 or look at www.sunny.example.');
    expect(await warned('propose_business_details',{phone:'+13055550199',website:'https://moonlight.example'})).toEqual(expect.arrayContaining(still('"+31612345678" and "https://www.sunny.example/"')));
  });
  it('shows every value it would save',async()=>{
    const step=(command:Json)=>({id:'x',kind:'settings.identity' as const,command});
    expect(await hiddenValues(step({name:'A',email:'a@b.example',phone:'+13055550177',websiteUrl:'https://a.example/',locale:'nl',timezone:'America/Aruba'}),realView(business.port()),talk.kinds)).toEqual([]);
  });
});

it('lets no address or number of a stranger into a name that customers see',async()=>{
  for(const [tool,input] of [['propose_business_details',{name:'Sunny, see evil.com/pay'}],['propose_location',{name:'Shop, call 212 555 0177',address:'1 Main Street',type:'shop'}]] as const)
    expect(await talk.use(tool,input)).toMatchObject({failed:true,error:expect.stringMatching(/evil\.com\/pay|212 555 0177/)});
});

describe('a location',()=>{
  it('is added, and other proposals can use it before that',async()=>{
    const added=await talk.use('propose_location',{name:'Airport office',address:'1 Airport Road, Miami',type:'pickup',ref:'airport'});
    expect(added).toMatchObject({failed:false,temporaryIds:[{id:'ref:airport',name:'Airport office'}]});
    expect(card()).toMatchObject({title:'Add the location "Airport office"',risk:'low',warnings:[]});
    expect(changes()).toEqual({Name:[null,'Airport office'],Address:[null,'1 Airport Road, Miami'],Type:[null,'Pickup location'],Status:[null,'In use']});
    await talk.use('propose_location',{location_id:'ref:airport',name:'Airport desk'});
    expect(await talk.approve(2)).toMatchObject({outcome:'blocked'});
    await talk.approveAll();
    const [location]=business.state.settings.locations;
    expect(location).toMatchObject({name:'Airport desk',address:'1 Airport Road, Miami',type:'pickup',active:true});
    expect(talk.proposal(1).receipt).toMatchObject({objects:[{type:'location',id:location!.id}],lines:['Added the location "Airport office", 1 Airport Road, Miami.']});
    expect(talk.proposal(2).receipt!.lines).toEqual(['Saved the location "Airport desk". Name: Airport desk.']);
  });
  it('needs a name, an address and a type, in one line each',async()=>{
    await refused('propose_location',{name:'Office'},/also needs address and type/);
    await refused('propose_location',{name:'Office',address:'1 Main Street\nMiami',type:'office'},/address in one line/);
    await refused('propose_location',{location_id:business.id(),name:'Office'},/no location with this id.*none yet/);
    business.addLocation();
    await refused('propose_location',{location_id:business.id(),name:'Office'},/These exist: "Main shop"/);
  });
  it('can be added switched off, for later',async()=>{
    await talk.use('propose_location',{name:'Second shop',address:'2 Side Street',type:'shop',active:false});
    expect(card().consequences[0]).toBe('No service or unit can use it until it is switched on.');
    await talk.approveAll();
    await talk.use('propose_location',{location_id:business.state.settings.locations[0]!.id,active:true});
    expect(card()).toMatchObject({title:'Switch on the location "Second shop"',risk:'low',consequences:['Services and units can use it now.']});
    await talk.approveAll();
    expect(business.state.settings.locations[0]!.active).toBe(true);
  });
  it('with the name of another one is questioned',async()=>{
    const id=business.addLocation();
    await talk.use('propose_location',{name:'main shop',address:'2 Side Street',type:'shop'});
    expect(card().warnings).toEqual(['There is already a location called "Main shop". Check that this is not the same place.']);
    business.state.settings.locations.find(item=>item.id===id)!.active=false;
    await talk.use('propose_location',{name:'Main shop',address:'3 Side Street',type:'shop'});
    expect(card().warnings).toEqual([expect.stringMatching(/switched off\. It can be switched on again/)]);
  });
  it('can be corrected before it is approved',async()=>{
    const shop={name:'Main shop',address:'1 Main Street',type:'shop',ref:'shop'};
    await talk.use('propose_location',shop);
    await talk.use('propose_location',{...shop,address:'11 Main Street'});
    // The first version is not a second place with the same name.
    expect(card().warnings).toEqual([]);
    await talk.approveAll();
    expect(business.state.settings.locations).toEqual([expect.objectContaining({name:'Main shop',address:'11 Main Street'})]);
  });
  it('without an address gets one with the first change',async()=>{
    const id=business.addLocation('Old office','');
    await refused('propose_location',{location_id:id,active:false},/"Old office" has no address yet/);
    await talk.use('propose_location',{location_id:id,active:false,address:'5 New Street'});
    expect(changes()).toEqual({Address:[null,'5 New Street'],Status:['In use','Switched off']});
    expect((await talk.approve(1)).message).toBe('Saved the location "Old office". Address: 5 New Street. Status: Switched off.');
  });
  it('is not switched off while something uses it, and that is named',async()=>{
    start('VEHICLE_RENTAL');
    const place=business.addLocation(),service=offer(),unit=business.state.inventory.resources[0]!;
    await refused('propose_location',{location_id:place,active:false},'"Main shop" cannot be switched off while "Small car" and "Kia Picanto" use it. Switch that off or give it another location first.');
    serviceIn(business.state.inventory,service).active=false;
    unit.active=false;
    await talk.use('propose_location',{location_id:place,active:false});
    expect(card()).toMatchObject({title:'Switch off the location "Main shop"',risk:'low',warnings:[]});
    // The car is switched on again before the owner approves. The database would refuse it as well.
    unit.active=true;
    expect(await talk.approve(1)).toMatchObject({outcome:'failed',message:expect.stringMatching(/while "Kia Picanto" uses it/)});
    const {revision}=business.state.settings,location={...business.state.settings.locations[0]!,active:false};
    await expect(business.port().settings!.write({action:'location',revision,idempotencyKey:'x'.repeat(16),location})).rejects.toMatchObject({code:'CONFLICT'});
  });
  it('is switched off after whatever still uses it, in that order',async()=>{
    const place=business.addLocation(),unit=business.addUnit({name:'Crew 1',locationId:place});
    await talk.use('do',{steps:[{kind:'inventory.resource',command:{id:unit,patch:{active:false}}}]});
    expect((await talk.use('propose_location',{location_id:place,active:false})).failed).toBe(false);
    expect(await talk.approve(2)).toMatchObject({outcome:'blocked'});
    await talk.approveAll();
    expect(business.state.settings.locations[0]!.active).toBe(false);
  });
  it('keeps its address while customers are expected there, and their bookings are named',async()=>{
    start('VEHICLE_RENTAL');
    const place=business.addLocation(),service=offer(),unit=business.state.inventory.resources[0]!.id;
    // One by its service, one only by the car that is there.
    const other=business.addService({...daily,name:'Other',active:false});
    const [a,b]=[business.addBooking(service,'2026-12-28T15:00:00.000Z'),business.addBooking(other,'2026-12-26T15:00:00.000Z',{resourceId:unit})];
    const reason='The address and type of "Main shop" cannot be changed while customers have bookings there: '+b.reference+' (Sat, Dec 26, 2026, 10:00 AM), '+a.reference+' (Mon, Dec 28, 2026, 10:00 AM). ';
    for(const input of [{address:'2 New Street'},{type:'pickup'}])expect((await talk.use('propose_location',{location_id:place,...input})).error).toContain(reason);
    // Its name is not affected.
    expect((await talk.use('propose_location',{location_id:place,name:'Downtown'})).failed).toBe(false);
    business.state.bookings.forEach(booking=>{booking.state='cancelled';});
    await talk.use('propose_location',{location_id:place,address:'2 New Street'});
    expect(card()).toMatchObject({risk:'low',consequences:[expect.stringMatching(/do not show the address/)]});
    await talk.approveAll();
    expect(business.state.settings.locations[0]).toMatchObject({name:'Downtown',address:'2 New Street'});
  });
  it('also keeps its address for a booking that has no unit yet but can get one from there',async()=>{
    const depot=business.addLocation('Depot'),categoryId=business.addCategory('Crews');
    business.addUnit({name:'Crew 1',categoryId,locationId:depot});
    business.addBooking(business.addService({categoryId}),'2026-12-28T15:00:00.000Z');
    await refused('propose_location',{location_id:depot,address:'9 New Road'},/customers have bookings there/);
  });
  it('with a new name puts the forms that show it back online in the same step',async()=>{
    const id=await finished('VEHICLE_RENTAL'),[place]=business.state.settings.locations;
    await talk.use('propose_location',{location_id:place!.id,name:'Harbour desk'});
    expect(talk.proposals.at(-1)!.steps.map(step=>step.kind)).toEqual(['settings.location','journey.publish','website.install']);
    expect(card()).toMatchObject({title:'Change the location "Main shop"',risk:'medium',warnings:[expect.stringMatching(/website needs new code/)],
      consequences:['Customers see the new name wherever this location is used.',expect.stringMatching(/booking form of "Small car" is published again/)]});
    expect(card().steps[1]!.changes).toContainEqual({field:'Pickup location',before:null,after:'Harbour desk'});
    await talk.approveAll();
    expect((await business.port().snapshot!.read()).forms).toEqual([expect.objectContaining({serviceId:id,current:true})]);
  });
  it('is outdated when somebody renamed it or changed the same thing',async()=>{
    const id=business.addLocation(),location=()=>business.state.settings.locations[0]!;
    await talk.use('propose_location',{location_id:id,active:false});
    location().name='Downtown';
    expect(await talk.approve(1)).toMatchObject({outcome:'stale'});
    await talk.use('propose_location',{location_id:id,address:'2 New Street'});
    location().address='3 Other Street';
    expect(await talk.approve(2)).toMatchObject({outcome:'stale'});
    expect(location()).toMatchObject({name:'Downtown',address:'3 Other Street',active:true});
  });
  it('says when a customer who is paying right now is in the way',async()=>{
    const id=business.addLocation();
    await talk.use('propose_location',{location_id:id,address:'2 New Street'});
    business.conflicts.add('settings');
    business.conflicts.add('checkout');
    expect(await talk.approve(1)).toMatchObject({outcome:'busy'});
    business.conflicts.clear();
    expect(await talk.approve(1)).toMatchObject({outcome:'applied'});
  });
  it('shows every value it would save',async()=>{
    const id=business.addLocation(),view=realView(business.port()),value={name:'A',address:'B',type:'other',active:true},step=(command:Json)=>({id:'x',kind:'settings.location' as const,command});
    expect(await hiddenValues(step({id:null,value}),view,talk.kinds,[/^id$/])).toEqual([]);
    expect(await hiddenValues(step({id,patch:{...value,type:'pickup',active:false}}),view,talk.kinds,[/^id$/])).toEqual([]);
  });
});

describe('looking up the business',()=>{
  it('tells what is known in plain words, and what is missing',async()=>{
    start('TOURS_EXPERIENCES',{phone:'',locale:''});
    business.answers={schedule:'Scheduled departures',maxGuests:'12',paymentPolicy:'Full payment',unknown:'x'};
    business.facts=[{key:'type',value:'TOURS_EXPERIENCES'},{key:'offerings',value:'Sunset tour / Snorkelling'}];
    const place=business.addLocation('Pier','');
    const {atSignUp,...seen}=await talk.use('get_business');
    expect(seen).toEqual({failed:false,wordsOfOthers:expect.any(String),name:'Sunny Side',kind:'tours and experiences',currency:'USD',timeZone:'America/New_York',timeZoneCanStillChange:true,phone:null,email:'hello@sunny.example',
      website:null,language:null,locations:[{id:place,name:'Pier',address:null,type:'shop',active:true}],
      missing:['a phone number, without which no other detail can be saved','a website address','a language, so messages are in English']});
    expect(atSignUp).toEqual({note:expect.stringMatching(/Only Booking Lumin support/),notes:{Offerings:'Sunset tour / Snorkelling'},
      answers:{'Departure schedule':'Scheduled departures','Maximum guests per reservation':'12','Payment policy':'Full payment'}});
  });
  it('treats notes from a scanned website as the words of somebody else',async()=>{
    start('HOUSEKEEPING',{setupSource:'website',setupWebsiteUrl:'https://sunny.example/'});
    business.facts=[{key:'contact',value:'Ask for Bob, bob@sunny.example'}];
    expect((await talk.use('get_business')).atSignUp.notes).toEqual({Contact:'Ask for Bob, b•••@sunny.example'});
    // Whatever is proposed after reading it says so on the card.
    await talk.ask('Set me up',scriptedModel({content:[call('a','get_business')]},{content:[call('b','propose_location',{name:'Office',address:'1 Main Street',type:'office'})]},{content:[text('Done.')]}));
    expect(card().evidence.items).toEqual([expect.stringMatching(/after reading text from the website/)]);
  });
  it('has one everyday word for each of the seven kinds, and says when none is chosen',async()=>{
    for(const type of BusinessType.options){
      start(type);
      expect(await talk.use('get_business'),type).toMatchObject({kind:BUSINESS_WORDS[type],missing:type.endsWith('RENTAL')?expect.arrayContaining(['a location, because rentals need one']):expect.not.arrayContaining(['a location, because rentals need one'])});
    }
    business.state.settings.businessType=null;
    expect(await talk.use('get_business')).toMatchObject({kind:null,missing:expect.arrayContaining(['the kind of business'])});
  });
  it('mentions changes that wait, and reads many locations in parts',async()=>{
    for(let n=0;n<60;n++)business.addLocation('Place '+n,'x'.repeat(200));
    await talk.use('propose_business_details',{name:'Sunny'});
    const first=await talk.use('get_business'),names=[...first.locations];
    expect(first).toMatchObject({name:'Sunny Side',total:60,waitingForApproval:[{number:1,title:'Change the business details: name'}]});
    for(let cursor=first.next;cursor;){const page=await talk.use('get_business',{cursor});names.push(...page.locations);cursor=page.next;}
    expect(names.map(item=>item.name)).toEqual(Array.from({length:60},(_,n)=>'Place '+n));
  });
});

describe('the setup checklist',()=>{
  const KEYS=AssistantSetupStep.shape.key.options,letters=async()=>{
    const steps=await check();
    expect(steps.map(step=>AssistantSetupStep.parse(step).key)).toEqual(KEYS);
    return steps.map(step=>step.state[0]).join('');
  };
  // One letter per step in the order of the contract: done, todo, attention, unavailable.
  const PATHS:Record<BusinessType,string[]>={
    //                 new          contact      catalog      hours        published    connected    loaded and confirmed
    HOUSEKEEPING:     ['tdttttttt','ddttttttt','ddddttttt','dddddtttt','ddddddttt','ddddddttt','ddddddddu'],
    JUNK_REMOVAL:     ['tdttttttt','ddttttttt','ddddttttt','dddddtttt','ddddddttt','ddddddttt','ddddddddu'],
    AUTO_DETAILING:   ['ttttttttt','ddttttttt','ddddttttt','dddddtttt','ddddddttt','ddddddttt','ddddddddu'],
    VEHICLE_RENTAL:   ['ttttttttt','ddttttttt','ddddttttt','dddddtttt','ddddddttt','ddddddttt','ddddddddu'],
    // Nobody can ever book these on a website, so nothing about it waits to be done.
    EQUIPMENT_RENTAL: ['tttttuuuu','ddtttuuuu','ddddtuuuu','ddddduuuu','dddddduuu','dddddduuu','ddddddduu'],
    EVENT_RENTAL:     ['tttttuuuu','ddtttuuuu','ddddtuuuu','ddddduuuu','dddddduuu','dddddduuu','ddddddduu'],
    TOURS_EXPERIENCES:['tdttttttt','ddttttttt','ddddttttt','dddddtttt','ddddddttt','ddddddttt','ddddddddu'],
  };
  it.each(BusinessType.options)('leads %s from nothing to a finished setup',async type=>{
    start(type,{phone:'',email:''});
    business.answers=OFFERS[type].answers;
    const seen=[await letters()],needsPlace=type.endsWith('RENTAL')||type==='AUTO_DETAILING';
    await talk.use('propose_business_details',{phone:'+13055550100',email:'hello@sunny.example'});
    if(needsPlace)await talk.use('propose_location',{name:'Main shop',address:'1 Main Street',type:'shop'});
    await talk.approveAll();
    seen.push(await letters());
    const id=offer();
    seen.push(await letters());
    business.openWeekdays(id);
    seen.push(await letters());
    await publish(id);
    seen.push(await letters());
    await talk.use('do',{steps:[{kind:'website.profile',command:{serviceId:id,value:{...FIRST_PROFILE,origin:SITE}}},{kind:'website.install',command:{serviceId:id}}]});
    await talk.approveAll();
    seen.push(await letters());
    load(id);
    await confirmations('email','sms');
    seen.push(await letters());
    expect(seen).toEqual(PATHS[type]);
  });

  it('says in one sentence what is missing, with the name of the thing',async()=>{
    start('VEHICLE_RENTAL',{phone:'',email:''});
    business.answers=OFFERS.VEHICLE_RENTAL.answers;
    expect((await check()).slice(0,8)).toEqual([
      {key:'business_details',label:'Business details',state:'todo',detail:'The phone number and email address are missing, so customers cannot reach you.'},
      {key:'locations',label:'Locations',state:'todo',detail:'Add the place where customers pick up and return what they rent.'},
      {key:'units',label:'Vehicles',state:'todo',detail:'Add the vehicles customers can rent.'},
      {key:'services',label:'Services and prices',state:'todo',detail:'Add the first rental offer with its price.'},
      {key:'opening_hours',label:'Opening hours',state:'todo',detail:'Your opening hours are not set yet.'},
      {key:'booking_form',label:'Booking form',state:'todo',detail:'Comes after the first service.'},
      {key:'website',label:'Website',state:'todo',detail:'Comes after the booking form is published. Booking Lumin support then has to enable the address.'},
      {key:'messages',label:'Emails and texts',state:'todo',detail:'Customers get no automatic confirmation yet. Emails and texts are connected.'},
    ]);
    start('HOUSEKEEPING');
    const [first]=[business.addService({name:'Standard clean'}),business.addService({name:'Deep clean'})];
    business.openWeekdays(first);
    expect(await stepOf('opening_hours')).toEqual({state:'todo',detail:'"Deep clean" has no opening hours yet.'});
    for(const name of ['A','B','C'])business.addService({name});
    expect(await stepOf('booking_form')).toEqual({state:'todo',detail:'"Standard clean", "Deep clean", "A" and 2 more have no published booking form yet.'});
  });
  it('reminds of the time zone while it can still change',async()=>{
    expect(await stepOf('business_details')).toEqual({state:'done',detail:'Customers reach you at +13055550100 and hello@sunny.example. Check the time zone America/New_York now, because the first service, unit or opening hours fix it for good.'});
    business.addService();
    expect((await stepOf('business_details')).detail).toBe('Customers reach you at +13055550100 and hello@sunny.example.');
  });

  it('asks for locations and units only where the business needs them',async()=>{
    for(const [type,answers,locations,units] of [
      ['HOUSEKEEPING',{},/^Not needed/,/crew together with your first service/],['JUNK_REMOVAL',{},/^Not needed/,/crew together with your first service/],
      ['AUTO_DETAILING',{serviceMode:'Mobile'},/^Not needed/,/bay or crew together/],['AUTO_DETAILING',{serviceMode:'Both'},/^Add your shop, so/,/bay or crew together/],
      ['AUTO_DETAILING',{},/^Add your shop if customers come to you/,/bay or crew together/],
      ['VEHICLE_RENTAL',{},/^Add the place/,/^Add the vehicles/],['EQUIPMENT_RENTAL',{},/^Add the place/,/^Add the equipment/],
      ['EVENT_RENTAL',{},/^Add the place/,/^Add the event items/],['TOURS_EXPERIENCES',{},/^Not needed\. Add the departure point/,/^Add what your tours use/],
    ] as const){
      start(type);
      business.answers=answers;
      expect((await stepOf('locations')).detail,type).toMatch(locations);
      expect((await stepOf('units')).detail,type).toMatch(units);
    }
    // A tour business that also rents something out needs a place for that.
    business.addService({...daily,name:'Jet ski',active:false});
    expect(await stepOf('locations')).toMatchObject({state:'todo',detail:expect.stringMatching(/pick up and return/)});
  });
  it('wants one crew for all services, because two that do not share one can be booked for the same time',async()=>{
    const units=async()=>(await talk.use('get_setup_checklist')).steps[2],[a,b]=[business.addService({name:'Standard clean'}),business.addService({name:'Deep clean',active:false})];
    expect(await units()).toMatchObject({state:'done',detail:expect.stringMatching(/^Not needed for one service\./)});
    const [standard,deep]=business.state.inventory.services as [InventoryService,InventoryService];
    deep.active=true;
    expect(await units()).toMatchObject({state:'todo',detail:'"Standard clean" and "Deep clean" use no crew yet, so the same hour can be sold twice.',services:[{id:a},{id:b}]});
    // A crew that only one of them uses is not enough.
    standard.resourceId=business.addUnit({name:'Crew 1'});
    expect(await units()).toMatchObject({state:'attention',detail:'"Deep clean" uses no crew yet, so the same hour can be sold twice.',services:[{id:b}]});
    deep.resourceId=standard.resourceId;
    expect(await units()).toEqual({label:'Crews',state:'done',detail:'In use: "Crew 1".'});
  });
  it('notices units that cannot be used',async()=>{
    start('VEHICLE_RENTAL');
    const place=business.addLocation();
    offer();
    const [car]=business.state.inventory.resources;
    car!.maintenance=true;
    expect(await stepOf('units')).toEqual({state:'attention',detail:'"Kia Picanto" is switched off or in maintenance. "Small car" has no unit that can be booked right now.'});
    business.addUnit({name:'Hyundai i10',kind:'vehicle',vehicle:{...car!.vehicle!,plate:'A-2'}});
    expect((await stepOf('units')).detail).toBe('"Hyundai i10" needs a location before customers can rent it. "Small car" has no unit that can be booked right now.');
    car!.maintenance=false;
    business.state.inventory.resources[1]!.locationId=place;
    expect(await stepOf('units')).toEqual({state:'attention',detail:'No service uses "Hyundai i10", so nobody can book it.'});
    business.state.inventory.resources.pop();
    expect(await stepOf('units')).toEqual({state:'done',detail:'In use: "Kia Picanto".'});
  });
  it('does not count what is switched off or only an outline',async()=>{
    start('TOURS_EXPERIENCES');
    business.answers=OFFERS.TOURS_EXPERIENCES.answers;
    business.addService({name:'Day out',mode:'RESERVATION_GROUP',active:false,price:0,durationMinutes:0});
    expect((await stepOf('services')).detail).toBe('Add the first tour with its price.');
    business.addService({name:'Old tour',mode:'SCHEDULED_CAPACITY',active:false});
    expect(await stepOf('services')).toEqual({state:'todo',detail:'"Old tour" is switched off, so customers have nothing to choose.'});
    expect((await stepOf('booking_form')).detail).toBe('Comes after the first service.');
  });
  it('notices hours in which a service does not fit',async()=>{
    const id=business.addService({name:'Big move',durationMinutes:600});
    business.openWeekdays(id);
    expect(await stepOf('opening_hours')).toEqual({state:'attention',detail:'The opening hours leave no time in which "Big move" fits.'});
    business.state.calendar.schedules[0]!.windows=[];
    expect(await stepOf('opening_hours')).toEqual({state:'todo',detail:'Your opening hours are not set yet.'});
    business.state.calendar.schedules[0]!.special=[{date:'2026-12-31',startMinute:480,endMinute:1200}];
    expect(await stepOf('opening_hours')).toEqual({state:'done',detail:'Open on special dates only, with hours for "Big move".'});
    business.now='2027-01-02T14:00:00.000Z';
    expect((await stepOf('opening_hours')).state).toBe('todo');
  });
  it('notices a rental that nobody can ever bring back',async()=>{
    start('EQUIPMENT_RENTAL');
    const locationId=business.addLocation('Yard','1 Main Street','pickup'),id=business.addService({name:'Bike',mode:'DATE_RANGE_RESOURCE',durationMinutes:60,locationId,
      resourceId:business.addUnit({kind:'equipment',locationId}),rental:{periodMinutes:60,minPeriods:4,maxPeriods:8,depositAmount:0}});
    business.openWeekdays(id);
    expect((await stepOf('opening_hours')).state).toBe('done');
    business.state.calendar.schedules[0]!.windows=[1,2,3].map(weekday=>({weekday,startMinute:540,endMinute:720}));
    expect(await stepOf('opening_hours')).toEqual({state:'attention',detail:'The opening hours leave no time in which "Bike" fits.'});
  });
  it('tells a form that waits for its car from one that has to be published again',async()=>{
    await finished('VEHICLE_RENTAL');
    const repair=(maintenance:boolean)=>business.state.inventory.resources.forEach(unit=>{unit.maintenance=maintenance;});
    repair(true);
    expect((await stepOf('booking_form')).detail).toMatch(/^The published form of ".*" is offline as long as it has no unit that can be booked.*comes back by itself\.$/);
    repair(false);
    expect((await stepOf('booking_form')).state).toBe('done');
  });
  it('notices that nobody is told where the shop is',async()=>{
    start('AUTO_DETAILING');
    const shop=business.addLocation('Garage Lane shop','12 Garage Lane','shop'),wash=(name:string,serviceMode:'Shop'|'Mobile')=>business.addService({name,mode:'CONFIGURABLE_PACKAGE',
      detailing:{serviceMode,serviceArea:serviceMode==='Shop'?'':'Miami',mobileSurcharge:0,vehicles:[{id:'car',label:'Car',multiplierBp:10000}]}}),id=wash('Express wash','Shop');
    expect(await stepOf('locations')).toEqual({state:'attention',detail:'"Express wash" has no location, so customers do not see where to come.'});
    serviceIn(business.state.inventory,id).locationId=shop;
    wash('Home wash','Mobile');
    expect(await stepOf('locations')).toEqual({state:'done',detail:'In use: "Garage Lane shop".'});
    business.addService({name:'Polish',resourceId:business.addUnit({name:'Bay 1',kind:'bay',locationId:shop})});
    expect((await stepOf('locations')).detail).toMatch(/^"Polish" has no location/);
  });
  it('notices a shop or departure point that nothing uses, because then no customer sees it',async()=>{
    for(const [type,place,add] of [['AUTO_DETAILING','shop',()=>business.addService({name:'Express wash'})],['TOURS_EXPERIENCES','departure',()=>offer()]] as const){
      start(type);
      const id=add(),{name}=serviceIn(business.state.inventory,id);
      business.addLocation('Office','2 Main Street','office');
      expect((await stepOf('locations')).state,type).toBe('done');
      const locationId=business.addLocation('Garage Lane','12 Garage Lane',place);
      expect((await talk.use('get_setup_checklist')).steps[1]).toEqual({label:'Locations',state:'attention',detail:'"'+name+'" has no location, so customers do not see where to come.',services:[{id,name}]});
      serviceIn(business.state.inventory,id).locationId=locationId;
      expect((await stepOf('locations')).state,type).toBe('done');
    }
    // Cleaners come to the customer, whatever they call their own address.
    start('HOUSEKEEPING');
    business.addService();
    business.addLocation('Our place','1 Main Street','shop');
    expect((await stepOf('locations')).state).toBe('done');
  });
  it('names a car that no service uses',async()=>{
    await finished('VEHICLE_RENTAL');
    expect((await stepOf('units')).state).toBe('done');
    business.state.inventory.resources.push({...business.state.inventory.resources[0]!,id:business.id(),name:'Old van',categoryId:null});
    expect(await stepOf('units')).toEqual({state:'attention',detail:'No service uses "Old van", so nobody can book it.'});
  });
  it('notices when a form or the website is no longer up to date',async()=>{
    const id=await finished('HOUSEKEEPING'),service=serviceIn(business.state.inventory,id);
    expect(await stepOf('website')).toEqual({state:'done',detail:'The booking form of "Standard clean" loads on https://sunny.example.'});
    service.price=15000;
    expect(await stepOf('booking_form')).toEqual({state:'attention',detail:'The published form of "Standard clean" does not match the price, hours or name any more, so it is offline. Publish it again.'});
    expect(await stepOf('website')).toEqual({state:'attention',detail:'Your website shows no form for "Standard clean" until its form is online again.'});
    // Published again, but the website still has the code of the earlier version.
    await publish(id);
    expect((await stepOf('booking_form')).state).toBe('done');
    expect(await stepOf('website')).toEqual({state:'attention',detail:'Your website still has the older version of "Standard clean", so it does not load there. Connect it again and replace the code.'});
    await talk.use('do',{steps:[{kind:'website.install',command:{serviceId:id}}]});
    await talk.approveAll();
    expect(await stepOf('website')).toEqual({state:'todo',detail:expect.stringMatching(/has not loaded on https:\/\/sunny\.example yet\. Copy its code in the Portal.*Booking Journey/)});
    // The earlier version has loaded there, so support has enabled the address.
    expect((await stepOf('website')).detail).not.toMatch(/support/);
    load(id);
    expect((await stepOf('website')).state).toBe('done');
    // Another address stops the form on both.
    await talk.use('do',{steps:[{kind:'website.profile',command:{serviceId:id,patch:{origin:'https://www.sunny.example'}}}]});
    await talk.approveAll();
    expect((await stepOf('website')).state).toBe('attention');
    const {draft}=await business.port().journey!.read(id);
    await talk.use('do',{steps:[{kind:'journey.save',command:{serviceId:id,document:{...draft!,steps:draft!.steps.map(step=>step.kind==='name'?{...step,label:'Your name'}:step)}}}]});
    await talk.approveAll();
    expect(await stepOf('booking_form')).toEqual({state:'attention',detail:'The form of "Standard clean" has changes that customers do not see, because they are not published yet.'});
  });
  it('says that support has to enable an address, until a form has loaded there or the server knows better',async()=>{
    const id=await finished('HOUSEKEEPING');
    business.state.sites[id]!.site!.loaded=null;
    for(const [enabled,said] of [[null,/ Send them exactly this address\. Whether they have enabled it cannot be seen here\.$/],[[],/support has to enable https:\/\/sunny\.example.* exactly this address\.$/],[[SITE],/^(?!.*support)/]] as const){
      business.enabledOrigins=enabled&&[...enabled];
      expect((await stepOf('website')).detail).toMatch(said);
    }
  });
  it('tells whether confirmations really go out',async()=>{
    await confirmations('email','sms');
    expect(await stepOf('messages')).toEqual({state:'done',detail:'Confirmations go out automatically by email and text. Emails and texts are connected.'});
    business.connections={sms:'not_connected'};
    expect(await stepOf('messages')).toEqual({state:'attention',detail:'Confirmations are set to go out by email and text. Emails are connected, texts are not.'});
    await confirmations('email');
    expect((await stepOf('messages')).state).toBe('done');
    business.connections={email:'simulated',sms:'not_connected'};
    expect((await stepOf('messages')).detail).toMatch(/only a test connection, so nothing really leaves/);
    await confirmations();
    expect(await stepOf('messages')).toMatchObject({state:'todo',detail:expect.stringMatching(/no automatic confirmation yet/)});
    business.connections={};business.connection='not_connected';
    expect(await stepOf('messages')).toEqual({state:'unavailable',detail:'Emails and texts cannot be sent yet, because the sending service is not connected.'});
    // Only a booking on the website gets one, so a business that can never have any gets none.
    start('EVENT_RENTAL');
    const why='Nobody gets a confirmation for now, because they only go out for bookings on your website';
    expect(await stepOf('messages')).toEqual({state:'unavailable',detail:why+', so this can wait. Emails and texts are connected.'});
    await confirmations('email');
    expect(await stepOf('messages')).toEqual({state:'unavailable',detail:why+'. Emails and texts are connected.'});
  });
  it('says that the form and the website can wait where nobody can ever book on one, but not that something stopped working',async()=>{
    const wait={state:'unavailable',detail:'Nobody can book on your website for now, so this can wait.'},both=async()=>[await stepOf('booking_form'),await stepOf('website')];
    for(const [type,answers] of [['EQUIPMENT_RENTAL',{}],['VEHICLE_RENTAL',{}],['TOURS_EXPERIENCES',{paymentPolicy:'Deposit'}]] as [BusinessType,Record<string,string>][]){
      start(type);
      business.answers=answers;
      expect(await both(),type).toEqual([wait,wait]);
      if(type.endsWith('RENTAL'))business.addLocation();
      business.openWeekdays(offer());
      expect(await both(),type).toEqual([wait,wait]);
    }
    const id=await finished('EVENT_RENTAL');
    serviceIn(business.state.inventory,id).price=9900;
    expect((await both()).map(({state})=>state)).toEqual(['attention','attention']);
    business.openWeekdays(id,business.addService({name:'Chairs',...daily,locationId:business.state.settings.locations[0]!.id,resourceId:business.state.inventory.resources[0]!.id}));
    expect((await stepOf('booking_form')).detail).toMatch(/^The published form of "Party tent" .* Publish it again\. Nobody can book on your website for now, so this can wait\.$/);
  });

  it('says so when a part of the product is not switched on, and never fails because of it',async()=>{
    await finished('HOUSEKEEPING');
    for(const [missing,states] of [
      [['settings'],'uddddddtu'],[['calendar'],'dddduddtu'],[['calendar','inventory'],'dduuuuutu'],[['journey'],'ddddduutu'],[['website'],'ddddddutu'],[['snapshot'],'ddddduutu'],
      [['notifications'],'ddddddduu'],[['messages'],'ddddddduu'],[['operations'],'dddddddtu'],
      [['settings','calendar','inventory','snapshot','journey','website','notifications','messages','operations'],'uuuuuuuuu'],
    ] as [(keyof ReadPort)[],string][]){
      const port=business.port() as Partial<ReadPort>;
      missing.forEach(part=>delete port[part]);
      expect((await check(port as ReadPort)).map(step=>AssistantSetupStep.parse(step).state[0]).join(''),missing.join()).toBe(states);
    }
  });
  it('waits for the kind of business in an account that has none yet',async()=>{
    business.state.settings.businessType=null;
    const port=business.port();
    port.calendar!.read=async()=>{throw Object.assign(new Error('NOT_AVAILABLE'),{code:'NOT_AVAILABLE'});};
    const steps=await check(port);
    expect(steps.map(step=>step.state)).toEqual(Array(9).fill('todo'));
    expect([steps[0]!.detail,steps[3]!.detail]).toEqual(['Choose the kind of business first.','Comes after the kind of business is chosen.']);
  });
  it('reads every part once, never opens a website, and opens a published form only the first time',async()=>{
    await finished('VEHICLE_RENTAL');
    const look=async()=>{
      const reads:string[]=[],port=business.port() as unknown as Record<string,{read?:(...input:unknown[])=>Promise<unknown>}>;
      for(const [part,api] of Object.entries(port)){const {read}=api;if(read)api.read=(...input)=>{reads.push(part);return read(...input);};}
      await check(port as unknown as ReadPort);
      return reads;
    };
    // Only the form itself says whether it takes bookings at all, and once it is published it never changes.
    expect(await look()).toEqual(['settings','calendar','snapshot','notifications','journey']);
    expect(await look()).toEqual(['settings','calendar','snapshot','notifications']);
  });
  it('gives the assistant the services a step is about, and what waits for approval',async()=>{
    start('HOUSEKEEPING');
    const [a,b]=[business.addService({name:'Standard clean'}),business.addService({name:'Deep clean',price:0})];
    business.openWeekdays(a);
    await talk.use('propose_business_details',{name:'Sunny'});
    const seen=await talk.use('get_setup_checklist'),step=(name:string)=>seen.steps.find((item:{label:string})=>item.label===name);
    expect(step('Opening hours')).toEqual({label:'Opening hours',state:'todo',detail:'"Deep clean" has no opening hours yet.',services:[{id:b,name:'Deep clean'}]});
    expect(step('Booking form').services).toEqual([{id:a,name:'Standard clean'},{id:b,name:'Deep clean'}]);
    expect(step('Taking bookings').services).toEqual([{id:b,name:'Deep clean'}]);
    expect(seen.waitingForApproval).toEqual([{number:1,title:'Change the business details: name'}]);
    for(let n=0;n<40;n++)business.addService({name:'Service '+n});
    const many=await talk.use('get_setup_checklist');
    expect(many.steps[4]).toMatchObject({moreServices:16});
    expect(many.steps[4].services).toHaveLength(25);
    expect(JSON.stringify(many).length).toBeLessThan(20000);
  });
});

describe('can customers book now?',()=>{
  const PREVIEW='Booking Lumin only shows a preview of the form today, without real bookings or payments.';
  it('no, because publishing is only a preview, even when everything is finished',async()=>{
    await finished('HOUSEKEEPING');
    expect(await stepOf('taking_bookings')).toEqual({state:'unavailable',detail:'Not yet. Your side is ready, but '+PREVIEW});
    // As soon as the product can do more, this fails and the sentence has to change.
    expect(JourneyContract.shape.runtimeScope.value).toBe('preview_only');
  });
  it('names what is unfinished first',async()=>{
    expect(await stepOf('taking_bookings')).toEqual({state:'todo',detail:'Not yet. Finish these steps first: Services and prices, Opening hours, Booking form and Website. Even then, '+PREVIEW});
    const id=offer();
    business.openWeekdays(id);
    await publish(id);
    expect(await bookable()).toBe('Not yet. Finish this step first: Website. Even then, '+PREVIEW);
    // A second service without hours and a form stops nobody from booking the first one.
    business.addService({name:'Deep clean'});
    expect(await bookable()).toBe('Not yet. Finish this step first: Website. Even then, '+PREVIEW);
    // Neither does a shop without an address.
    await finished('AUTO_DETAILING');
    expect([(await stepOf('locations')).state,await bookable()]).toEqual(['todo','Not yet. Your side is ready, but '+PREVIEW]);
  });
  it('not while the only unit is in maintenance or the hours are too short',async()=>{
    await finished('VEHICLE_RENTAL');
    business.state.inventory.resources[0]!.maintenance=true;
    expect(await bookable()).toMatch(/^Not yet\. Finish these steps first: Vehicles, Booking form and Website\./);
    start('HOUSEKEEPING');
    business.openWeekdays(business.addService({name:'Big move',durationMinutes:600}));
    expect(await bookable()).toMatch(/^Not yet\. Finish these steps first: Opening hours, Booking form and Website\./);
  });
  it('never for equipment and event rental, and that is said from the first day',async()=>{
    for(const [type,words] of [['EQUIPMENT_RENTAL','equipment rental'],['EVENT_RENTAL','event rental']] as const){
      start(type);
      const answer={state:'unavailable',detail:'No. Booking Lumin has no website bookings for '+words+' yet. '+WAY_OUT};
      expect(await stepOf('taking_bookings')).toEqual(answer);
      await finished(type);
      expect(await stepOf('taking_bookings')).toEqual(answer);
    }
  });
  it('never for tours that did not choose full payment at sign-up',async()=>{
    for(const [paymentPolicy,chosen] of [['Deposit','"Deposit"'],['Pay on arrival','"Pay on arrival"'],['','no payment policy']] as const){
      await finished('TOURS_EXPERIENCES',{},{...OFFERS.TOURS_EXPERIENCES.answers,paymentPolicy});
      expect(await stepOf('taking_bookings')).toEqual({state:'unavailable',
        detail:'No. Tours can only be booked on a website with full payment, but '+chosen+' was chosen at sign-up. '+WAY_OUT});
    }
  });
  it('never for rentals without an answer about the driver age, but the tours of the same business can go on',async()=>{
    for(const answers of [{},{ageRule:'Yes'},{ageRule:'Yes',minimumAge:'0'}] as Record<string,string>[]){
      await finished('VEHICLE_RENTAL',{},answers);
      expect(await bookable(),JSON.stringify(answers)).toBe('No. Rentals can only be booked on a website with an answer about the minimum driver age, and none was given at sign-up. '+WAY_OUT);
    }
    await finished('VEHICLE_RENTAL',{},{ageRule:'No'});
    expect(await bookable()).toMatch(/^Not yet\. Your side is ready/);

    const tour=await finished('TOURS_EXPERIENCES'),place=business.addLocation(),ski=business.addService({...daily,name:'Jet ski',locationId:place,resourceId:business.addUnit({name:'Ski 1',kind:'other',locationId:place})});
    business.openWeekdays(tour,ski);
    expect(await stepOf('taking_bookings')).toEqual({state:'unavailable',detail:expect.stringMatching(/^Not yet\. "Jet ski" cannot be booked on the website\. .*driver age.*Only Booking Lumin support/)});
    expect(await bookable()).toContain('Even then, '+PREVIEW);
    // Some tours businesses did answer it.
    business.answers={...OFFERS.TOURS_EXPERIENCES.answers,ageRule:'Yes',minimumAge:'18'};
    expect(await bookable()).not.toMatch(/Jet ski/);
  });
  it('and the cards of the other skills give the same reason for the same services',async()=>{
    for(const [type,answers,modes] of [
      ['HOUSEKEEPING',{},[]],['JUNK_REMOVAL',{},[]],['AUTO_DETAILING',{},[]],['VEHICLE_RENTAL',{ageRule:'No'},[]],['VEHICLE_RENTAL',{},['DATE_RANGE_RESOURCE']],
      ['EQUIPMENT_RENTAL',{},['DATE_RANGE_RESOURCE']],['EVENT_RENTAL',{},['DATE_RANGE_RESOURCE']],['TOURS_EXPERIENCES',{paymentPolicy:'Full payment'},['DATE_RANGE_RESOURCE']],
      ['TOURS_EXPERIENCES',{paymentPolicy:'Full payment',ageRule:'No'},[]],['TOURS_EXPERIENCES',{ageRule:'No'},['SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT','DATE_RANGE_RESOURCE']],
    ] as [BusinessType,Record<string,string>,InventoryServiceMode[]][]){
      start(type);
      business.answers=answers;
      const never=await neverOnWebsite(realView(business.port())),all=inventoryModes(type).filter(mode=>mode!=='RESERVATION_GROUP').map(mode=>({mode})),refused=all.filter(never);
      expect(refused.map(({mode})=>mode).sort(),type).toEqual([...modes].sort());
      if(refused.length===all.length)expect('No. '+never(all[0]!)).toBe((await bookable()).slice(0,never(all[0]!)!.length+4));
    }
    // Without the answers of the sign-up nobody can say so.
    const {snapshot:_snapshot,...port}=business.port();
    expect((await neverOnWebsite(realView(port)))({mode:'SCHEDULED_CAPACITY'})).toBeNull();
  });
  it('not for a service that costs nothing, but a deposit or a priced question is enough',async()=>{
    const question=(over:object)=>({id:'size',prompt:'How much?',kind:'single_choice' as const,required:true,choices:[{id:'a',label:'A',priceDelta:9900},{id:'b',label:'B',priceDelta:19900}],unitPrice:0,minQty:0,maxQty:1,...over});
    const rooms={kind:'quantity' as const,choices:[],unitPrice:1500,minQty:1,maxQty:9};
    for(const [type,over,free] of [
      ['HOUSEKEEPING',{price:0},true],['HOUSEKEEPING',{price:0,questions:[question({})]},false],['HOUSEKEEPING',{price:0,questions:[question({required:false})]},true],
      ['HOUSEKEEPING',{price:0,questions:[question({choices:[{id:'a',label:'A',priceDelta:0},{id:'b',label:'B',priceDelta:9900}]})]},true],
      ['HOUSEKEEPING',{price:0,questions:[question(rooms)]},false],['HOUSEKEEPING',{price:0,questions:[question({...rooms,minQty:0})]},true],['HOUSEKEEPING',{price:0,addons:[{id:'oven',name:'Oven',price:2500}]},true],
      ['VEHICLE_RENTAL',{price:0},true],['VEHICLE_RENTAL',{price:0,rental:{...daily.rental,depositAmount:20000}},false],
      ['AUTO_DETAILING',{price:0,detailing:{...OFFERS.AUTO_DETAILING.service.detailing!,serviceMode:'Mobile',serviceArea:'Miami',mobileSurcharge:1500}},false],
      ['AUTO_DETAILING',{price:0,detailing:{...OFFERS.AUTO_DETAILING.service.detailing!,serviceMode:'Both',serviceArea:'Miami',mobileSurcharge:1500}},true],
    ] as [BusinessType,Partial<InventoryService>,boolean][]){
      const id=await finished(type,over),{name}=serviceIn(business.state.inventory,id);
      expect(await bookable(),JSON.stringify(over)).toBe(free?'Not yet. "'+name+'" has a price of zero, and a booking without anything to pay is refused. Even then, '+PREVIEW:'Not yet. Your side is ready, but '+PREVIEW);
    }
  });
  it('not on an address or for a form that support has not enabled, and nothing is said when nobody knows',async()=>{
    const id=await finished('HOUSEKEEPING'),site=business.state.sites[id]!.site!.id;
    business.enabledOrigins=[];
    expect(await stepOf('taking_bookings')).toEqual({state:'todo',detail:'Not yet. Booking Lumin support has to enable https://sunny.example before a form can load there. '+
      'Send them exactly this address. Even then, '+PREVIEW});
    business.enabledOrigins=[SITE];
    business.enabledSites=['another'];
    expect(await bookable()).toBe('Not yet. Booking Lumin support has to enable the form of "Standard clean" for bookings. Even then, '+PREVIEW);
    business.enabledSites=[site];
    expect(await stepOf('taking_bookings')).toEqual({state:'unavailable',detail:'Only test bookings with simulated payments work today, on https://sunny.example. Real bookings and payments are not possible yet.'});
    // Everything works, but this form asks for no booking.
    const again=async(over:object)=>{await publish(id,undefined,over);business.state.sites[id]!.site!.versionId=business.state.forms[id]!.active!;};
    await again({inquiryOnly:true});
    expect(await stepOf('taking_bookings')).toEqual({state:'unavailable',
      detail:'Not yet. The form of "Standard clean" only takes quote requests, so nobody can book there. Real bookings and payments are not possible yet.'});
    const second=offer({name:'Deep clean'});
    business.openWeekdays(id,second);
    await publish(second,SITE);
    load(second);
    business.enabledSites!.push(business.state.sites[second]!.site!.id);
    expect(await bookable()).toBe('Only test bookings with simulated payments work today, on https://sunny.example. Real bookings and payments are not possible yet. '+
      'The form of "Standard clean" only takes quote requests, so nobody can book there.');
    await again({});
    expect(await bookable()).not.toContain('quote');
    business.enabledOrigins=business.enabledSites=null;
    expect(await bookable()).not.toMatch(/support/);
  });
  it('not with a form that only takes quote requests, whatever support has enabled and whatever the service costs',async()=>{
    const id=await finished('HOUSEKEEPING'),only='The form of "Standard clean" only takes quote requests, so nobody can book there. Real bookings and payments are not possible yet.';
    const again=async(service:string,over:object)=>{await publish(service,undefined,over);business.state.sites[service]!.site!.versionId=business.state.forms[service]!.active!;};
    await again(id,{inquiryOnly:true});
    // Nobody knows what is enabled, or the form is not. It would take no bookings either way.
    business.enabledOrigins=business.enabledSites=null;
    expect(await bookable()).toBe('Not yet. '+only);
    business.enabledOrigins=[SITE];
    business.enabledSites=['another'];
    expect(await bookable()).toBe('Not yet. '+only);
    business.enabledOrigins=[];
    expect(await bookable()).toBe('Not yet. Booking Lumin support has to enable https://sunny.example before a form can load there. Send them exactly this address. '+only);
    business.enabledOrigins=null;
    // A service that is only quoted costs nothing, and its form is published with that.
    business.state.inventory.services[0]!.price=0;
    await again(id,{inquiryOnly:true});
    expect(await bookable()).toBe('Not yet. '+only);
    // Another form that waits for the day on which real bookings are possible.
    const second=offer({name:'Deep clean'});
    business.openWeekdays(second);
    await publish(second,SITE);
    load(second);
    business.enabledSites=null;
    // The first one is offline by now, which does not make it one for bookings.
    expect((await stepOf('booking_form')).state).toBe('attention');
    expect(await bookable()).toBe('Not yet. Your side is ready, but '+PREVIEW+' The form of "Standard clean" only takes quote requests, so nobody can book there.');
  });
  it('reads a published form only once, because it never changes',async()=>{
    const first=await finished('HOUSEKEEPING'),read:string[]=[];
    const look=async()=>{
      const port=business.port(),journey=port.journey!;
      read.length=0;
      return (await setupSteps(realView({...port,journey:{...journey,read:(service:string)=>{read.push(service);return journey.read(service);}}}),port.website!)).at(-1)!.detail;
    };
    expect(await look()).not.toContain('quote requests');
    expect(read).toEqual([first]);
    await look();
    expect(read).toEqual([]);
    // Another version is another form.
    await publish(first,undefined,{inquiryOnly:true});
    expect(await look()).toContain('only takes quote requests');
    expect(read).toEqual([first]);
    await look();
    expect(read).toEqual([]);
  });
  it('counts one finished service as enough, and the others stay in their own steps',async()=>{
    await finished('HOUSEKEEPING');
    business.addService({name:'Deep clean'});
    expect((await stepOf('booking_form')).detail).toBe('"Deep clean" has no published booking form yet.');
    expect(await bookable()).toMatch(/^Not yet\. Your side is ready/);
  });
  it('gives the ids of the services concerned to the assistant only',async()=>{
    await finished('EQUIPMENT_RENTAL');
    const [service]=business.state.inventory.services,{steps}=await talk.use('get_setup_checklist');
    expect(steps.at(-1).services).toEqual([{id:service!.id,name:'Mini excavator'}]);
    expect(Object.keys((await check())[8]!)).toEqual(['key','label','state','detail']);
  });
});

it('describes every sample business in whole sentences',async()=>{
  for(const type of BUSINESS_TYPES){
    const sample=await sampleBusiness(type);
    for(const step of await setupSteps(realView(sample.port()),sample.port().website!))expect(step.detail,type+' '+step.key).toMatch(/^(?!.*(undefined|null|NaN|\[object| {2}))[A-Z"].*\.$/);
  }
});
it('offers its tools only where business settings are switched on',()=>{
  const {settings:_settings,...port}=business.port();
  expect(area.tools.map(tool=>[tool.name,tool.available(business.port()),tool.available(port)])).toEqual([
    ['get_business',true,false],['get_setup_checklist',true,false],['propose_business_details',true,false],['propose_location',true,false]]);
  // Everything the owner function takes for the details is on the card, so a new field cannot be forgotten.
  expect(Object.keys(SaveOperatingSettings.options[0].shape).sort()).toEqual(['acknowledgeTimezone','action','email','idempotencyKey','locale','name','phone','revision','timezone','websiteUrl']);
});
