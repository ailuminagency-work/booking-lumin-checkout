import {beforeEach,describe,expect,it} from 'vitest';
import {z} from 'zod';
import {InventoryService} from '@lumin/contracts';
import {defaultJourney,inspectJourneyStructure} from '@lumin/workflow';
import {describeChanges,touched} from '../changes';
import {defineKind,type AreaModule} from '../kinds';
import {plannedView,realView} from '../state';
import {hiddenValues} from '../testing/cards';
import {PracticeBusiness} from '../testing/business';
import {PracticeConversation} from '../testing/conversation';
import {defineTool,type StepDraft} from '../types';
import {backOnline,connectWebsite,firstForm,FIRST_PROFILE,fittedForm,pickupOf,profileProblem,publishForm,restoreForm,saveForm,serviceIn,styleWebsite,withExtras} from './forms-core';

// A stand-in for the services skill: just enough to change an offering.
const Patch=z.strictObject({id:z.guid(),patch:z.custom<Partial<InventoryService>>()});
const service=defineKind<z.output<typeof Patch>,any>({
  kind:'inventory.service',area:'catalog',object:'service',command:Patch,writes:command=>['service:'+command.id],touches:()=>['catalog'],
  facts:async(view,command)=>touched(serviceIn(await view.inventory(),command.id),command.patch),
  show:command=>({target:{id:command.id,name:'x'},changes:describeChanges(null,[['Patch',JSON.stringify(command.patch)]])}),
  refusal:async(view,command)=>InventoryService.safeParse({...serviceIn(await view.inventory(),command.id),...command.patch}).success?null:'No service can be like this.',
  project:{inventory:(value,command)=>({...value,services:value.services.map(item=>item.id===command.id?{...item,...command.patch}:item)})},
  async apply({port,view,command,key}){
    const inventory=await view.inventory();
    await port.inventory!.write({action:'service',revision:inventory.revision,idempotencyKey:key,service:{...serviceIn(inventory,command.id),...command.patch}});
    return {object:null,lines:['Changed.']};
  },
});
const area:AreaModule={kinds:[service,saveForm,publishForm,restoreForm,styleWebsite,connectWebsite],tools:[
  defineTool({name:'do',description:'',input:z.strictObject({steps:z.array(z.any()),back:z.boolean().optional()}),access:'propose',area:'catalog',available:()=>true,label:()=>'Drafting',
    async run(input,context){
      const steps=input.steps as StepDraft[],back=input.back?await backOnline(context,steps):{steps:[],consequences:[],warnings:[]};
      return {kind:'proposal',draft:{area:'catalog',title:'Do',steps:[...steps,...back.steps],consequences:['Done.',...back.consequences],warnings:back.warnings,risk:'medium'}};
    }}),
]};
let business:PracticeBusiness,talk:PracticeConversation;
beforeEach(()=>{business=new PracticeBusiness('HOUSEKEEPING');talk=new PracticeConversation(business,[area]);});
const propose=(steps:StepDraft[],back=false)=>talk.use('do',{steps,back});
const profile={...FIRST_PROFILE,origin:'https://sunny.example'};
/** A cleaning service whose form is published and connected to a website. */
async function live(over:Partial<InventoryService>={}){
  const id=business.addService(over);
  business.openWeekdays(id);
  const steps:any[]=[{kind:'journey.save',command:{serviceId:id,document:firstForm(serviceIn(business.state.inventory,id),'HOUSEKEEPING')}},
    {kind:'journey.publish',command:{serviceId:id,pickup:null}},{kind:'website.profile',command:{serviceId:id,value:profile}},{kind:'website.install',command:{serviceId:id}}];
  const drafted=await propose(steps);
  expect(drafted.failed).toBe(false);
  await talk.approveAll();
  return id;
}
const form=async(id:string)=>(await business.port().snapshot!.read()).forms.find(item=>item.serviceId===id)!;

