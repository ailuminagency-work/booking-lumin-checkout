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

describe('a published form',()=>{
  const online=async(talk:PracticeConversation)=>(await talk.business.port().snapshot!.read()).forms.filter(form=>form.versionId&&form.current).length;
  const touring=async()=>{
    const talk=new PracticeConversation(await sampleBusiness('TOURS_EXPERIENCES',NOW),AREAS),[service]=talk.business.state.inventory.services;
    talk.business.state.bookings.length=0;
    return {talk,service:service!};
  };
  it.each(['reject','withdraw'] as const)('never goes offline without a word because an earlier card is gone: %s',async how=>{
    const {talk,service}=await touring(),before=await online(talk);
    // While the first card counts, the form is offline anyway, so the other two say nothing about it.
    expect(await talk.use('propose_unit_changes',{changes:[{unit_id:service.resourceId,maintenance:true}]})).toMatchObject({failed:false});
    expect(await talk.use('propose_hours',{for:'business',days:{sunday:'10:00-20:00'}})).toMatchObject({failed:false});
    expect(talk.proposal(2).card.steps.map(step=>step.kind)).not.toContain('journey.publish');
    await talk.use('propose_note',{title:'Parking',text:'Behind the pier.'});
    if(how==='reject')await talk.reject(1);else expect(await talk.use('withdraw_proposal',{number:1})).toMatchObject({withdrawn:[1,2]});
    expect(statuses(talk).slice(1)).toEqual(['withdrawn','waiting']);
    await talk.approveAll();
    expect(await online(talk)).toBe(before);
  });
  it('is asked about again when it has come online since the card was written',async()=>{
    const {talk,service}=await touring();
    await talk.use('propose_service_changes',{changes:[{service_id:service.id,active:false}]});await talk.approveAll();
    expect(await talk.use('propose_service_changes',{changes:[{service_id:service.id,price:'85'}]})).toMatchObject({failed:false});
    talk.business.state.inventory.services[0]!.active=true;
    expect(await talk.approve(2)).toMatchObject({outcome:'stale',message:expect.stringMatching(/booking form would now go offline/)});
  });
  it('may go offline when the card says so',async()=>{
    const {talk,service}=await touring();
    expect(await talk.use('propose_service_changes',{changes:[{service_id:service.id,active:false}]})).toMatchObject({failed:false});
    expect((await talk.approve(1)).outcome).toBe('applied');
    expect(await online(talk)).toBe(0);
  });
  it('does not tie cards to each other that only publish it again',async()=>{
    const talk=new PracticeConversation(await sampleBusiness('HOUSEKEEPING',NOW),AREAS),[service]=talk.business.state.inventory.services,[unit]=talk.business.state.inventory.resources,before=await online(talk);
    talk.business.state.bookings.length=0;
    for(const [name,input] of [['propose_service_changes',{changes:[{service_id:service!.id,price:'150'}]}],['propose_hours',{for:'business',days:{sunday:'10:00-14:00'}}],
      ['propose_unit_changes',{changes:[{unit_id:unit!.id,name:'Zeta'}]}],['propose_booking_form',{service_ids:[service!.id],add_questions:[{text:'Do you have pets?',required:false}]}]] as const)
      expect(await talk.use(name,input),name).toMatchObject({failed:false});
    await talk.reject(1);
    expect(statuses(talk)).toEqual(['rejected','waiting','waiting','waiting']);
    await talk.approveAll();
    expect([await online(talk),service!.price===talk.business.state.inventory.services[0]!.price]).toEqual([before,true]);
  });
});

describe('a card that is not possible any more without the one before it',()=>{
  it('is taken back when a booking has to be in another state for it',async()=>{
    const talk=new PracticeConversation(await sampleBusiness('HOUSEKEEPING',NOW),AREAS),booking=talk.business.state.bookings.find(item=>item.state==='confirmed')!;
    talk.business.now=new Date(Date.parse(booking.start)+600000).toISOString();
    expect(await talk.use('propose_booking_action',{booking:booking.reference,action:'arrived'})).toMatchObject({failed:false});
    expect(await talk.use('propose_booking_action',{booking:booking.reference,action:'complete'})).toMatchObject({failed:false});
    await talk.reject(1);
    expect(statuses(talk)).toEqual(['rejected','withdrawn']);
  });
  it('is taken back when two things would have the same name',async()=>{
    const talk=new PracticeConversation(newBusiness('HOUSEKEEPING',NOW),AREAS);
    await talk.use('propose_new_services',{services:[{name:'Deep clean',price:'220',duration_minutes:240,extras:[{name:'Oven',price:'20'}]}],jobs_at_the_same_time:1});
    await talk.approveAll();
    const service_id=talk.business.state.inventory.services[0]!.id;
    expect(await talk.use('propose_service_changes',{changes:[{service_id,change_extras:[{name:'Oven',new_name:'Oven deluxe'}]}]})).toMatchObject({failed:false});
    expect(await talk.use('propose_service_changes',{changes:[{service_id,add_extras:[{name:'Oven',price:'10'}]}]})).toMatchObject({failed:false});
    await talk.reject(2);
    expect(statuses(talk)).toEqual(['applied','rejected','withdrawn']);
  });
});

