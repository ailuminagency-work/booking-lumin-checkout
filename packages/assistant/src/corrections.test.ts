import {describe,expect,it} from 'vitest';
import {AREAS} from './areas';
import {PracticeConversation} from './testing/conversation';
import {newBusiness,sampleBusiness} from './testing/samples';

/** Owners change their mind while several cards wait. What a card says must be true when it is approved, whatever was corrected before. */
const NOW='2027-03-02T15:00:00.000Z';
const statuses=(talk:PracticeConversation)=>talk.proposals.map(p=>p.status);
async function harbour(){
  const talk=new PracticeConversation(newBusiness('TOURS_EXPERIENCES',NOW),AREAS);
  for(const [name,input] of [['propose_location',{name:'Pier 3',address:'Harbour Drive',type:'departure',ref:'pier'}],
    ['propose_new_units',{units:[{name:'Catamaran',type:'boat',shared:true,capacity:12,location_id:'ref:pier'}],ref:'boat'}],
    ['propose_new_services',{services:[{name:'Sunset tour',kind:'shared_tour',price:'75',duration_minutes:180,unit_id:'ref:boat',location_id:'ref:pier'}],ref:'tour'}]] as const)
    expect((await talk.use(name,input)).failed,name).toBe(false);
  return talk;
}

describe('correcting a card that others were built on',()=>{
  it('takes back the cards that would show the old name, and says so',async()=>{
    const talk=await harbour(),result=await talk.use('propose_location',{name:'Pier 5',address:'Harbour Drive',type:'departure',ref:'pier'});
    expect(result).toMatchObject({failed:false,proposal:4,replaces:1,alsoTakenBack:[2,3],note:expect.stringMatching(/Propose them again/)});
    expect(statuses(talk)).toEqual(['withdrawn','withdrawn','withdrawn','waiting']);
  });
  it('keeps the cards that are still true, in the right order',async()=>{
    const talk=await harbour(),result=await talk.use('propose_location',{name:'Pier 3',address:'Harbour Drive, Miami',type:'departure',ref:'pier'});
    expect(result).toMatchObject({failed:false,proposal:4,replaces:1});
    expect(result.alsoTakenBack).toBeUndefined();
    expect((await talk.use('get_proposals')).proposals.map((p:{number:number;status:string;decidedAfter?:number[]})=>[p.number,p.status,p.decidedAfter])).toEqual([[1,'withdrawn',undefined],
      [2,'waiting for the owner',[4]],[3,'waiting for the owner',[2,4]],[4,'waiting for the owner',undefined]]);
    expect((await talk.approve(2)).outcome).toBe('blocked');
    await talk.approveAll();
    expect(statuses(talk)).toEqual(['withdrawn','applied','applied','applied']);
    expect(talk.business.state.settings.locations).toMatchObject([{name:'Pier 3',address:'Harbour Drive, Miami'}]);
  });
  it('sees the business without the version it corrects',async()=>{
    const talk=await harbour();
    // Drafted on top of the old version, this would be a second tour with the same name.
    const result=await talk.use('propose_new_services',{services:[{name:'Sunset tour',kind:'shared_tour',price:'85',duration_minutes:180,unit_id:'ref:boat',location_id:'ref:pier'}],ref:'tour'});
    expect(result).toMatchObject({failed:false,replaces:3,temporaryIds:[{id:'ref:tour',name:'Sunset tour'}]});
    expect(result.warnings).toBeUndefined();
    await talk.approveAll();
    expect(talk.business.state.inventory.services).toMatchObject([{name:'Sunset tour',price:8500}]);
  });
});