describe('a booking form',()=>{
  it('goes from nothing to connected in one proposal, and tells the owner what only they can do',async()=>{
    const id=await live();
    expect(await form(id)).toMatchObject({draftIsLive:true,current:true,site:{origin:'https://sunny.example',current:true}});
    const {receipt,card}=talk.proposal(1);
    expect(receipt).toMatchObject({nextSteps:[{open:'website',id}],lines:expect.arrayContaining(['Connected "Standard clean" to https://sunny.example.'])});
    expect(receipt!.objects.map(object=>object.type)).toEqual(['booking_form','website']);
    expect(card.steps[0]!.changes).toContainEqual({field:'Question 1',before:null,after:'What is the service address? (required)'});
    expect(card.steps[1]!.changes[0]).toEqual({field:'Status',before:'Not published',after:'Published'});
  });
  it('asks a cleaning customer where to go and how to reach them, and nobody else',()=>{
    const s=InventoryService.parse({...serviceIn(business.state.inventory,business.addService())});
    const cleaning=firstForm(s,'HOUSEKEEPING'),tour=firstForm(s,'AUTO_DETAILING');
    expect(cleaning.steps.find(step=>step.kind==='phone')!.required).toBe(true);
    expect(cleaning.steps.filter(step=>step.kind==='question')).toHaveLength(1);
    expect(tour).toEqual(defaultJourney(s));
  });
  it('is not published while hours are missing, and says why',async()=>{
    const id=business.addService();
    const result=await propose([{kind:'journey.save',command:{serviceId:id,document:firstForm(serviceIn(business.state.inventory,id),'HOUSEKEEPING')} as any},
      {kind:'journey.publish',command:{serviceId:id,pickup:null}}]);
    expect(result).toMatchObject({failed:true,error:expect.stringMatching(/cannot be published yet.*hours/)});
  });
  it('is outdated when somebody edited it after the owner saw the proposal',async()=>{
    const id=await live(),current=await business.port().journey!.read(id),edited={...current.draft!,steps:current.draft!.steps.map(step=>step.kind==='question'?{...step,label:'Where?'}:step)};
    await propose([{kind:'journey.save',command:{serviceId:id,document:edited} as any}]);
    await talk.approveAll();
    await propose([{kind:'journey.publish',command:{serviceId:id,pickup:null}}]);
    const again=await business.port().journey!.read(id);
    await business.port().journey!.write({action:'save',serviceId:id,revision:again.revision,inventoryRevision:again.inventoryRevision,calendarRevision:again.calendarRevision,
      idempotencyKey:'somebody-else-1234',document:{...edited,steps:edited.steps.map(step=>step.kind==='question'?{...step,label:'Door code?'}:step)}});
    expect(await talk.approve(3)).toMatchObject({outcome:'stale',message:expect.stringMatching(/edited after/)});
  });
  it('is outdated when its service keeps the old name after all, because customers read the name on it',async()=>{
    const id=business.addService({name:'Deep clean'}),renamed={...serviceIn(business.state.inventory,id),name:'Spring clean'};
    business.openWeekdays(id);
    await propose([{kind:'inventory.service',command:{id,patch:{name:'Spring clean'}}}]);
    await propose([{kind:'journey.save',command:{serviceId:id,document:firstForm(renamed,'HOUSEKEEPING')} as any},{kind:'journey.publish',command:{serviceId:id,pickup:null}}]);
    talk.reject(1);
    expect(await talk.approve(2)).toMatchObject({outcome:'stale'});
    expect(business.state.forms).toEqual({});
  });
  it('can go back to an earlier version, but only to one that exists',async()=>{
    const id=await live(),first=(await business.port().journey!.read(id)).activeVersionId!;
    const draft=(await business.port().journey!.read(id)).draft!;
    await propose([{kind:'journey.save',command:{serviceId:id,document:{...draft,steps:draft.steps.filter(step=>step.kind!=='question')}} as any},{kind:'journey.publish',command:{serviceId:id,pickup:null}}]);
    await talk.approveAll();
    expect(await propose([{kind:'journey.rollback',command:{serviceId:id,versionId:'d0000000-0000-4000-8000-000000000009'}}])).toMatchObject({failed:true});
    await propose([{kind:'journey.rollback',command:{serviceId:id,versionId:first}}]);
    expect(talk.proposal(3).card.steps[0]!.changes).toContainEqual({field:'Question 1',before:null,after:'What is the service address? (required)'});
    await talk.approveAll();
    expect((await business.port().journey!.read(id)).activeVersionId).toBe(first);
  });
});

