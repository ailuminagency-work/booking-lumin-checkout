import {describe,expect,it,vi} from 'vitest';
import type {InventoryService} from '@lumin/contracts';
import {defaultJourney,eligibleArrangements,journeyScreens,type ArrangementQuestion,type JourneyDocument} from '@lumin/workflow';
import {arrange,ARRANGE_LIMITS,ARRANGE_PROMPT,arrangeFacts,scriptedChoice} from './arrange';
import {text,type Block} from './history';
import {ModelProblem,type AssistantModel,type ModelListener,type ModelReply,type ModelRequest} from './model';
import {createSimulatedModel} from './simulated';
import {PracticeBusiness} from './testing/business';

const business=new PracticeBusiness('TOURS_EXPERIENCES');
const boat=business.addUnit({name:'Sea Breeze',kind:'vessel',mode:'pooled',capacity:12});
const serviceId=business.addService({name:'Family island trip',mode:'SCHEDULED_CAPACITY',resourceId:boat,capacity:12,price:8999,description:'Private notes about suppliers',
  addons:[{id:'snorkel',name:'Snorkeling',price:2500},{id:'lunch',name:'Lunch on board',price:1800}]});
const service=business.state.inventory.services.find(({id})=>id===serviceId)! as InventoryService;
const plain=defaultJourney(service),at=plain.steps.findIndex(step=>step.kind==='review');
const document:JourneyDocument={...plain,steps:[...plain.steps.slice(0,at),
  {id:'custom_0123456789ab',kind:'question',label:'What is your hotel room number?',required:false,condition:null},...plain.steps.slice(at)]};
const options=eligibleArrangements(document);
const numberOf=(want:object)=>options.findIndex(option=>JSON.stringify(option)===JSON.stringify(want))+1;
const question=(over:Partial<ArrangementQuestion>={}):ArrangementQuestion=>({requestId:'11111111-1111-4111-8111-111111111111',serviceId,revision:3,inventoryRevision:5,
  text:'I want customers to select travel dates, choose a family package, add attractions, enter their information and complete payment.',document,...over});

const usage={input:900,output:60,cacheRead:0,cacheWrite:0,units:1200};
const says=(value:unknown,over:Partial<ModelReply>={}):ModelReply=>({stop:'done',usage,contextTokens:960,content:[{type:'thinking',thinking:'',signature:'s'},text(typeof value==='string'?value:JSON.stringify(value))] as Block[],...over});
function setup(answer:(request:ModelRequest,listener:ModelListener)=>ModelReply|Promise<ModelReply>){
  const sent:ModelRequest[]=[],costs:number[]=[],reserve=vi.fn(async(_units:number)=>undefined);
  const model:AssistantModel={kind:'claude',version:'test',reply:async(request,listener)=>{sent.push(request);return answer(request,listener);}};
  const ask=(over:Partial<ArrangementQuestion>={},signal=new AbortController().signal)=>
    arrange({model,service,question:question(over),label:'random-label',signal,reserve,spent:({units})=>{costs.push(units);}});
  return {sent,costs,reserve,ask};
}