describe('leaving something out of a waiting card, or changing its order',()=>{
  const offer=(name:string,price:string,minutes:number)=>({name,price,duration_minutes:minutes});
  const offers=(...services:ReturnType<typeof offer>[])=>({services,jobs_at_the_same_time:2,ref:'services'});
  /** Rules for both services and a form for the first one, all waiting. */
  async function cleaner(){
    const talk=new PracticeConversation(newBusiness('HOUSEKEEPING',NOW),AREAS);
    for(const [name,input] of [['propose_new_services',offers(offer('Standard clean','120',120),offer('Deep clean','220',240))],
      ['propose_hours',{for:'business',days:{monday:'08:00-18:00',friday:'08:00-18:00'}}],
      ['propose_hours',{for:'services',service_ids:['ref:services'],notice:'2 hours',book_ahead_days:60,start_every_minutes:60}],
      ['propose_hours',{for:'services',service_ids:['ref:services.2'],notice:'2 days',book_ahead_days:30,start_every_minutes:240}],
      ['propose_booking_form',{service_ids:['ref:services'],publish:true}]] as const)expect(await talk.use(name,input)).toMatchObject({failed:false});
    return talk;
  }
  const rules=(talk:PracticeConversation)=>talk.business.state.inventory.services.map(({id,name})=>
    [name,talk.business.state.calendar.schedules.find(item=>item.targetId===id)?.policy?.leadTimeMinutes]);
  it('takes back what was meant for the service that is gone, and nothing else',async()=>{
    const talk=await cleaner();
    expect(await talk.use('propose_new_services',offers(offer('Deep clean','220',240)))).toMatchObject({failed:false,replaces:1,alsoTakenBack:[3,5]});
    await talk.approveAll();
    expect(rules(talk)).toEqual([['Deep clean',2880]]);
  });
  it('lets every card follow its own service',async()=>{
    const talk=await cleaner(),result=await talk.use('propose_new_services',offers(offer('Deep clean','240',240),offer('Standard clean','120',120)));
    expect(result).toMatchObject({failed:false,replaces:1});
    expect(result.alsoTakenBack).toBeUndefined();
    await talk.approveAll();
    expect(rules(talk)).toEqual([['Deep clean',2880],['Standard clean',120]]);
  });
  it('takes back the cards that show the old name of a service',async()=>{
    const talk=await cleaner(),result=await talk.use('propose_new_services',offers(offer('Basic clean','120',120),offer('Deep clean','220',240)));
    expect(result.alsoTakenBack).toEqual(expect.arrayContaining([3]));
    expect(result.alsoTakenBack).not.toContain(4);
  });
  it('does the same for cars',async()=>{
    const business=newBusiness('VEHICLE_RENTAL',NOW),office=business.addLocation('Airport office','1 Airport Road','pickup'),talk=new PracticeConversation(business,AREAS);
    const car=(name:string,plate:string)=>({name,make:name.split(' ')[0],model:name.split(' ')[1],year:2024,plate,odometer:1,location_id:office});
    await talk.use('propose_new_units',{units:[car('Kia Picanto','A-1'),car('Kia Picanto','A-2')],ref:'cars'});
    expect(await talk.use('propose_closure',{what:'units',unit_ids:['ref:cars'],from:'2027-04-05',to:'2027-04-08',label:'Garage',vehicles_may_stay_out:false})).toMatchObject({failed:false});
    expect(await talk.use('propose_new_units',{units:[car('Kia Picanto','A-2')],ref:'cars'})).toMatchObject({failed:false,alsoTakenBack:[2]});
  });
});

it('shows everything about each of two new things with the same name',async()=>{
  const business=newBusiness('EVENT_RENTAL',NOW),talk=new PracticeConversation(business,AREAS),tent={name:'Tent',type:'equipment',location_id:business.addLocation('Yard','1 Main Street','pickup')};
  expect(await talk.use('propose_new_units',{units:[tent,tent]})).toMatchObject({failed:false});
  const [first,second]=talk.proposal(1).card.steps.filter(step=>step.target.type==='unit');
  expect(second!.changes).toEqual(first!.changes);
  expect(second!.changes.length).toBeGreaterThan(0);
});