describe('a change to a published offering',()=>{
  it('puts the form and the website back online in the same approval',async()=>{
    const id=await live(),before=await form(id);
    const drafted=await propose([{kind:'inventory.service',command:{id,patch:{price:18000}}}],true);
    expect(drafted.consequences).toEqual(['Done.',expect.stringMatching(/"Standard clean" is published again/)]);
    // The form is gone from the website until the owner acts, so this is no remark among others.
    expect(drafted.warnings).toEqual([expect.stringMatching(/new code for "Standard clean".*does not load there.*Booking Journey.*Website & installation/)]);
    expect(talk.proposal(2).steps.map(step=>step.kind)).toEqual(['inventory.service','journey.publish','website.install']);
    await talk.approveAll();
    const after=await form(id);
    expect(after).toMatchObject({current:true,draftIsLive:true,site:{current:true}});
    expect(after.versionId).not.toBe(before.versionId);
  });
  it('rebuilds the form when the questions of the offering change, and keeps what the owner added',async()=>{
    const id=await live();
    await propose([{kind:'inventory.service',command:{id,patch:{questions:[{id:'pets',prompt:'Pets?',kind:'single_choice',required:true,unitPrice:0,minQty:0,maxQty:1,
      choices:[{id:'yes',label:'Yes',priceDelta:1000},{id:'no',label:'No',priceDelta:0}]}]}} as any}],true);
    expect(talk.proposal(2).steps.map(step=>step.kind)).toEqual(['inventory.service','journey.save','journey.publish','website.install']);
    await talk.approveAll();
    const {draft}=await business.port().journey!.read(id);
    expect(draft!.steps.map(step=>step.label)).toEqual(expect.arrayContaining(['Pets?','What is the service address?']));
  });
  it('leaves a form alone that has unpublished edits, and one that is not affected',async()=>{
    const id=await live(),other=await live({name:'Deep clean'});
    // Setting hours for the second service has replaced those of the first one.
    business.openWeekdays(id,other);
    const {draft}=await business.port().journey!.read(id);
    await propose([{kind:'journey.save',command:{serviceId:id,document:{...draft!,steps:draft!.steps.map(step=>step.kind==='question'?{...step,label:'Edited?'}:step)}} as any}]);
    await talk.approveAll();
    const drafted=await propose([{kind:'inventory.service',command:{id,patch:{price:1}}}],true);
    expect(drafted.warnings).toEqual([expect.stringMatching(/"Standard clean" goes offline.*never published/)]);
    expect(talk.proposals.at(-1)!.steps).toHaveLength(1);
    expect((await form(other)).current).toBe(true);
  });
  it('keeps the seasonal price of a tour and a form for requests, and says when the discount no longer fits the price',async()=>{
    business=new PracticeBusiness('TOURS_EXPERIENCES');business.answers={paymentPolicy:'Full payment',ageRule:'No'};talk=new PracticeConversation(business,[area]);
    const id=await live({name:'Sunset tour',mode:'SCHEDULED_CAPACITY',capacity:12,price:6500,resourceId:business.addUnit({name:'Boat',kind:'vessel',mode:'pooled',capacity:12})});
    const save=async(more:object)=>{
      const {promotion:_p,inquiryOnly:_i,...draft}=business.state.forms[id]!.draft!;
      expect(await propose([{kind:'journey.save',command:{serviceId:id,document:{...draft,...more}} as any},{kind:'journey.publish',command:{serviceId:id,pickup:null}},{kind:'website.install',command:{serviceId:id}}])).toMatchObject({failed:false});
      await talk.approveAll();
    };
    const online=async()=>{const {versions,activeVersionId}=await business.port().journey!.read(id);return versions.find(item=>item.versionId===activeVersionId)!.document;};
    const priced=(price:number)=>propose([{kind:'inventory.service',command:{id,patch:{price}} as any}],true),promotion={serviceId:id,currency:'USD',enabled:true,startsOn:'2027-06-01',endsOn:'2027-08-31',kind:'fixed',value:2000};
    await save({promotion});
    await priced(7000);await talk.approveAll();
    expect(await form(id)).toMatchObject({current:true,site:{current:true}});
    expect((await online()).promotion).toEqual(promotion);
    // Twenty off fifteen would leave nothing to pay.
    await priced(1500);
    expect(JSON.stringify(talk.proposals.at(-1)!.card)).toContain('Its seasonal price does not fit the price of the service any more: something has to be left to pay for one guest.');
    talk.reject(talk.proposals.length);
    await save({inquiryOnly:true});
    await priced(8000);await talk.approveAll();
    expect(await form(id)).toMatchObject({current:true,site:{current:true}});
    expect((await online()).inquiryOnly).toBe(true);
  });
  it('comes back as it was when the service is switched on again, and the card promises no more than that',async()=>{
    const id=await live(),before=await form(id),receipt=()=>talk.proposals.at(-1)!.receipt!;
    const turn=async(active:boolean)=>({drafted:await propose([{kind:'inventory.service',command:{id,patch:{active}}}],true),rows:talk.proposals.at(-1)!.card.steps[1]?.changes});
    await turn(false);
    await talk.approveAll();
    const {drafted,rows}=await turn(true);
    expect(drafted.warnings).toBeUndefined();
    expect(drafted.consequences).toEqual(['Done.','The booking form of "Standard clean" comes back online in the same step. '+
      'If nothing is different from when it was published, your website keeps its code. Otherwise it needs new code, and the receipt says so.']);
    expect(rows).toEqual([{field:'Status',before:'Has to be published again',after:'Published again'}]);
    await talk.approveAll();
    expect(await form(id)).toEqual(before);
    expect(receipt().nextSteps).toEqual([]);
    // Now something else does change while it is off.
    await turn(false);
    await talk.approveAll();
    serviceIn(business.state.inventory,id).price=1;
    await turn(true);
    await talk.approveAll();
    expect((await form(id)).versionId).not.toBe(before.versionId);
    expect(receipt().nextSteps).toEqual([{open:'website',id,text:expect.stringMatching(/new code for "Standard clean"/)}]);
    // A website that still has older code needs the new one in any case.
    await turn(false);
    await talk.approveAll();
    business.state.sites[id]!.site!.versionId=before.versionId!;
    expect((await turn(true)).drafted.warnings).toEqual([expect.stringMatching(/needs new code for "Standard clean"/)]);
  });
  it('leaves the word to the service when nobody could save it like this',async()=>{
    const id=await live();
    expect(await propose([{kind:'inventory.service',command:{id,patch:{durationMinutes:1560}}}],true)).toMatchObject({failed:true,error:'No service can be like this.'});
  });
  it('never says that a form goes offline that already is',async()=>{
    const id=await live(),change=async(price:number)=>propose([{kind:'inventory.service',command:{id,patch:{price}}}],true);
    const {draft}=await business.port().journey!.read(id),hours=business.state.calendar.schedules;
    // Without hours it cannot be published again either.
    business.state.calendar.schedules=[];
    expect(await form(id)).toMatchObject({current:false});
    expect((await change(1)).warnings).toBeUndefined();
    talk.reject(2);
    business.state.calendar.schedules=hours;
    expect(await form(id)).toMatchObject({current:true});
    // Edits that nobody has published yet stand in the way as well. The second price finds the form offline.
    await propose([{kind:'journey.save',command:{serviceId:id,document:{...draft!,steps:draft!.steps.map(step=>step.kind==='question'?{...step,label:'Edited?'}:step)}} as any}]);
    expect((await change(2)).warnings).toEqual([expect.stringMatching(/goes offline/)]);
    expect((await change(3)).warnings).toBeUndefined();
  });
  it('sees a form as offline once a waiting change breaks it, and as online once it is published again',async()=>{
    const id=await live(),kinds=talk.kinds,real=realView(business.port()),patch={id:'d0000000-0000-4000-8000-000000000001',kind:'inventory.service' as const,command:{id,patch:{price:1}}};
    const publish={id:'d0000000-0000-4000-8000-000000000002',kind:'journey.publish' as const,command:{serviceId:id,pickup:null}};
    expect((await plannedView(real,[patch],kinds).form(id))!.current).toBe(false);
    expect((await plannedView(real,[patch],kinds).journey(id)).publishedIssues).toHaveLength(1);
    expect(await plannedView(real,[patch,publish],kinds).form(id)).toMatchObject({current:true,versionId:publish.id,site:{current:false}});
    expect((await plannedView(real,[publish,patch],kinds).form(id))!.current).toBe(false);
  });
});

