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
  await talk.use('propose_message',{channel:'email',subject:'Tomorrow',text:'See you.',booking_ids:[booking.id]});
  expect(JSON.stringify(await talk.use('get_proposals'))).toContain(name);
  for(const [tool,input] of [['get_proposals',{}],['list_bookings',{}],['get_booking',{booking:booking.id}],['list_messages',{}]] as const){
    const seen=await talk.use(tool,input,{withholdGuestText:true});
    expect([tool,seen.failed]).toEqual([tool,false]);
    expect([tool,JSON.stringify(seen).includes(name)]).toEqual([tool,false]);
  }
});
