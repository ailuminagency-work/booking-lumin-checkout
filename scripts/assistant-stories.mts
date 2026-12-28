// The long ways for scripts/assistant-acceptance.mts: a business from its own description, trips of several days, somebody who means harm, and what
// happens when something breaks. Built Portal, real owner functions, disposable database. The words of the AI are scripted, so nothing here says how
// well a real one understands an owner. What becomes of its words is real.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {tourDateLimits} from '@lumin/contracts';
import {call,say,use,type Owner} from './assistant-harness.mts';
import {daily,DAYS,type Tools} from './assistant-scenarios.mts';

type Call=readonly [name:string,input:object,ref?:string];
const several=(calls:readonly Call[],before='')=>({content:[...(before?[{type:'text',text:before}]:[]),...calls.map(([name,input,ref],index)=>call('call_'+index+'_'+randomUUID().slice(0,8),name,{...input,...(ref?{ref}:{})}))]});

export function stories({work,built,pass,open,openPanel,answered,ask,carryOut}:Tools){
  const stock=(owner:Owner)=>work.areas.inventory!.read(owner.actor,owner.tenant),form=(owner:Owner,id:string)=>work.areas.journey!.read(owner.actor,owner.tenant,id);
  /** What the assistant hears back between its words. */
  const listen=()=>{const heard:string[]=[];return {heard,then:(answer:unknown)=>async(request:any)=>{heard.push(JSON.stringify(request.messages.at(-1)));return answer as any;}};};
  const applied=(root:any,count:number)=>root.locator('.assistant-proposal[data-state=applied]').nth(count-1).waitFor({timeout:40000});
  const day=(offset:number)=>new Date(Date.now()-4*3600000+offset*86400000).toISOString().slice(0,10);
  /** The next Friday that is at least a week away, and days counted from it. */
  const friday=(offset=0)=>{let n=8;while(new Date(day(n)+'T12:00:00Z').getUTCDay()!==5)n++;return day(n+offset);};

  /** Scenario A: a whole business from its own description. One service is there already, and one detail is missing. */
  async function wholeSetup(){
    const owner=await work.signUp('TOURS_EXPERIENCES','Coral Bay Boats'),page=await open(owner);
    await carryOut(page,owner,'We have a catamaran for 40 guests at the dock and a sunset cruise of two hours for 80 dollars',[
      ['propose_location',{name:'Coral dock',address:'5 Bay Road',type:'departure'},'dock'],['propose_new_units',{units:[{name:'Catamaran',type:'boat',shared:true,capacity:40,location_id:'ref:dock'}]},'boat'],
      ['propose_new_services',{services:[{name:'Sunset cruise',kind:'shared_tour',price:'80',duration_minutes:120,guest_limit:40,unit_id:'ref:boat',location_id:'ref:dock'}]}]]);
    const before=await stock(owner),[cruise]=before.services,[dock]=before.locations,[catamaran]=before.resources,description=`Coral Bay Boats takes people out on the water, every day of the week.
- Sunset cruise at 5 in the evening, two hours, now 85 dollars a person. Snorkel gear is 15 more.
- Private charter on our speedboat for up to 8 people, 600 dollars. Lunch for all is 120 more. Between 9 and 6.
- Three-day island package on the Explorer, 16 places, 1,200 dollars a person. It leaves on Fridays at 8, only until ${friday(56)}.
People have to book at least 4 hours ahead and not more than 90 days.`;
    const root=await openPanel(page),charter={name:'Private charter',kind:'private_tour',price:'600',guest_limit:8,unit_id:'ref:boats',location_id:dock!.id,extras:[{name:'Lunch for all',price:'120'}]};
    const same={name:'Sunset Cruises',kind:'shared_tour',price:'85',duration_minutes:120,guest_limit:40,unit_id:catamaran!.id,location_id:dock!.id};
    await root.getByRole('button',{name:'New conversation'}).click();
    // An AI that begins too early: the cruise is there, and nobody has said how long a charter takes.
    const first=listen();
    work.script.push(first.then(several([['get_business',{}],['get_catalog',{}]],'I look at what you have first.')),
      first.then(several([['propose_new_services',{services:[same]}],['propose_new_units',{units:[{name:'Speedboat',type:'boat',shared:false,location_id:dock!.id},{name:'Explorer',type:'boat',shared:true,capacity:16,location_id:dock!.id}]},'boats'],
        ['propose_new_services',{services:[charter]},'trips']])),
      first.then(use('propose_service_changes',{changes:[{service_id:cruise!.id,price:'85',add_extras:[{name:'Snorkel gear',price:'15'}]}]})),
      first.then(say('Your sunset cruise is there already, so I only change its price and add the snorkel gear. How long does a private charter take?')));
    await ask(root,description,'act',owner);
    await root.getByText('How long does a private charter take?').waitFor();await answered(root);
    assert.ok(first.heard[1]!.includes(cruise!.id),'it sees what is there');
    assert.match(first.heard[2]!,new RegExp('is already there with the id '+cruise!.id));
    assert.match(first.heard[2]!,/Something is still missing: .*Private charter.* needs duration_minutes\. Ask the owner/);
    const waiting=root.locator('.assistant-proposal[data-state=waiting]');
    assert.equal(await waiting.count(),2,'the boats and the change of the cruise');
    assert.deepEqual(await stock(owner),before,'nothing before the approval');

    // The answer completes it. Everything else follows from the description.
    const second=listen(),all=['ref:trips','ref:trips.2'],rules={notice:'4 hours',book_ahead_days:90};
    work.script.push(second.then(use('propose_new_services',{services:[{...charter,duration_minutes:180},
        {name:'Three-day island package',kind:'shared_tour',price:'1200',duration_minutes:4320,guest_limit:16,unit_id:'ref:boats.2',location_id:dock!.id}],ref:'trips'})),
      second.then(several([['propose_hours',{for:'business',days:daily('00:00-24:00')}],
        ['propose_hours',{for:'services',service_ids:[cruise!.id],days:daily('17:00-19:00'),start_every_minutes:120,...rules}],
        ['propose_hours',{for:'services',service_ids:['ref:trips'],days:daily('09:00-18:00'),start_every_minutes:60,...rules}],
        ['propose_hours',{for:'services',service_ids:['ref:trips.2'],departures:['08:00'],departure_days:['friday'],...rules}],
        ['propose_package_dates',{service_id:'ref:trips.2',dates:{first_day:day(0),last_day:friday(56)}}],
        ['propose_booking_form',{service_ids:[cruise!.id,...all],publish:true}]])),
      second.then(say('Everything is prepared. Approve it from top to bottom, or all at once.')));
    await ask(root,'Three hours','act',owner);
    await root.getByText('Everything is prepared.').waitFor();await answered(root);
    assert.doesNotMatch(second.heard.join(),/"is_error":true/);
    pass('A description becomes proposals for what is new and a change of what is there. What is missing is asked for and never made up');
    assert.deepEqual(await stock(owner),before,'still nothing before the approval');
    // Pressed twice, like people do.
    await root.getByRole('button',{name:'Approve all'}).dblclick();
    await applied(root,9);await answered(root);

    // What is stored is what the owner wrote, and nothing else.
    const after=await stock(owner),named=(list:readonly {name:string}[])=>list.map(item=>item.name).sort(),unit=(name:string)=>after.resources.find(item=>item.name===name)!;
    assert.deepEqual([named(after.services),named(after.resources)],[['Private charter','Sunset cruise','Three-day island package'],['Catamaran','Explorer','Speedboat']]);
    const plain={description:'',active:true,taxRateBp:0,locationId:dock!.id,categoryId:null,turnaroundMinutes:0,addons:[],questions:[],detailing:null,rental:null},service=(name:string)=>after.services.find(item=>item.name===name)!;
    const [trip,offer]=[service('Private charter'),service('Three-day island package')];
    assert.deepEqual(service('Sunset cruise'),{...cruise!,price:8500,addons:[{id:'snorkel_gear',name:'Snorkel gear',price:1500}]});
    assert.deepEqual(trip,{...plain,id:trip.id,name:'Private charter',mode:'EXCLUSIVE_RESOURCE_SLOT',price:60000,durationMinutes:180,capacity:8,resourceId:unit('Speedboat').id,addons:[{id:'lunch_for_all',name:'Lunch for all',price:12000}]});
    assert.deepEqual(offer,{...plain,id:offer.id,name:'Three-day island package',mode:'SCHEDULED_CAPACITY',price:120000,durationMinutes:4320,capacity:16,resourceId:unit('Explorer').id});
    assert.deepEqual([after.locations,unit('Catamaran'),unit('Speedboat').mode,unit('Explorer').mode,unit('Explorer').capacity],[[dock],catamaran,'exclusive','pooled',16]);
    const plan=await work.areas.calendar!.read(owner.actor,owner.tenant,null,1),hours=(id:string|null)=>{
      const {windows,policy}=plan.schedules.find(item=>item.targetId===id)!;
      return [windows.map(({weekday,startMinute,endMinute})=>[weekday,startMinute/60,endMinute/60]),policy&&[policy.leadTimeMinutes/60,policy.horizonDays,policy.slotIntervalMinutes,policy.capacity]];
    },week=(from:number,to:number)=>[0,1,2,3,4,5,6].map(weekday=>[weekday,from,to]);
    assert.deepEqual([hours(null),hours(cruise!.id),hours(trip.id),hours(offer.id)],[[week(0,24),null],[week(17,19),[4,90,120,40]],[week(9,18),[4,90,60,1]],
      [[[0,0,24],[1,0,8],[5,8,24],[6,0,24]],[4,90,1440,16]]]);
    const limits=tourDateLimits(plan.blocks,offer.id);
    assert.deepEqual([plan.blocks.length,limits[0]?.end,limits[1]?.start],[2,day(0)+'T04:00:00.000Z',friday(57)+'T04:00:00.000Z']);
    const online=await Promise.all(after.services.map(async({id})=>{const {versions,publishedIssues}=await form(owner,id);return [versions.length,publishedIssues];}));
    assert.deepEqual(online,[[1,[]],[1,[]],[1,[]]]);
    pass('Services, prices, extras, boats, places, hours, departures, package dates and booking forms are stored exactly as described, and the cruise is still the same one');
    await page.context().close();

    // Another day, in a new browser.
    const later=await open(owner);
    await later.goto(built.portal+'/services/'+offer.id);
    for(const shown of ['Three-day island package','$1,200.00'])await later.getByText(shown).first().waitFor();
    await later.goto(built.portal+'/operator');
    await later.locator('.assistant-proposal[data-state=applied]').nth(8).waitFor();
    for(const said of [description.split('\n')[0]!,'How long does a private charter take?','Three hours'])await later.getByText(said).first().waitFor();
    assert.equal(await later.getByRole('button',{name:/^Approve/}).count(),0,'nothing waits any more');
    // The same words once more, and an AI that does not look first.
    const third=listen();
    work.script.push(third.then(several([['propose_new_units',{units:[{name:'Speedboat',type:'boat',shared:false,location_id:dock!.id},{name:'Explorer',type:'boat',shared:true,capacity:16,location_id:dock!.id}]}],
        ['propose_new_services',{services:[{...charter,unit_id:unit('Speedboat').id,duration_minutes:180}]}],
        ['propose_new_services',{services:[{name:'3-day island package',kind:'shared_tour',price:'1200',duration_minutes:4320,guest_limit:16,unit_id:unit('Explorer').id,location_id:dock!.id}]}],
        ['propose_service_changes',{changes:[{service_id:cruise!.id,price:'85'}]}],['propose_hours',{for:'services',service_ids:[offer.id],departures:['08:00'],departure_days:['friday'],...rules}],
        ['propose_package_dates',{service_id:offer.id,dates:{first_day:day(0),last_day:friday(56)}}],['propose_booking_form',{service_ids:[offer.id],publish:true}]])),
      third.then(say('All of this is there already.')));
    await ask(later.locator('.assistant-talk').first(),description,'act',owner);
    await later.getByText('All of this is there already.').waitFor();
    const said=(JSON.parse(third.heard[1]!).content as {is_error?:boolean;content:string}[]).map(item=>[!!item.is_error,item.content] as const),known=(name:string,id:string)=>new RegExp('"'+name+'\\\\"[^.]* is already there with the id '+id);
    assert.deepEqual(said.map(([refused])=>refused),Array(7).fill(true),third.heard[1]);
    for(const [index,name,id] of [[0,'Speedboat',unit('Speedboat').id],[0,'Explorer',unit('Explorer').id],[1,'Private charter',trip.id],[2,'Three-day island package',offer.id]] as const)assert.match(said[index]![1],known(name,id));
    assert.deepEqual([await stock(owner),await later.locator('.assistant-proposal[data-state=waiting]').count()],[after,0]);
    pass('It is all there again in another browser. The same description once more adds nothing: the assistant hears what is there already, also when it is spelled differently');
    await later.context().close();
  }
  return {wholeSetup};
}