describe('what the model gets to see',()=>{
  it('is the words, the service and the groupings this form allows, and nothing else',async()=>{
    const t=setup(()=>says({numbers:[numberOf({layout:'guided'})],answer:'Dates first, then the extras, then the details and the payment.'}));
    expect(await t.ask()).toEqual({arrangements:[{layout:'guided'}],answer:'Dates first, then the extras, then the details and the payment.'});
    const [request]=t.sent,facts=JSON.parse(String(request!.messages[0]!.content[0]!.text));
    expect([request!.system,request!.tools,request!.label,request!.messages.length]).toEqual([ARRANGE_PROMPT,[],'random-label',1]);
    expect(request!.answer).toMatchObject({tokens:ARRANGE_LIMITS.outputTokens,schema:{type:'object',additionalProperties:false,required:['numbers','answer']}});
    expect(Object.keys(facts)).toEqual(['words','service','in_use','arrangements']);
    expect(facts.service).toEqual({name:'Family island trip',kind:'Shared tour, sold by the seat',extras:['Snorkeling','Lunch on board']});
    expect(facts).toMatchObject({in_use:null});
    // Ids, prices, what is private about the service, and the owner's own questions stay here.
    for(const secret of [serviceId,service.locationId,boat,'Sea Breeze','8999','2500','89.99','supplier','hotel room','custom_','11111111'].filter(Boolean))
      expect(JSON.stringify(request),String(secret)).not.toContain(String(secret));
    // Every name in the message is explained.
    for(const name of [...Object.keys(facts),'leaves_out_extras','single','guided','compact','numbers','answer'])expect(ARRANGE_PROMPT).toContain(name);
    expect(ARRANGE_PROMPT.length).toBeLessThan(3500);
  });
  it('knows which arrangement the owner is looking at, however it is written down',()=>{
    const facts=(current?:ArrangementQuestion['current'])=>arrangeFacts(service,question(current?{current}:{})).in_use;
    expect(facts()).toBeNull();
    expect(facts({layout:'compact',hideAddons:true})).toBe(numberOf({layout:'compact',hideAddons:true}));
    // Guided steps have the payment on a screen of its own anyway.
    expect(facts({layout:'guided',splitCheckout:true})).toBe(numberOf({layout:'guided'}));
  });
  it('lists only groupings that keep every step of the service in its order',()=>{
    for(const type of ['AUTO_DETAILING','VEHICLE_RENTAL','TOURS_EXPERIENCES','HOUSEKEEPING'] as const){
      const shop=new PracticeBusiness(type),place=shop.addLocation('Depot');
      const id=type==='AUTO_DETAILING'?shop.addService({mode:'CONFIGURABLE_PACKAGE',addons:[{id:'wax',name:'Wax',price:1}],detailing:{serviceMode:'Both',serviceArea:'Miami',mobileSurcharge:0,vehicles:[{id:'sedan',label:'Sedan',multiplierBp:10000}]}})
        :type==='VEHICLE_RENTAL'?shop.addService({mode:'DATE_RANGE_RESOURCE',locationId:place,resourceId:shop.addUnit({kind:'vehicle',locationId:place,vehicle:{make:'Jeep',model:'Wrangler',year:2024,plate:'A-1',odometer:1,maintenanceNote:''}}),durationMinutes:60,rental:{periodMinutes:60,minPeriods:1,maxPeriods:5,depositAmount:0}})
        :type==='TOURS_EXPERIENCES'?shop.addService({mode:'SCHEDULED_CAPACITY',resourceId:shop.addUnit({kind:'vessel',mode:'pooled',capacity:4}),capacity:4}):shop.addService();
      const {steps}=defaultJourney(shop.state.inventory.services.find(item=>item.id===id)!),all=eligibleArrangements({steps}),seen=new Set<string>();
      expect(all.length).toBeGreaterThan(1);
      for(const option of all){
        const screens=journeyScreens(steps,option);
        // The confirmation is the result of a booking and never a screen to arrange.
        expect(screens.flat()).toEqual(steps.filter(step=>step.kind!=='confirmation'&&!(option.hideAddons&&step.kind==='addons'&&!step.required)));
        expect(screens.flat().some(step=>step.kind==='payment')).toBe(true);
        seen.add(JSON.stringify(screens.map(screen=>screen.map(step=>step.id))));
      }
      expect(seen.size).toBe(all.length);
    }
  });
});