describe('a card that was written on top of one that is not applied',()=>{
  const cleaning=async()=>{
    const talk=new PracticeConversation(await sampleBusiness('HOUSEKEEPING',NOW),AREAS),[service]=talk.business.state.inventory.services;
    for(const price of ['130','140'])expect(await talk.use('propose_service_changes',{changes:[{service_id:service!.id,price}]})).toMatchObject({failed:false});
    await talk.use('propose_note',{title:'Parking',text:'Behind the shop.'});
    return talk;
  };
  it('goes with it when the owner rejects that',async()=>{
    const talk=await cleaning();
    await talk.reject(1);
    expect(statuses(talk)).toEqual(['rejected','withdrawn','waiting']);
  });
  it('goes with it when the assistant takes that back',async()=>{
    const talk=await cleaning();
    expect(await talk.use('withdraw_proposal',{number:1})).toMatchObject({withdrawn:[1,2],note:expect.stringMatching(/written on top of it/)});
    expect(statuses(talk)).toEqual(['withdrawn','withdrawn','waiting']);
  });
});

it('says when a new card makes a waiting message untrue',async()=>{
  const business=await sampleBusiness('HOUSEKEEPING',NOW),talk=new PracticeConversation(business,AREAS),booking=business.state.bookings.find(item=>item.actions.includes('cancel'))!;
  await talk.use('propose_message',{channel:'email',language:'en',subject:'Your visit',text:'See you on {{slotDate}}.',booking_ids:[booking.id]});
  expect(await talk.use('propose_note',{title:'Parking',text:'Behind the shop.'})).not.toHaveProperty('untrueAfterThis');
  expect(await talk.use('propose_booking_action',{booking:booking.reference,action:'cancel'})).toMatchObject({failed:false,untrueAfterThis:[1]});
  expect(talk.proposal(3).card.warnings.join(' ')).toMatch(/#1 .*no longer true/);
});

it('never stores a contact with the dots that hide it from the assistant',async()=>{
  const talk=new PracticeConversation(newBusiness('HOUSEKEEPING',NOW),AREAS);
  expect(await talk.use('propose_note',{title:'Skipper',text:'Call Bob: +1•••••••177.'})).toMatchObject({failed:true,error:expect.stringMatching(/"\+1•••••••177\." is a contact that is hidden from you/)});
  expect(talk.proposals).toEqual([]);
});

describe('two cards about the same published form',()=>{
  const cleaning=async()=>new PracticeConversation(await sampleBusiness('HOUSEKEEPING',NOW),AREAS);
  const price=(talk:PracticeConversation,amount:string)=>talk.use('propose_service_changes',{changes:[{service_id:talk.business.state.inventory.services[0]!.id,price:amount}],ref:'price'});
  const question=(talk:PracticeConversation)=>talk.use('propose_booking_form',{service_ids:[talk.business.state.inventory.services[0]!.id],add_questions:[{text:'What is the gate code?',required:false}]});
  it('can both be approved, one after the other',async()=>{
    const talk=await cleaning();
    expect((await price(talk,'130')).failed).toBe(false);
    expect(await question(talk)).toMatchObject({failed:false,decidedAfter:[1]});
    await talk.approveAll();
    expect(statuses(talk)).toEqual(['applied','applied']);
  });
  it('stay in this order when the first one is corrected',async()=>{
    const talk=await cleaning();
    await price(talk,'130');await question(talk);
    expect(await price(talk,'135')).toMatchObject({failed:false,replaces:1});
    expect((await talk.approve(2)).outcome).toBe('blocked');
    await talk.approveAll();
    expect(statuses(talk)).toEqual(['withdrawn','applied','applied']);
    const {versions,active}=Object.values(talk.business.state.forms).find(form=>form.active)!;
    expect(talk.business.state.inventory.services[0]!.price).toBe(13500);
    expect(versions.find(version=>version.versionId===active)!.document.steps.map(step=>step.label)).toContain('What is the gate code?');
  });
});

it('keeps the words of customers away in every tool, once the provider has refused them',async()=>{
  const business=await sampleBusiness('HOUSEKEEPING',NOW),talk=new PracticeConversation(business,AREAS),booking=business.state.bookings.find(item=>item.actions.includes('cancel'))!,{name}=booking.customer;
  await talk.use('propose_message',{channel:'email',language:'en',subject:'Tomorrow',text:'See you.',booking_ids:[booking.id]});
  expect(JSON.stringify(await talk.use('get_proposals'))).toContain(name);
  for(const [tool,input] of [['get_proposals',{}],['list_bookings',{}],['get_booking',{booking:booking.id}],['list_messages',{}]] as const){
    const seen=await talk.use(tool,input,{withholdGuestText:true});
    expect([tool,seen.failed]).toEqual([tool,false]);
    expect([tool,JSON.stringify(seen).includes(name)]).toEqual([tool,false]);
  }
});

describe('what the assistant has switched off',()=>{
  const form=(business:Awaited<ReturnType<typeof sampleBusiness>>,serviceId:string)=>business.port().snapshot!.read().then(({forms})=>forms.find(item=>item.serviceId===serviceId)!);
  it.each([['a boat','propose_unit_changes','unit_id'],['a service','propose_service_changes','service_id']] as const)('can be switched on again with its form and website: %s',async(_what,tool,key)=>{
    const business=await sampleBusiness('TOURS_EXPERIENCES',NOW),talk=new PracticeConversation(business,AREAS);
    business.state.bookings.length=0;
    const [service]=business.state.inventory.services,id=key==='unit_id'?service!.resourceId!:service!.id,before=await form(business,service!.id);
    for(const active of [false,true,false,true]){
      expect(await talk.use(tool,{changes:[{[key]:id,active}]})).toMatchObject({failed:false});
      await talk.approveAll();
      const now=await form(business,service!.id);
      expect([active,now.current,now.versionId,now.site?.current]).toEqual([active,active,before.versionId,true]);
    }
    expect(talk.proposals.at(-1)!.receipt!.lines.join(' ')).toMatch(/online again as it was.*still connected to https/s);
  });
  it('comes back when every day was closed and opens again as before',async()=>{
    const business=await sampleBusiness('HOUSEKEEPING',NOW),talk=new PracticeConversation(business,AREAS),[service]=business.state.inventory.services;
    business.state.bookings.length=0;
    const before=await form(business,service!.id),week=(hours:string)=>Object.fromEntries(['monday','tuesday','wednesday','thursday','friday','saturday'].map(day=>[day,hours]));
    for(const [hours,open] of [['closed',false],['08:00-18:00',true]] as const){
      expect(await talk.use('propose_hours',{for:'business',days:week(hours)})).toMatchObject({failed:false});
      await talk.approveAll();
      expect((await form(business,service!.id)).current).toBe(open);
    }
    expect((await form(business,service!.id)).versionId).toBe(before.versionId);
  });
});

describe('an owner who decides while the answer is still written',()=>{
  /** Approves a card right after the engine has asked what waits, and before the tool looks at the business. */
  function meanwhile(talk:PracticeConversation,number:number){
    const {proposals}=talk.host;
    let asked=0;
    talk.host.proposals=async()=>{const before=await proposals();if(!asked++)expect((await talk.approve(number)).outcome).toBe('applied');return before;};
  }
  it('gets the next card as if the other one had been there all the time',async()=>{
    const talk=await harbour();
    meanwhile(talk,1);
    expect(await talk.use('propose_new_units',{units:[{name:'Speedboat',type:'boat',location_id:'ref:pier'}]})).toMatchObject({failed:false,proposal:4});
    await talk.approveAll();
    expect(talk.business.state.inventory.resources.map(unit=>unit.name)).toEqual(['Catamaran','Speedboat']);
    expect(talk.business.state.settings.locations).toHaveLength(1);
  });
  it('sees nothing twice in a look-up',async()=>{
    const talk=await harbour();
    await talk.approve(1);
    meanwhile(talk,2);
    expect(JSON.stringify(await talk.use('get_catalog')).match(/"name":"Catamaran"/g)).toHaveLength(1);
  });
  it('does not get a second version of what was approved a moment ago',async()=>{
    const talk=await harbour();
    meanwhile(talk,1);
    expect(await talk.use('propose_location',{name:'Pier 5',address:'Harbour Drive',type:'departure',ref:'pier'})).toMatchObject({failed:true,error:expect.stringMatching(/has just decided on #1/)});
    expect(statuses(talk)).toEqual(['applied','waiting','waiting']);
    await talk.approveAll();
  });
});