describe('cards',()=>{
  it('show every value of every command',async()=>{
    const id=await live(),view=realView(business.port()),{draft,versions}=await business.port().journey!.read(id),step=(kind:any,command:any)=>({id:'x',kind,command});
    // Ids of steps and their kind are fixed by the offering, and the server refuses a form in which they differ.
    const fixed=[/serviceId$/,/steps\.\d+\.(id|kind)$/];
    const questions=withExtras(draft!,[{id:'custom_00000000000a',kind:'question',label:'Pets?',required:false,condition:null},{id:'custom_00000000000b',kind:'note',label:'Bring keys',required:false,condition:null}]);
    const hidden=await hiddenValues(step('journey.save',{serviceId:id,document:questions}),view,talk.kinds,fixed);
    for(const path of hidden){
      // Whatever the card does not show has to be something the server would never accept.
      const [,,index,field]=path.split('.'),bad=structuredClone(questions) as any;
      bad.steps[Number(index)][field!]=field==='required'?!bad.steps[Number(index)].required:{field:'guests',op:'gt',value:1};
      expect(inspectJourneyStructure(await view.calendar(),bad),path).not.toEqual([]);
    }
    expect(await hiddenValues(step('journey.save',{serviceId:id,document:{...questions,inquiryOnly:true}}),view,talk.kinds,fixed)).toEqual(hidden);
    expect(await hiddenValues(step('journey.publish',{serviceId:id,pickup:{id:'d0000000-0000-4000-8000-000000000003',name:'Shop'}}),view,talk.kinds,[/serviceId$/,/pickup\.id$/])).toEqual([]);
    expect(await hiddenValues(step('website.profile',{serviceId:id,value:{...profile,platform:'framer',componentRefs:['A']}}),view,talk.kinds,[/serviceId$/])).toEqual([]);
    expect(await hiddenValues(step('website.profile',{serviceId:id,patch:{primary:'#111111',radius:3}}),view,talk.kinds,[/serviceId$/])).toEqual([]);
    expect(versions).toHaveLength(1);
  });
});