describe('a card that would spoil an older one',()=>{
  type Call=readonly [name:string,input:(ids:{service:string;other:string;unit:string})=>object];
  const cleaning=async()=>{
    const talk=new PracticeConversation(await sampleBusiness('HOUSEKEEPING',NOW),AREAS),{services,resources}=talk.business.state.inventory;
    return {talk,ids:{service:services[0]!.id,other:services[1]!.id,unit:resources[0]!.id}};
  };
  it.each<[string,Call,Call]>([
    ['the name in automatic messages',['propose_automatic_messages',()=>({confirmation_email:'on'})],['propose_business_details',()=>({name:'Moon Cleaning'})]],
    ['the title of a form that is only saved',['propose_booking_form',({service})=>({service_ids:[service],add_questions:[{text:'Any pets?',required:false}],publish:false})],
      ['propose_service_changes',({service})=>({changes:[{service_id:service,name:'Basic clean'}]})]],
    ['the start times on a card about hours',['propose_hours',()=>({for:'business',days:{sunday:'10:00-20:00'}})],['propose_service_changes',({other})=>({changes:[{service_id:other,duration_minutes:75}]})]],
    ['the only crew of a service',['propose_service_changes',({service})=>({changes:[{service_id:service,price:'150'}]})],['propose_unit_changes',({unit})=>({changes:[{unit_id:unit,maintenance:true}]})]],
  ])('waits for it: %s',async(_what,[first,one],[second,two])=>{
    const {talk,ids}=await cleaning();
    talk.business.state.bookings.length=0;
    expect(await talk.use(first,one(ids))).toMatchObject({failed:false});
    expect(await talk.use(second,two(ids))).toMatchObject({failed:false,decidedAfter:[1]});
    expect((await talk.approve(2)).outcome).toBe('blocked');
    await talk.approveAll();
    expect(statuses(talk)).toEqual(['applied','applied']);
  });
  it('waits for one that takes a form offline which it says nothing about',async()=>{
    const talk=new PracticeConversation(await sampleBusiness('TOURS_EXPERIENCES',NOW),AREAS),[service]=talk.business.state.inventory.services;
    talk.business.state.bookings.length=0;
    await talk.use('propose_service_changes',{changes:[{service_id:service!.id,active:false}]});
    expect(await talk.use('propose_unit_changes',{changes:[{unit_id:service!.resourceId,name:'Old boat'}]})).toMatchObject({failed:false,decidedAfter:[1]});
  });
  it('has no order with one that it does not touch',async()=>{
    const {talk,ids}=await cleaning(),booking=talk.business.state.bookings.find(item=>item.serviceId===ids.other&&item.actions.includes('cancel'))!;
    await talk.use('propose_service_changes',{changes:[{service_id:ids.service,price:'150'}]});
    for(const [name,input] of [['propose_booking_action',{booking:booking.reference,action:'cancel'}],['propose_location',{name:'Second office',address:'2 Main Street, Miami',type:'shop'}],
      ['propose_automatic_messages',{confirmation_email:'on'}]] as const){
      const result=await talk.use(name,input);
      expect([name,result.failed,result.decidedAfter]).toEqual([name,false,undefined]);
    }
  });
});

it('never lets two cards wait for each other',async()=>{
  const business=newBusiness('TOURS_EXPERIENCES',NOW),talk=new PracticeConversation(business,AREAS),location_id=business.addLocation('Main office','1 Main Street','departure');
  const address=(street:string)=>talk.use('propose_location',{location_id,address:street,ref:'address'});
  await address('2 Main Street');
  await talk.use('propose_location',{location_id,type:'pickup',ref:'kind'});
  await talk.use('withdraw_proposal',{number:1});
  // Written after #2, although it has the name of the one that #2 was written after.
  expect(await address('3 Main Street')).toMatchObject({failed:false,proposal:3,decidedAfter:[2]});
  await talk.approveAll();
  expect(statuses(talk)).toEqual(['withdrawn','applied','applied']);
});

it('lets a website card follow its own form when the forms are named in another order',async()=>{
  const talk=new PracticeConversation(await sampleBusiness('HOUSEKEEPING',NOW),AREAS),[first,second]=talk.business.state.inventory.services.map(service=>service.id);
  const forms=(ids:unknown[],text:string)=>talk.use('propose_booking_form',{service_ids:ids,add_questions:[{text,required:false}],ref:'forms'});
  await forms([first,second],'Any pets?');
  for(const service_ids of [[first],[second]])expect(await talk.use('propose_website',{service_ids,address:'https://www.other-address.example'})).toMatchObject({failed:false});
  const again=await forms([second,first],'Do you have pets?');
  expect(again).toMatchObject({failed:false,replaces:1});
  expect(again.alsoTakenBack).toBeUndefined();
});

it('names what a correction has left out',async()=>{
  const talk=new PracticeConversation(newBusiness('HOUSEKEEPING',NOW),AREAS),offer=(name:string,over:object={})=>({name,price:'120',duration_minutes:120,...over});
  const services=(...list:object[])=>talk.use('propose_new_services',{services:list,jobs_at_the_same_time:1,ref:'services'});
  expect(await services(offer('Standard clean',{description:'Kitchen and bath'}),offer('Deep clean'))).not.toHaveProperty('noLongerOnTheCard');
  expect(await services(offer('Standard clean'))).toMatchObject({replaces:1,noLongerOnTheCard:['Standard clean: Description','Deep clean']});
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