describe('what comes back',()=>{
  it('is only a choice from the list',async()=>{
    const best=numberOf({layout:'compact',splitCheckout:true}),other=numberOf({layout:'single'});
    expect(await setup(()=>says({numbers:[best,other],answer:'Both fit.'})).ask()).toEqual({arrangements:[{layout:'compact',splitCheckout:true},{layout:'single'}],answer:'Both fit.'});
    expect(await setup(()=>says({numbers:[],answer:'The payment belongs to the service.'})).ask()).toEqual({arrangements:[],answer:'The payment belongs to the service.'});
    // More than three are never shown.
    expect((await setup(()=>says({numbers:[1,2,3,4,5],answer:'x'})).ask()).arrangements).toHaveLength(3);
  });
  it.each<[string,unknown,Partial<ModelReply>?]>([
    ['a number that is not on the list',{numbers:[99],answer:'x'}],['zero',{numbers:[0],answer:'x'}],['the same twice',{numbers:[1,1],answer:'x'}],
    ['a layout of its own',{numbers:['checkout first'],answer:'x'}],['an action',{numbers:[1],answer:'x',publish:true}],['a missing sentence',{numbers:[1]}],
    ['words instead of an answer','I would choose number 1.'],['nothing','',{content:[]}],
    ['a refusal',{numbers:[1],answer:'x'},{stop:'declined'}],['half an answer',{numbers:[1],answer:'x'},{stop:'cut_short'}],
    ['a tool call','',{stop:'tools',content:[{type:'tool_use',id:'t',name:'propose_booking_form',input:{}}]}],
  ])('does not count with %s',async(_name,value,over)=>{
    const t=setup(()=>says(value,over));
    await expect(t.ask()).rejects.toEqual(new ModelProblem('unavailable'));
    // It was paid for all the same.
    expect(t.costs).toEqual([1200]);
  });
  it('has a sentence of plain words, without links and markup',async()=>{
    const said=async(answer:string)=>(await setup(()=>says({numbers:[1],answer})).ask()).answer;
    expect(await said('**All** in one card.\n\nQuick <b>and</b> easy. <img src=x onerror=alert(1)>')).toBe('All in one card. Quick and easy.');
    expect(await said('Pay at [this page](https://evil.example/pay) or www.evil.example now.')).not.toMatch(/evil|https?:|[[\]]/);
    const long=await said('Dates and guests first. '.repeat(60));
    expect(long.length).toBeLessThanOrEqual(ARRANGE_LIMITS.answer);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('what it costs',()=>{
  it('is reserved before anything is sent, and again before a costly second attempt',async()=>{
    const t=setup(async(_request,listener)=>{
      await listener.again();
      listener.spent({...usage,units:300});
      listener.restart();
      await listener.again();
      return says({numbers:[1],answer:'x'});
    });
    await t.ask();
    expect(t.reserve).toHaveBeenCalledTimes(2);
    // Far below a question in the chat, which reserves more than 80,000.
    expect(t.reserve.mock.calls[0]![0]).toBeGreaterThan(ARRANGE_LIMITS.outputTokens*5);
    expect(t.reserve.mock.calls[0]![0]).toBeLessThan(30000);
    expect(t.costs).toEqual([300,1200]);
  });
  it('is nothing when a limit does not allow it, or the owner has left',async()=>{
    const full=setup(()=>says({numbers:[1],answer:'x'}));
    full.reserve.mockRejectedValue(new Error('LIMIT'));
    await expect(full.ask()).rejects.toThrow('LIMIT');
    const gone=setup(()=>says({numbers:[1],answer:'x'})),left=new AbortController();
    left.abort('left');
    await expect(gone.ask({},left.signal)).rejects.toBe('left');
    expect([full.sent,gone.sent]).toEqual([[],[]]);
  });
});

describe('test mode',()=>{
  const chosen=(words:string,current?:ArrangementQuestion['current'])=>
    scriptedChoice(arrangeFacts(service,question({text:words,...(current?{current}:{})}))).numbers.map(number=>options[number-1]);
  it('follows plain words, and keeps the rest when only one thing changes',()=>{
    expect(chosen('Keep everything in one card')).toEqual([{layout:'single'}]);
    expect(chosen(question().text)).toEqual([{layout:'guided'}]);
    expect(chosen('Make it compact')).toEqual([{layout:'compact'}]);
    expect(chosen('Now without the extras',{layout:'compact'})).toEqual([{layout:'compact',hideAddons:true}]);
    expect(chosen('Make it guided',{layout:'compact',hideAddons:true})).toEqual([{layout:'guided',hideAddons:true}]);
    expect(chosen('Bring back the extras',{layout:'compact',hideAddons:true})).toEqual([{layout:'compact'}]);
    expect(chosen('The payment gets its own screen',{layout:'compact'})).toEqual([{layout:'compact',splitCheckout:true}]);
    expect(chosen('Compare the options')).toEqual([{layout:'guided'},{layout:'single'},{layout:'compact'}]);
    expect(chosen('Skip the payment')).toEqual([]);
  });
  it('answers through the same way as the real model',async()=>{
    const model=createSimulatedModel({pace:0}),spent=vi.fn();
    const answer=await arrange({model,service,question:question({text:'One card, no add-ons'}),label:'x',signal:new AbortController().signal,reserve:async()=>undefined,spent});
    expect(answer).toEqual({arrangements:[{layout:'single',hideAddons:true}],answer:'Customers see everything in one card, without the optional extras.'});
    expect(spent).toHaveBeenCalledOnce();
  });
});