describe('helpers',()=>{
  it('fit a form to a changed offering without losing the owner\'s words',()=>{
    const id=business.addService({addons:[{id:'oven',name:'Oven',price:1000}]}),old=serviceIn(business.state.inventory,id);
    const mine=withExtras({...defaultJourney(old),steps:defaultJourney(old).steps.map(step=>step.kind==='addons'?{...step,label:'Anything extra?'}:step)},
      [{id:'custom_00000000000a',kind:'question',label:'Only in the shop?',required:false,condition:{field:'location',op:'eq',value:'shop'}}]);
    mine.arrangement={layout:'guided',hideAddons:true};
    const renamed=fittedForm({...old,name:'New name'},mine,old);
    expect(renamed.document.arrangement).toEqual(mine.arrangement);
    expect(renamed.document.steps.map(step=>step.label)).toEqual(expect.arrayContaining(['New name','Anything extra?','Only in the shop?']));
    expect(renamed.review).toEqual(['Only in the shop?']);
    // What the owner chose for the whole form stays as well.
    const promotion={serviceId:id,currency:'USD',enabled:true,startsOn:'2027-06-01',endsOn:'2027-08-31',kind:'percentage' as const,value:1500};
    expect(fittedForm({...old,price:9900},{...mine,promotion},old).document.promotion).toEqual(promotion);
    expect(fittedForm({...old,price:9900},{...mine,inquiryOnly:true},old).document.inquiryOnly).toBe(true);
    expect(fittedForm(old,defaultJourney(old),old)).toEqual({document:defaultJourney(old),review:[]});
    expect(pickupOf(business.state.inventory,old)).toBeNull();
  });
  it('explain a look nobody could read',()=>{
    expect(profileProblem({...profile,text:'#eeeeee'})).toMatch(/text colour is too close/);
    expect(profileProblem({...profile,primary:'#ffd400'})).toMatch(/main colour is too close/);
    expect(profileProblem({...profile,mobile:900} as any)).toMatch(/Check these values/);
    expect(profileProblem(profile)).toBeNull();
  });
});
