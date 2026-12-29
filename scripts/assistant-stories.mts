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

  /** Scenario I: trips of several days, a boat that is shared by seats, one that a single group takes, dates of a package, and the last free seats. */
  async function travel(){
    const owner=await work.signUp('TOURS_EXPERIENCES','Blue Lagoon Trips'),page=await open(owner),rules={notice:'2 hours',book_ahead_days:120};
    await carryOut(page,owner,'Our Explorer takes 16 guests to the islands for three days, every Friday at 8 for the next four weeks, 1,200 dollars each. With our small Swift one family has two nights alone from Saturday at 9, for 2,400 dollars, or a sunset sail every day at 5, for 300.',[
      ['propose_location',{name:'Lagoon dock',address:'7 Reef Road',type:'departure'},'dock'],
      ['propose_new_units',{units:[{name:'Explorer',type:'boat',shared:true,capacity:16,location_id:'ref:dock'},{name:'Swift',type:'boat',shared:false,location_id:'ref:dock'}]},'boats'],
      ['propose_new_services',{services:[{name:'Three-day islands',kind:'shared_tour',price:'1200',duration_minutes:4320,guest_limit:16,unit_id:'ref:boats',location_id:'ref:dock'},
        {name:'Two nights alone',kind:'private_tour',price:'2400',duration_minutes:2880,guest_limit:6,unit_id:'ref:boats.2',location_id:'ref:dock'},
        {name:'Private sunset',kind:'private_tour',price:'300',duration_minutes:120,guest_limit:6,unit_id:'ref:boats.2',location_id:'ref:dock'}]},'trips'],
      ['propose_hours',{for:'business',days:daily('00:00-24:00')}],['propose_hours',{for:'services',service_ids:['ref:trips'],departures:['08:00'],departure_days:['friday'],...rules}],
      ['propose_hours',{for:'services',service_ids:['ref:trips.2'],departures:['09:00'],departure_days:['saturday'],...rules}],['propose_hours',{for:'services',service_ids:['ref:trips.3'],departures:['17:00'],...rules}],
      ['propose_package_dates',{service_id:'ref:trips',dates:{first_day:friday(),last_day:friday(24)}}],['propose_booking_form',{service_ids:['ref:trips','ref:trips.2','ref:trips.3'],publish:true}],
      ['propose_website',{service_ids:['ref:trips','ref:trips.2','ref:trips.3'],address:'https://blue-lagoon.example'}]]);
    const {services,resources}=await stock(owner),id=(name:string)=>services.find(item=>item.name===name)!.id,[islands,alone,sunset]=['Three-day islands','Two nights alone','Private sunset'].map(id) as [string,string,string],explorer=resources.find(item=>item.name==='Explorer')!.id;
    const local=(time:string)=>new Date(Date.parse(time)-4*3600000).toISOString().slice(0,16);
    /** Somebody new on the website asks for one day, and can book what is offered. */
    const guest=async(service:string,date:string,guests:number)=>{
      const send=await work.visitor(owner,service),answers={date,guests},{options}=await send({action:'availability',answers});
      return {starts:options.map(option=>[local(option.start),local(option.end),option.resourceName,option.remaining] as const),async book(name:string){
        const {quote}=await send({action:'quote',answers,option:options[0],idempotencyKey:randomUUID()}),go=(action:string,more={})=>send({action,quoteId:quote!.id,idempotencyKey:randomUUID(),...more});
        await go('hold');await go('customer',{customer:{name,email:name.toLowerCase().replace(' ','.')+'@guest.example',phone:'+13055550142'}});
        const paid=await go('pay');
        assert.equal(paid.phase,'CONFIRMED');
        return {reference:paid.reference!,total:quote!.total};
      }};
    };
    const month=async(service:string)=>{const found:(readonly unknown[])[]=[];for(let n=-2;n<33;n++)found.push(...(await guest(service,friday(n),1)).starts);return found;};
    assert.deepEqual(await month(islands),[0,7,14,21].map(n=>[friday(n)+'T08:00',friday(n+3)+'T08:00','Explorer',16]));
    assert.deepEqual(await month(alone),[1,8,15,22,29].map(n=>[friday(n)+'T09:00',friday(n+2)+'T09:00','Swift',1]));
    assert.deepEqual((await month(sunset)).map(([start])=>start),Array.from({length:35},(_,n)=>friday(n-2)+'T17:00'));
    pass('Customers get the three-day trip only on the Fridays between the package dates, the private nights only on Saturdays, each with its true end');

    const free=async(service:string,date:string,guests=1)=>(await guest(service,date,guests)).starts.map(([,,,left])=>left);
    const party=await (await guest(islands,friday(),10)).book('Maria Lopez');
    assert.equal(party.total,10*120000);
    assert.deepEqual([await free(islands,friday(),7),await free(islands,friday(),6)],[[],[6]]);
    const family=await (await guest(islands,friday(),6)).book('Tom Baker');
    assert.deepEqual([await free(islands,friday()),await free(islands,friday(7),16)],[[],[16]]);
    for(const [service,guests] of [[islands,17],[alone,7]] as const)await assert.rejects(guest(service,friday(service===islands?7:8),guests),{code:'INVALID_CONFIGURATION'},'more than the guest limit');
    pass('Ten of sixteen places are sold: seven more do not fit, six do, and then the trip is full. The next Friday is untouched');

    // The Swift is away from Saturday at nine to Monday at nine, for whatever it is used.
    const couple=await (await guest(alone,friday(1),2)).book('Ana Vega');
    assert.deepEqual(await Promise.all([free(alone,friday(1)),free(sunset,friday(1)),free(sunset,friday(2)),free(sunset,friday(0)),free(sunset,friday(3))]),[[],[],[],[1],[1]]);
    await (await guest(sunset,friday(9),2)).book('Leo Frank');
    assert.deepEqual([await free(alone,friday(8)),await free(alone,friday(15))],[[],[1]]);
    pass('A boat for one group is taken as long as its trip lasts, nights and other services included, and free again afterwards');

    const root=await openPanel(page);
    let count=0;
    /** One question, what the assistant looks up or prepares for it, and what it hears back. */
    const through=async(words:string,calls:readonly Call[])=>{
      const {heard,then}=listen(),says='Answer '+ ++count+'.';
      work.script.push(then(several(calls)),then(say(says)));
      await ask(root,words,'act',owner);
      await root.getByText(says).waitFor();await answered(root);
      return (JSON.parse(heard[1]!).content as {is_error?:boolean;content:string}[]).map(item=>({refused:!!item.is_error,...JSON.parse(item.content)}));
    };
    const looked=await through('Is there still room on the island trips, and is a sunset sail possible on that Sunday?',[['check_availability',{service_id:islands,date:friday(),time:'08:00'}],['check_availability',{service_id:islands,date:friday(6),days:3,guests:16}],
      ['check_availability',{service_id:sunset,date:friday(2),time:'17:00'}],['check_availability',{service_id:islands,date:friday(28),time:'08:00'}]]);
    assert.deepEqual([looked[0].start,looked[0].end,looked[0].free,looked[0].why],[friday()+'T08:00',friday(3)+'T08:00',false,'No places are left.']);
    assert.deepEqual(looked[1].days.map((item:any)=>[item.date,item.starts,item.why]),[[friday(6),[],['"Three-day islands" is not available on Thursdays.']],[friday(7),[{at:'08:00',places_left:16}],undefined],
      [friday(8),[],['"Three-day islands" does not start on Saturdays, only on Fridays.']]]);
    assert.deepEqual([looked[2].free,looked[2].why],[false,'All boats are busy then: 1 of 1.']);
    assert.match(looked[3].why,/^"Three-day islands" can only be booked for .* to .*\. The whole trip has to fit between these dates\.$/);
    pass('The assistant counts like the booking page: free places, a full trip, a boat that is away, and the dates of the package, each with its reason');

    // What would leave booked guests ashore is not even prepared, and names them.
    const refused=await through('The Explorer goes to the workshop on that Sunday, and the package ends that Saturday',[['propose_closure',{what:'units',unit_ids:[explorer],from:friday(2),kind:'maintenance'}],
      ['propose_package_dates',{service_id:islands,dates:{first_day:friday(),last_day:friday(1)}}],['propose_package_dates',{service_id:islands,dates:{first_day:friday(7),last_day:friday(24)}}]]);
    for(const item of refused){
      assert.ok(item.refused);
      for(const {reference} of [party,family])assert.ok(item.error.includes(reference),item.error);
    }
    // A day trip for the boat that is at sea, first every day and then on the other days only.
    const reef={name:'Reef day',kind:'shared_tour',price:'90',duration_minutes:240,guest_limit:16,unit_id:explorer,location_id:services[0]!.locationId},both='"Reef day" and "Three-day islands" use the same boat or guide, and some of their trips overlap.';
    const [,daily10]=await through('The Explorer also makes a reef day every day at 10',[['propose_new_services',{services:[reef]},'reef'],['propose_hours',{for:'services',service_ids:['ref:reef'],departures:['10:00'],...rules},'times']]);
    assert.ok(daily10.warnings[0].startsWith(both),JSON.stringify(daily10));
    await root.getByText(both,{exact:false}).last().waitFor();
    const [quiet]=await through('Only while it is not away, then',[['propose_hours',{for:'services',service_ids:['ref:reef'],departures:['10:00'],departure_days:['tuesday','wednesday','thursday'],...rules},'times'],
      ['propose_booking_form',{service_ids:['ref:reef'],publish:true}],['propose_website',{service_ids:['ref:reef'],address:'https://blue-lagoon.example'}]]);
    assert.equal(quiet.warnings,undefined);
    const done=await root.locator('.assistant-proposal[data-state=applied]').count();
    await root.getByRole('button',{name:'Approve all'}).click();
    await applied(root,done+4);await answered(root);
    const reefId=(await stock(owner)).services.find(item=>item.name==='Reef day')!.id;
    assert.deepEqual(await Promise.all([0,1,2,3,4,5,6].map(n=>free(reefId,friday(n)))),[[],[],[],[],[16],[16],[16]]);
    pass('It warns when a day trip needs the boat that is away, and refuses a repair or other package dates in the middle of a booked trip');

    // One party goes a week later. Its places are free on the old trip and taken on the new one.
    const [times]=await through('Tom Baker would like to go one week later',[['find_new_times',{booking:family.reference,dates:[friday(7),friday(8)]}],['propose_booking_action',{booking:family.reference,action:'move',new_start:friday(7)+'T08:00'}]]);
    assert.deepEqual(times.days.flatMap((item:any)=>item.times??[]),[friday(7)+'T08:00']);
    await root.getByRole('button',{name:'Approve',exact:true}).click();
    const sure=root.getByRole('button',{name:'Confirm approval'});
    if(await sure.isVisible().catch(()=>false))await sure.click();
    await applied(root,done+5);await answered(root);
    assert.deepEqual([await free(islands,friday()),await free(islands,friday(7))],[[6],[10]]);
    const {rows}=await work.pool.query("select b.reference,(b.slot_start at time zone 'America/Aruba')::text as start,(b.slot_end at time zone 'America/Aruba')::text as until,a.resource_id,b.state from public.bookings b join lumin.website_allocations a on a.booking_id=b.id where b.tenant_id=$1 and b.reference=any($2) order by b.slot_start",[owner.tenant,[party.reference,family.reference]]);
    assert.deepEqual(rows,([[party,0],[family,7]] as const).map(([{reference},n])=>({reference,start:friday(n)+' 08:00:00',until:friday(n+3)+' 08:00:00',resource_id:explorer,state:'confirmed'})));
    const shown=(date:string)=>new Date(date+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
    await page.goto(built.portal+'/bookings');
    for(const words of ['4 of 4 bookings','Maria Lopez · '+shown(friday())+', 8:00 AM','Tom Baker · '+shown(friday(7))+', 8:00 AM','Ana Vega · '+shown(friday(1))+', 9:00 AM'])await page.getByText(words,{exact:false}).first().waitFor();
    await page.getByText(couple.reference,{exact:false}).first().waitFor();
    pass('A booked party moves to the next Friday: its places are free on the old trip and taken on the new one, in the database, for customers and on the Bookings page');
    await page.context().close();
  }
  return {wholeSetup,travel};
}
