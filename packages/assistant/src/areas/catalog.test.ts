import {beforeEach,describe,expect,it} from 'vitest';
import {askAboutLines,filePartNote,type BusinessType,type InventoryResource,type InventoryService,type OperationBooking} from '@lumin/contracts';
import {modelTools} from '../engine';
import {text} from '../history';
import type {AreaModule} from '../kinds';
import {CARRY_ON} from '../prompt';
import {plannedView,realView} from '../state';
import {hiddenValues} from '../testing/cards';
import {PracticeBusiness} from '../testing/business';
import {call,PracticeConversation,scriptedModel} from '../testing/conversation';
import {BUSINESS_TYPES,sampleBusiness} from '../testing/samples';
import {business as details} from './business';
import {catalog,localId} from './catalog';
import {connectWebsite,publishForm,restoreForm,saveForm,styleWebsite} from './forms-core';
import {schedule} from './schedule';

const forms:AreaModule={tools:[],kinds:[saveForm,publishForm,restoreForm,styleWebsite,connectWebsite]};
/** A Monday, ten in the morning in New York. */
const MONDAY='2026-12-28T15:00:00.000Z',TUESDAY='2026-12-29T15:00:00.000Z',NOBODY='d0000000-0000-4000-8000-000000000009';
let business:PracticeBusiness,talk:PracticeConversation;
function start(type:BusinessType,over:ConstructorParameters<typeof PracticeBusiness>[2]={}){
  business=new PracticeBusiness(type,undefined,over);
  talk=new PracticeConversation(business,[catalog,forms,details]);
}
beforeEach(()=>start('HOUSEKEEPING'));

/** Uses a tool that has to work. */
async function propose(tool:string,input:object):Promise<any>{
  const result=await talk.use(tool,input);
  expect(result.error,tool+' '+JSON.stringify(input)).toBeUndefined();
  return result;
}
/** The words of the contract and the database never reach the owner or the model. */
const JARGON=/\b(?:resources?|allocation|eligible|identifiers?|minor units?|basis points?|revisions?|pooled|exclusive|undefined|null|NaN)\b/i;
async function refused(tool:string,input:object,error:RegExp){
  const result=await talk.use(tool,input);
  expect(result,JSON.stringify(input)).toMatchObject({failed:true,error:expect.stringMatching(error)});
  expect(result.error).not.toMatch(JARGON);
}
const card=(n=talk.proposals.length)=>talk.proposal(n).card;
/** What the owner reads about the things on a card, line by line. */
const lines=(n?:number)=>card(n).steps.map(({changes})=>changes.map(({field,before,after})=>field+': '+(before===null?after:before+' -> '+(after??'gone'))));
const names=(n?:number)=>card(n).steps.map(step=>step.target.name);
/** The same for one of them. Without a name it is the first. */
const rows=(name?:string)=>lines()[name?names().indexOf(name):0]!;
const service=(name:string)=>business.state.inventory.services.find(item=>item.name===name)!;
const unit=(name:string)=>business.state.inventory.resources.find(item=>item.name===name)!;
/** How many bookings of this service still fit on Monday at ten. */
async function room(id:string,over:{periods?:number;quantity?:number}={}):Promise<number>{
  const {options}=await business.port().calendar!.check({serviceId:id,start:MONDAY,quantity:1,periods:1,resourceId:null,...over});
  return options.reduce((sum,option)=>sum+option.remaining,0);
}
/** Lets every service take this many bookings at the same time, as far as it depends on its own rules. */
const allow=(capacity:number)=>business.state.calendar.schedules.forEach(schedule=>{if(schedule.policy)schedule.policy={...schedule.policy,capacity};});
const clean={name:'Standard clean',price:'120',duration_minutes:120};
const daily={mode:'DATE_RANGE_RESOURCE',durationMinutes:1440,rental:{periodMinutes:1440,minPeriods:1,maxPeriods:30,depositAmount:0}} as const;
const car=(plate:string)=>({make:'Kia',model:'Rio',year:2024,plate,odometer:1000,maintenanceNote:''});

// ---- New services -------------------------------------------------------------

describe('from nothing to something customers can book',()=>{
  /** `place`: it has a location already, because that comes from another skill. */
  type Setup={answers?:Record<string,string>;place?:true;steps:[tool:string,input:object][];services:object[]};
  const SETUPS:Record<BusinessType,Setup>={
    HOUSEKEEPING:{answers:{crewCapacity:'2'},steps:[['propose_new_services',{services:[clean,{name:'Deep clean',price:'220',duration_minutes:240}]}]],
      services:[{mode:'TIME_SLOT_SERVICE',price:12000,durationMinutes:120},{price:22000,durationMinutes:240}]},
    JUNK_REMOVAL:{steps:[['propose_new_services',{services:[{name:'Full truckload',price:'450',duration_minutes:180}],jobs_at_the_same_time:1}]],
      services:[{mode:'TIME_SLOT_SERVICE',price:45000}]},
    AUTO_DETAILING:{steps:[['propose_new_services',{services:[{name:'Express wash',price:'45',duration_minutes:45},{name:'Full detail',price:'180',duration_minutes:180,
        detailing:{where:'mobile',service_area:'Miami, FL',travel_fee:'25',vehicle_types:[{name:'Sedan',price_percent:'100'},{name:'SUV',price_percent:'125'}]}}],jobs_at_the_same_time:1}]],
      services:[{mode:'TIME_SLOT_SERVICE'},{mode:'CONFIGURABLE_PACKAGE',detailing:{serviceMode:'Mobile',serviceArea:'Miami, FL',mobileSurcharge:2500,
        vehicles:[{id:'sedan',label:'Sedan',multiplierBp:10000},{id:'suv',label:'SUV',multiplierBp:12500}]}}]},
    VEHICLE_RENTAL:{place:true,steps:[['propose_category',{name:'Compact',ref:'compact'}],
        ['propose_new_units',{units:[{name:'Kia Rio',make:'Kia',model:'Rio',year:2024,plate:'A-1',odometer:1000,category_id:'ref:compact'},
          {name:'Hyundai i10',make:'Hyundai',model:'i10',year:2023,plate:'A-2',category_id:'ref:compact'}]}],
        ['propose_new_services',{services:[{name:'Compact car',price:'55',rental:{period:'day',maximum:14,deposit:'200'},category_id:'ref:compact'}]}]],
      services:[{mode:'DATE_RANGE_RESOURCE',durationMinutes:1440,rental:{periodMinutes:1440,minPeriods:1,maxPeriods:14,depositAmount:20000}}]},
    EQUIPMENT_RENTAL:{place:true,steps:[['propose_new_units',{units:[{name:'Excavator'}],ref:'digger'}],
        ['propose_new_services',{services:[{name:'Mini excavator',price:'40',rental:{period:'hour',minimum:4},unit_id:'ref:digger'}]}]],
      services:[{mode:'DATE_RANGE_RESOURCE',durationMinutes:60,rental:{periodMinutes:60,minPeriods:4,maxPeriods:24,depositAmount:0}}]},
    EVENT_RENTAL:{place:true,steps:[['propose_category',{name:'Tents',ref:'tents'}],['propose_new_units',{units:[{name:'Party tent',count:3,category_id:'ref:tents'}]}],
        ['propose_new_services',{services:[{name:'Party tent 6 x 12 m',price:'320',rental:{period:'week'},category_id:'ref:tents',turnaround_minutes:120}]}]],
      services:[{mode:'DATE_RANGE_RESOURCE',durationMinutes:10080,turnaroundMinutes:120}]},
    TOURS_EXPERIENCES:{place:true,steps:[['propose_new_units',{units:[{name:'Catamaran',shared:true,capacity:12},{name:'Speedboat'},{name:'Jet ski',type:'other',location_id:'PLACE'}],ref:'fleet'}],
        ['propose_new_services',{services:[{name:'Sunset tour',kind:'shared_tour',price:'75',duration_minutes:180,unit_id:'ref:fleet'},
          {name:'Private charter',kind:'private_tour',price:'600',duration_minutes:240,guest_limit:6,turnaround_minutes:30,unit_id:'ref:fleet.2'},
          {name:'Jet ski rental',kind:'rental',price:'60',rental:{period:'30 minutes'},unit_id:'ref:fleet.3'}]}]],
      services:[{mode:'SCHEDULED_CAPACITY',capacity:12},{mode:'EXCLUSIVE_RESOURCE_SLOT',capacity:6,turnaroundMinutes:30},{mode:'DATE_RANGE_RESOURCE',durationMinutes:30}]},
  };
  it.each(BUSINESS_TYPES)('%s',async type=>{
    start(type);
    const setup=SETUPS[type],location=setup.place?business.addLocation():'';
    business.answers=setup.answers??{};
    for(const [tool,input] of setup.steps)await propose(tool,JSON.parse(JSON.stringify(input).replace('PLACE',location)));
    await talk.approveAll();
    const {services}=business.state.inventory;
    expect(services).toMatchObject(setup.services.map(item=>({...item,active:true})));
    business.openWeekdays(...services.map(item=>item.id));
    // A customer really finds a free time for each of them.
    for(const item of services)expect(await room(item.id,{periods:item.rental?.minPeriods??1}),item.name).toBeGreaterThan(0);
  });
  it('is compared with the file it was read from, and what the page says about its parts is no word of the owner',async()=>{
    const file='Name,Price,Minutes\nIroning,35,60\nBalcony,25,30',read=(services:object[])=>talk.use('propose_new_services',{services,jobs_at_the_same_time:2,ref:'list'},{reference:{text:file},ownerText:'Add these, two jobs at the same time'+filePartNote(3,12)});
    await read([{name:'Ironing',price:'35',duration_minutes:60},{name:'Balcony',price:'25',duration_minutes:30}]);
    expect(card().warnings.filter(line=>/file/.test(line))).toEqual([]);
    await read([{name:'Ironing',price:'36',duration_minutes:60},{name:'Balcony',price:'12',duration_minutes:180}]);
    expect(card().warnings).toContain('Not found in your file or in what you wrote: Price USD 36.00 of "Ironing"; Price USD 12.00 of "Balcony"; Duration 3 hours of "Balcony". '+
      'The assistant may have assumed it, so check it before you approve.');
    // Neither are lines of an earlier file that the page has put into a question.
    await talk.use('propose_new_services',{services:[{name:'Ironing',price:'75',duration_minutes:90}],jobs_at_the_same_time:2,ref:'list'},
      {reference:{text:file},ownerText:'Add these, two jobs at the same time\n'+askAboutLines(['Window cleaning | $75 | 90 min'])});
    expect(card().warnings).toContain('Not found in your file or in what you wrote: Price USD 75.00 of "Ironing"; Duration 1 hour 30 minutes of "Ironing". The assistant may have assumed it, so check it before you approve.');
  });
  it('is compared with the lines of a file that the page asks about, also after Continue, and with nothing in any other question',async()=>{
    const warned=async(question:string,description:string)=>{
      await talk.ask(question,scriptedModel({content:[call('call_'+description,'propose_new_services',{services:[{name:'Ironing',description,price:'75',duration_minutes:180}],jobs_at_the_same_time:2,ref:'list'})]},{content:[text('Done.')]}));
      expect(rows('Ironing')).toContain('Description: '+description);
      return card().warnings.filter(line=>/file/.test(line));
    };
    const asked=askAboutLines(['Ironing | $35 | 60 min','Balcony | $25 | 30 min']),missing=['Not found in your file or in what you wrote: Price USD 75.00 of "Ironing"; Duration 3 hours of "Ironing". The assistant may have assumed it, so check it before you approve.'];
    talk.ownerText='We do two jobs at the same time';
    expect(await warned(asked,'First')).toEqual(missing);
    expect(await warned(CARRY_ON,'Second')).toEqual(missing);
    expect(await warned('Make it better','Third')).toEqual([]);
    expect(await warned(asked+'\nIroning is $75 now and takes 3 hours','Fourth')).toEqual([]);
  });
  it('is compared with those lines as well when the assistant asks something first, until the owner asks something else',async()=>{
    const asks=(question:string,reply:string)=>talk.ask(question,scriptedModel({content:[text(reply)]})),answered=async(question:string,description:string)=>{
      await talk.ask(question,scriptedModel({content:[call('call_'+description,'propose_new_services',{services:[{name:'Ironing',description,price:'75',duration_minutes:180}],jobs_at_the_same_time:2,ref:'list'})]},{content:[text('Done.')]}));
      return card().warnings.filter(line=>/file/.test(line)).length;
    };
    talk.ownerText='We do two jobs at the same time';
    await asks(askAboutLines(['Ironing | $35 | 60 min','Balcony | $25 | 30 min']),'These two are not in your services yet. Shall I add them?');
    await asks('Yes, please','How many jobs can you do at the same time?');
    expect(await answered('Two','First')).toBe(1);
    // The answer before was no question.
    expect(await answered('Now make it better','Second')).toBe(0);
  });
  it('is one tool call for ten services, with everything the owner said on the card',async()=>{
    await propose('propose_new_services',{services:[{...clean,description:'Kitchen,\nbathrooms and floors.',tax_percent:'7.25',extras:[{name:'Inside windows',price:'30'},{name:'Oven',price:'0'}],
      questions:[{text:'How many bedrooms?',kind:'number',min:1,max:8,unit_price:'15'},{text:'Any pets?',kind:'choose_one',required:false,choices:[{label:'Yes',extra_price:'10.50'},{label:'No'}]},
        {text:'What else?',kind:'choose_several',choices:[{label:'Balcony'}]}]},
      ...Array.from({length:9},(_,n)=>({...clean,name:'Size '+(n+1)}))],jobs_at_the_same_time:1});
    expect(names()).toEqual(['Crews','Our team','Standard clean',...Array.from({length:9},(_,n)=>'Size '+(n+1))]);
    expect(card()).toMatchObject({area:'catalog',title:'Add 10 services',risk:'low'});
    expect(rows('Standard clean')).toEqual(['Name: Standard clean','Type: Appointment','Description: Kitchen, bathrooms and floors.','Price: USD 120.00','Tax added on top: 7.25%','Duration: 2 hours',
      'Uses one of: Crews','Extra: Inside windows: USD 30.00','Extra: Oven: USD 0.00','Question: How many bedrooms?: a number from 1 to 8, USD 15.00 each, required',
      'Question: Any pets?: one answer, optional','Answer: Any pets? › Yes: + USD 10.50','Answer: Any pets? › No: no extra charge',
      'Question: What else?: several answers possible, required','Answer: What else? › Balcony: no extra charge','Status: switched on']);
    await talk.approveAll();
    expect(service('Standard clean').questions.map(({id,choices})=>[id,choices.map(choice=>choice.id)])).toEqual([['how_many_bedrooms',[]],['any_pets',['yes','no']],['what_else',['balcony']]]);
  });
  it('works with a currency without cents',async()=>{
    start('HOUSEKEEPING',{currency:'JPY'});
    await refused('propose_new_services',{services:[{...clean,price:'120.50'}],jobs_at_the_same_time:1},/plain amount in JPY such as "4950"/);
    await propose('propose_new_services',{services:[{...clean,price:'12000'}],jobs_at_the_same_time:1});
    expect(rows('Standard clean')).toContain('Price: JPY 12,000');
    await talk.approveAll();
    expect(service('Standard clean').price).toBe(12000);
  });
  it('says that the first one fixes the time zone for good, on every card that can still become the first',async()=>{
    const zone='This fixes the time zone of your business for good: America/New_York. Check that it is right before you approve.';
    await propose('propose_category',{name:'Crews'});
    expect(card().consequences).not.toContain(zone);
    await propose('propose_new_services',{services:[clean],jobs_at_the_same_time:1});
    expect(card().consequences).toContain(zone);
    await propose('propose_new_units',{units:[{name:'Vacuum',type:'equipment'}]});
    expect(card().consequences).toContain(zone);
    // The service is rejected because of its price, so the vacuum fixes it.
    talk.reject(2);
    expect(await talk.approve(3)).toMatchObject({outcome:'applied'});
    expect(business.state.settings.timezoneLocked).toBe(true);
    await propose('propose_new_services',{services:[clean],jobs_at_the_same_time:1});
    expect(card().consequences).not.toContain(zone);
    start('TOURS_EXPERIENCES');
    await propose('propose_new_units',{units:[{name:'Catamaran'}]});
    expect(card().consequences).toContain(zone);
  });
  it.each([['propose_new_services',{services:[clean],jobs_at_the_same_time:1}],['propose_new_units',{units:[{name:'Vacuum',type:'equipment'}]}]])(
    'waits for a time zone that waits, and is outdated when another one counts in the end: %s',async(tool,input)=>{
      const to=(time_zone:string)=>propose('propose_business_details',{time_zone,ref:'zone'}),fixes=(zone:string)=>expect.arrayContaining([expect.stringContaining('for good: '+zone+'.')]);
      await to('America/Denver');
      expect((await propose(tool,input)).decidedAfter).toEqual([1]);
      expect(card().consequences).toEqual(fixes('America/Denver'));
      expect(await talk.approve(2)).toMatchObject({outcome:'blocked'});
      // Corrected: the card would name the old one.
      expect((await to('America/Phoenix')).alsoTakenBack).toEqual([2]);
      await propose(tool,input);
      expect(card().consequences).toEqual(fixes('America/Phoenix'));
      talk.reject(3);
      expect(await talk.approve(4)).toMatchObject({outcome:'stale'});
      // Changed in the Portal while the card waits.
      await propose(tool,input);
      expect(card().consequences).toEqual(fixes('America/New_York'));
      business.state.settings.timezone='America/Chicago';
      expect(await talk.approve(5)).toMatchObject({outcome:'stale'});
      await to('America/Denver');
      await propose(tool,input);
      await talk.approveAll();
      expect(business.state).toMatchObject({settings:{timezone:'America/Denver'},inventory:{lastObjectId:expect.any(String)}});
      // Another change of the business is no reason to draft anything again.
      await propose('propose_business_details',{name:'Another name'});
      await propose('propose_new_units',{units:[{name:'Mop',type:'equipment'}]});
      await talk.approveAll();
      expect(unit('Mop').active).toBe(true);
    });
  it('is not the matter of a category, which fixes no time zone',async()=>{
    await propose('propose_business_details',{time_zone:'America/Denver'});
    expect((await propose('propose_category',{name:'Tools'})).decidedAfter).toBeUndefined();
    expect(await talk.approve(2)).toMatchObject({outcome:'applied'});
    await talk.approveAll();
    expect(business.state.settings.timezone).toBe('America/Denver');
  });
  it('stays switched off, and says why, while something it needs is missing',async()=>{
    start('VEHICLE_RENTAL');
    const rental={name:'SUV',price:'80',rental:{period:'per day',maximum:30}};
    await propose('propose_new_services',{services:[rental],ref:'suv'});
    expect(rows()).toContain('Status: switched off');
    expect(card().consequences).toContain('"SUV" stays switched off for now. A rental needs the location where customers collect it. '+
      'Nothing is linked that could be booked. It needs a unit that takes one booking at a time, or a category of such units.');
    await refused('propose_new_services',{services:[{...rental,active:true}],ref:'suv'},/"SUV" cannot be switched on yet\. A rental needs the location.*Leave out `active`/);
    // Not even a service that is switched off can use units that nobody can book.
    const locationId=business.addLocation(),category_id=business.addCategory('SUVs'),way=' Put that right first, or leave out unit_id and category_id for now, so that it is added switched off, and propose it again with the same ref once the units are there\\.';
    await refused('propose_new_services',{services:[{...rental,category_id,location_id:locationId}],ref:'suv'},new RegExp('There is no unit in the category "SUVs" yet\\.'+way));
    business.addUnit({name:'Broken SUV',kind:'vehicle',vehicle:car('B-1'),categoryId:category_id,locationId,maintenance:true});
    await refused('propose_new_services',{services:[{...rental,category_id}],ref:'suv'},new RegExp('Nothing it uses can be booked: "Broken SUV" is out of service\\.'+way));
    // The way out is one, and it is the same card again once there is something in the category.
    await propose('propose_new_services',{services:[{...rental,location_id:locationId}],ref:'suv'});
    expect(rows()).toContain('Status: switched off');
    await propose('propose_new_units',{units:[{name:'Kia Sorento',make:'Kia',model:'Sorento',year:2024,plate:'S-1',category_id}]});
    await propose('propose_new_services',{services:[{...rental,category_id}],ref:'suv'});
    expect(rows()).toEqual(expect.arrayContaining(['Uses one of: SUVs','Status: switched on']));
    // Approved without its category, it gets one later.
    talk.reject(talk.proposals.length);
    await propose('propose_new_services',{services:[{...rental,location_id:locationId}]});
    await talk.approve(talk.proposals.length);
    unit('Broken SUV').maintenance=false;
    await propose('propose_service_changes',{changes:[{service_id:service('SUV').id,category_id,active:true}]});
    expect(rows()).toEqual(['Uses one of: SUVs','Status: switched off -> switched on']);
  });
  const TOUR={name:'Tour',kind:'shared_tour',price:'75',duration_minutes:60},RIDE={name:'Ride',kind:'rental',price:'75',rental:{period:'hour'}};
  const RENT={name:'Rent',price:'75',rental:{period:'day'}},AGE=/^Rentals can only be booked on a website with an answer about the minimum driver age/;
  const PROMISES:[type:BusinessType,answers:Record<string,string>,services:{name:string;kind?:string}[],never:RegExp|null,hope:boolean][]=[
    ['HOUSEKEEPING',{crewCapacity:'1'},[clean],null,true],['VEHICLE_RENTAL',{ageRule:'No'},[RENT],null,true],['VEHICLE_RENTAL',{},[RENT],AGE,false],
    ['EQUIPMENT_RENTAL',{},[RENT,{...RENT,name:'Another'}],null,true],
    ['EVENT_RENTAL',{},[RENT],null,true],
    ['TOURS_EXPERIENCES',{paymentPolicy:'Deposit',ageRule:'No'},[TOUR,RIDE],/^Tours can only be booked on a website with full payment/,false],
    ['TOURS_EXPERIENCES',{paymentPolicy:'Full payment',ageRule:'No'},[TOUR,RIDE],null,true],['TOURS_EXPERIENCES',{paymentPolicy:'Full payment'},[TOUR,RIDE],AGE,true],
  ];
  it.each(PROMISES)('promises bookings only where there can ever be any on a website: %s with %j',async(type,answers,services,never,hope)=>{
    start(type);
    business.answers=answers;
    const location_id=business.addLocation(),tours=type==='TOURS_EXPERIENCES',kind=tours?'other':type==='VEHICLE_RENTAL'?'vehicle':'equipment';
    const boat=tours&&business.addUnit({name:'Catamaran',kind:'vessel',mode:'pooled',capacity:12,locationId:location_id});
    const single=type!=='HOUSEKEEPING'&&business.addUnit({name:'Red one',kind,locationId:location_id,vehicle:kind==='vehicle'?car('A-1'):null});
    const {next}=await propose('propose_new_services',{services:services.map(item=>single?{...item,location_id,unit_id:item.kind==='shared_tour'?boat:single}:item)});
    const usual='Customers cannot book a service before it has opening hours and a published booking form.',told=card().consequences;
    expect(told.filter(line=>/on a website|website bookings/.test(line))).toEqual(never?[expect.stringMatching(never)]:[]);
    expect([told.includes(usual),next.includes('then the booking form'),next.includes('propose_hours')]).toEqual([hope,hope,true]);
    // The same when one is switched on later.
    await talk.approveAll();
    const last=business.state.inventory.services.at(-1)!;
    last.active=false;
    await propose('propose_service_changes',{changes:[{service_id:last.id,active:true}]});
    expect(card().consequences).toEqual([never?expect.stringMatching(never):usual]);
  });
  it('can be kept switched off on purpose',async()=>{
    await propose('propose_new_services',{services:[{...clean,active:false}],jobs_at_the_same_time:1});
    expect(rows('Standard clean')).toContain('Status: switched off');
    expect(card().consequences.join(' ')).not.toMatch(/Customers cannot book|stays switched off/);
    // Nothing else has to be said about this one.
    business=await sampleBusiness('VEHICLE_RENTAL');
    talk=new PracticeConversation(business,[catalog,forms,details]);
    const category_id=business.state.inventory.categories[0]!.id;
    await propose('propose_new_services',{services:[{name:'Winter price',price:'45',category_id,rental:{period:'day',maximum:14},turnaround_minutes:60,active:false}]});
    expect(card().consequences).toEqual(['"Winter price" is switched off. Customers neither see it nor book it until it is switched on.']);
  });
  it('asks for everything that is missing at once',async()=>{
    start('TOURS_EXPERIENCES');
    await refused('propose_new_services',{services:[{name:'Sunset tour',kind:'shared_tour'},{name:'Charter',kind:'private_tour',price:'600',duration_minutes:60},{name:'Kayak',kind:'rental',price:'20'}]},
      /missing: "Sunset tour" needs price, duration_minutes, guest_limit; "Charter" needs guest_limit; "Kayak" needs rental \(at least the period\)\. Ask the owner for all of it at once/);
  });
});

describe('the work of one crew',()=>{
  const deep={name:'Deep clean',price:'220',duration_minutes:240},joins='The services use a category with this crew in it, so another crew can join at any time.';
  it('is never sold twice for the same time, whatever the service',async()=>{
    await propose('propose_new_services',{services:[clean,deep],jobs_at_the_same_time:2});
    expect(names()).toEqual(['Crews','Our team','Standard clean','Deep clean']);
    expect(rows('Our team')).toEqual(['Name: Our team','Type: Crew','Booked as: up to 2 jobs at the same time','Category: Crews','Status: switched on']);
    expect(rows('Deep clean')).toContain('Uses one of: Crews');
    expect(card().consequences).toEqual(expect.arrayContaining([joins,
      'All of this is done by one shared crew, "Our team": up to 2 jobs at the same time, whatever the service. Customers see this name next to the times they choose from.']));
    await talk.approveAll();
    const [a,b]=business.state.inventory.services,free=business.addService({name:'Without a crew'}),resourceId=unit('Our team').id;
    business.openWeekdays(a!.id,b!.id,free);
    // Each service could take three at once by itself.
    allow(3);
    expect(await room(b!.id)).toBe(2);
    business.addBooking(a!.id,MONDAY,{resourceId});
    expect(await room(b!.id)).toBe(1);
    business.addBooking(a!.id,MONDAY,{resourceId});
    expect(await room(b!.id)).toBe(0);
    // This is what happens without a shared crew.
    expect(await room(free)).toBe(3);
  });
  it('can be shared with a second crew at any time, also while bookings are to come',async()=>{
    await propose('propose_new_services',{services:[clean,deep],jobs_at_the_same_time:1});
    await talk.approveAll();
    const [a,b]=business.state.inventory.services;
    business.openWeekdays(a!.id,b!.id);
    business.addBooking(a!.id,MONDAY,{resourceId:unit('Our team').id});
    expect(await room(b!.id)).toBe(0);
    // The crew itself cannot change now, and the refusal says what is possible instead.
    await refused('propose_unit_changes',{changes:[{unit_id:unit('Our team').id,capacity:2}]},
      /"Our team" is reserved: .* To do more at the same time, add another crew to its category\. That is possible at any time\./);
    const {next}=await propose('propose_new_units',{units:[{name:'Crew 2'}]});
    expect(names()).toEqual(['Crew 2']);
    expect(rows()).toEqual(['Name: Crew 2','Type: Crew','Booked as: one job at a time','Category: Crews','Status: switched on']);
    expect(card().consequences[0]).toBe('"Standard clean" and "Deep clean" can use it right away.');
    expect(next).toBe('The smaller limit counts, so raise at_the_same_time with propose_hours as well: "Standard clean" to 2, "Deep clean" to 2.');
    await talk.approveAll();
    allow(2);
    expect([await room(a!.id),await room(b!.id)]).toEqual([1,1]);
  });
  it('comes along for the services, so a ref counts it after them',async()=>{
    const {temporaryIds}=await propose('propose_new_services',{services:[clean,deep],jobs_at_the_same_time:1,ref:'work'});
    expect(temporaryIds.map(({id,name}:any)=>id+' '+name)).toEqual(['ref:work Standard clean','ref:work.2 Deep clean','ref:work.3 Crews','ref:work.4 Our team']);
    await propose('propose_service_changes',{changes:[{service_id:'ref:work.2',price:'230'}]});
    await propose('propose_unit_changes',{changes:[{unit_id:'ref:work.4',capacity:2}]});
    expect(await talk.approve(2)).toMatchObject({outcome:'blocked'});
    await talk.approveAll();
    expect(business.state.inventory).toMatchObject({resources:[{capacity:2}],services:[{price:12000},{price:23000}]});
  });
  it('is asked for if the owner never said how many jobs are possible, and never guessed',async()=>{
    for(const answers of [{},{crewCapacity:''},{crewCapacity:'two'},{crewCapacity:'0'}] as Record<string,string>[]){
      business.answers=answers;
      await refused('propose_new_services',{services:[clean]},/Ask the owner how many jobs can run at the same time.*jobs_at_the_same_time/);
    }
    business.answers={crewCapacity:'3'};
    await propose('propose_new_services',{services:[clean]});
    expect(rows('Our team')).toContain('Booked as: up to 3 jobs at the same time');
    expect(card().consequences.join(' ')).toContain('You gave this number when you signed up.');
    // The owner's words of today count more than the sign-up.
    business.answers={crewCapacity:'5'};
    await propose('propose_new_services',{services:[deep],jobs_at_the_same_time:3});
    expect(names()).toEqual(['Deep clean']);
  });
  it('can have the name the owner wants customers to see',async()=>{
    await propose('propose_new_services',{services:[clean],jobs_at_the_same_time:1,crew_name:' Rosa and Ana '});
    expect(names()).toEqual(['Crews','Rosa and Ana','Standard clean']);
    expect(card().consequences.join(' ')).toContain('one shared crew, "Rosa and Ana": one job at a time');
    await refused('propose_new_services',{services:[deep],crew_name:'Team 2'},
      /already done by "Rosa and Ana": one job at a time\. Leave out jobs_at_the_same_time and crew_name\. To do more jobs, add another crew or bay/);
  });
  it('is shared with the services of later proposals, waiting ones included',async()=>{
    await propose('propose_new_services',{services:[clean],jobs_at_the_same_time:1});
    await propose('propose_new_services',{services:[deep]});
    expect(names()).toEqual(['Deep clean']);
    expect(card().consequences).toContain('All of this is done by "Our team": one job at a time, all its services together.');
    expect(await talk.approve(2)).toMatchObject({outcome:'blocked'});
    await talk.approveAll();
    expect(service('Deep clean').categoryId).toBe(unit('Our team').categoryId);
    await refused('propose_new_services',{services:[{...clean,name:'Windows'}],jobs_at_the_same_time:3},/already done by "Our team": one job at a time\. Leave out jobs_at_the_same_time.*add another crew/);
  });
  it('is corrected as a whole, with the same names for everything that already uses it',async()=>{
    await propose('propose_new_services',{services:[clean],jobs_at_the_same_time:1,ref:'clean'});
    await propose('propose_new_services',{services:[{...clean,price:'130'},deep],jobs_at_the_same_time:2,ref:'clean'});
    expect(talk.proposals.map(proposal=>proposal.status)).toEqual(['withdrawn','waiting']);
    expect(talk.proposal(2).creates).toEqual(expect.arrayContaining([...talk.proposal(1).creates]));
    expect(names()).toEqual(['Crews','Our team','Standard clean','Deep clean']);
    expect(card().warnings).toEqual([]);
    await talk.approveAll();
    expect(business.state.inventory).toMatchObject({categories:[{name:'Crews'}],resources:[{capacity:2}],services:[{price:13000},{price:22000}]});
  });
  it('gets a category with a name that is free, or the one that is there and still empty',async()=>{
    business.state.inventory.categories.push({id:business.id(),name:'crews',description:'',active:false});
    await propose('propose_new_services',{services:[clean],jobs_at_the_same_time:1});
    expect(names()).toEqual(['Crews 2','Our team','Standard clean']);
    talk.reject(1);
    const categoryId=business.addCategory('Crews 2');
    await propose('propose_new_services',{services:[clean],jobs_at_the_same_time:1});
    expect(names()).toEqual(['Our team','Standard clean']);
    await talk.approveAll();
    expect(service('Standard clean').categoryId).toBe(categoryId);
  });
  it('goes to the crews that are there, whether they are in a category or, from the Portal, not',async()=>{
    const single=business.addUnit({name:'From the Portal'});
    await propose('propose_new_services',{services:[clean]});
    expect(rows()).toContain('Uses: From the Portal');
    business.state.inventory.resources=[];
    await propose('propose_new_units',{units:[{name:'Rosa'},{name:'Ana'}]});
    expect(names()).toEqual(['Crews','Rosa','Ana']);
    await propose('propose_new_services',{services:[deep]});
    expect(rows()).toContain('Uses one of: Crews');
    expect(card().consequences).toContain('All of this is done by "Rosa" and "Ana": up to 2 jobs at the same time, all their services together.');
    expect(single).not.toBe('');
  });
  it('needs a crew for each place where the services are',async()=>{
    const [a,b]=[business.addLocation('North'),business.addLocation('South')];
    await refused('propose_new_services',{services:[{...clean,location_id:a},{...deep,location_id:b}],jobs_at_the_same_time:1},/cannot share one crew\. Add a crew for each location with propose_new_units first/);
    await propose('propose_new_units',{units:[{name:'Team North',location_id:a},{name:'Team South',location_id:b}]});
    await propose('propose_new_services',{services:[{...clean,location_id:a},{...deep,location_id:b}]});
    expect([rows('Standard clean'),rows('Deep clean')]).toEqual([expect.arrayContaining(['Uses one of: Crews']),expect.arrayContaining(['Uses one of: Crews 2'])]);
    expect(card().consequences).toEqual(expect.arrayContaining(['"Standard clean" is done by "Team North": one job at a time, all its services together.',
      '"Deep clean" is done by "Team South": one job at a time, all its services together.']));
    await talk.approveAll();
  });
  it('is not guessed when there are several crews that have nothing to do with each other',async()=>{
    const a=business.addUnit({name:'North'}),b=business.addUnit({name:'South'});
    await refused('propose_new_services',{services:[clean]},new RegExp('several of them: "North" \\('+a+'\\), "South" \\('+b+'\\)\\. Say which one does the work with unit_id'));
    await propose('propose_new_services',{services:[{...clean,unit_id:b}]});
    expect(rows()).toContain('Uses: South');
    await refused('propose_new_services',{services:[{...deep,unit_id:b}],jobs_at_the_same_time:2},/Leave out jobs_at_the_same_time/);
    // One that is switched off does no work.
    unit('North').active=false;
    await propose('propose_new_services',{services:[deep]});
    expect(rows()).toContain('Uses: South');
  });
  it('counts only the crews that really work',async()=>{
    const categoryId=business.addCategory('Crews');
    for(const [name,over] of [['Crew 1',{}],['Crew 2',{active:false}],['Crew 3',{maintenance:true}]] as const)business.addUnit({name,mode:'pooled',categoryId,...over});
    await propose('propose_new_services',{services:[clean]});
    expect(card().consequences).toContain('All of this is done by "Crew 1": one job at a time, all its services together.');
    // The other way round: a new crew helps nobody whose service is switched off.
    business.addService({name:'Old clean',categoryId,active:false});
    talk.reject(1);
    await propose('propose_new_units',{units:[{name:'Crew 4'}]});
    expect(card().consequences).toContain('It cannot be booked yet. A service that is switched on has to use it first.');
  });
  it('waits for a crew that is out of service instead of getting a second one',async()=>{
    business.addUnit({name:'Our team',mode:'pooled',capacity:2,maintenance:true});
    await refused('propose_new_services',{services:[clean],jobs_at_the_same_time:2},/Nothing it uses can be booked: "Our team" is out of service\. Put that right first\.$/);
    Object.assign(unit('Our team'),{maintenance:false,locationId:business.addLocation()});
    business.state.inventory.locations[0]!.active=false;
    await refused('propose_new_services',{services:[clean]},/"Our team" is at a closed location/);
  });
  it('is a warning for older services that are still booked on top of it',async()=>{
    business.addService({name:'Old clean'});
    const {next}=await propose('propose_new_services',{services:[clean],jobs_at_the_same_time:1});
    expect(card().warnings).toEqual(['Not part of the work of "Our team": "Old clean". It can still be booked for the same hour.']);
    expect(next).toContain('Offer to let "Old clean" use Crews as well (propose_service_changes).');
    business.addService({name:'Older clean'});
    await propose('propose_new_services',{services:[deep]});
    expect(card().warnings).toEqual(['Not part of the work of "Our team": "Old clean" and "Older clean". They can still be booked for the same hour.']);
  });
});

describe('car detailing',()=>{
  beforeEach(()=>start('AUTO_DETAILING'));
  const mobile={name:'Mobile wash',price:'60',duration_minutes:60,detailing:{where:'mobile',service_area:'Miami, FL'}},wash={name:'Wash',price:'40',duration_minutes:40};
  it('shares the bays in the shop and the people on the road',async()=>{
    const garage=business.addLocation('Garage');
    await propose('propose_new_services',{services:[wash],jobs_at_the_same_time:2});
    expect(names()).toEqual(['Bays','Our shop','Wash']);
    expect(rows('Our shop')).toEqual(['Name: Our shop','Type: Bay','Booked as: up to 2 jobs at the same time','Category: Bays','Location: Garage','Status: switched on']);
    await propose('propose_new_services',{services:[mobile],jobs_at_the_same_time:1});
    expect(names()).toEqual(['Crews','Our team','Mobile wash']);
    await propose('propose_new_services',{services:[{...mobile,name:'Mobile wax'},{...wash,name:'Wax'}]});
    expect([rows('Mobile wax'),rows('Wax')]).toEqual([expect.arrayContaining(['Uses one of: Crews']),expect.arrayContaining(['Uses one of: Bays'])]);
    // Another bay and another team go where they belong.
    await propose('propose_new_units',{units:[{name:'Second bay'},{name:'Second team',type:'crew'}]});
    expect([rows('Second bay'),rows('Second team')]).toEqual([expect.arrayContaining(['Category: Bays','Location: Garage']),expect.arrayContaining(['Category: Crews'])]);
    await talk.approveAll();
    expect(unit('Our shop').locationId).toBe(garage);
  });
  it('shares the same people for both if they are the limit',async()=>{
    business.answers={capacityModel:'Technicians'};
    business.addLocation('Garage');
    await propose('propose_new_services',{services:[wash],jobs_at_the_same_time:2});
    expect(names()).toContain('Our team');
    await propose('propose_new_services',{services:[mobile]});
    expect(rows()).toContain('Uses one of: Crews');
  });
  it('gets its first crew on the same card as another service for the bays',async()=>{
    business.addLocation('Garage');
    await propose('propose_new_services',{services:[wash],jobs_at_the_same_time:2});
    const both=[{...wash,name:'Wax'},{...wash,name:'Polish'},mobile];
    await refused('propose_new_services',{services:both},/Ask the owner how many jobs/);
    // The number and the name are about the new crew. The bays stay as they are.
    await propose('propose_new_services',{services:both,jobs_at_the_same_time:1,crew_name:'Van'});
    expect(names()).toEqual(['Crews','Van','Wax','Polish','Mobile wash']);
    expect(card().consequences).toEqual(expect.arrayContaining(['"Wax" and "Polish" are done by "Our shop": up to 2 jobs at the same time, all its services together.',
      expect.stringMatching(/^"Mobile wash" is done by one shared crew, "Van": one job at a time, whatever the service\./)]));
    await talk.approveAll();
    expect(service('Mobile wash').categoryId).toBe(unit('Van').categoryId);
  });
  it('is one crew when the first services are in the shop and at the customer',async()=>{
    await propose('propose_new_services',{services:[wash,mobile],jobs_at_the_same_time:1});
    expect(names()).toEqual(['Crews','Our team','Wash','Mobile wash']);
  });
  it('says that a new crew does not count what the bays do, and somebody who works alone can let it do both',async()=>{
    business.addLocation('Garage');
    await propose('propose_new_services',{services:[wash],jobs_at_the_same_time:1});
    await talk.approveAll();
    const {next}=await propose('propose_new_services',{services:[mobile],jobs_at_the_same_time:1,ref:'mobile'});
    expect(card().warnings).toEqual(['Not part of the work of "Our team": "Wash". It can still be booked for the same hour.']);
    expect(next).toContain('If the same people also do "Wash", offer to let it use Crews as well (propose_service_changes).');
    // Said when the crew is new, not with every service that joins it.
    await propose('propose_new_services',{services:[{...mobile,name:'Mobile wax'}]});
    expect(card().warnings).toEqual([]);
    await propose('propose_service_changes',{changes:[{service_id:service('Wash').id,category_id:'ref:mobile.2'}]});
    await talk.approveAll();
    const [a,b]=business.state.inventory.services;
    business.openWeekdays(a!.id,b!.id);
    expect(await room(b!.id)).toBe(1);
    business.addBooking(a!.id,MONDAY,{resourceId:unit('Our team').id});
    expect(await room(b!.id)).toBe(0);
  });
  it('tells customers of the shop where to come, but not those who are visited',async()=>{
    // Without a location of its own the bay could not stand anywhere else either.
    await propose('propose_new_services',{services:[wash],jobs_at_the_same_time:1});
    expect(rows('Wash')).not.toContainEqual(expect.stringMatching(/^Location/));
    talk.reject(1);
    business.addLocation('Garage');
    const both={...mobile,name:'Full detail',detailing:{where:'both',service_area:'Miami, FL'}};
    await propose('propose_new_services',{services:[wash,both,mobile],jobs_at_the_same_time:1});
    expect(['Our team','Wash','Full detail','Mobile wash'].map(name=>rows(name).includes('Location: Garage'))).toEqual([true,true,true,false]);
    await talk.approveAll();
    // The same for a tour and its boat, but a cleaning takes place at the customer, wherever the crew comes from.
    start('TOURS_EXPERIENCES');
    const unit_id=business.addUnit({name:'Swift',kind:'vessel',locationId:business.addLocation('Pier')});
    await propose('propose_new_services',{services:[{name:'Charter',kind:'private_tour',price:'600',duration_minutes:60,guest_limit:6,unit_id}]});
    expect(rows()).toContain('Location: Pier');
    start('HOUSEKEEPING');
    business.addUnit({name:'Our team',mode:'pooled',locationId:business.addLocation('Office')});
    await propose('propose_new_services',{services:[clean]});
    expect(rows()).toEqual(expect.arrayContaining(['Uses: Our team']));
    expect(rows()).not.toContain('Location: Office');
  });
  it('has to say where the work is done if it was only at the customer at sign-up, or the form would not ask for the address',async()=>{
    business.answers={serviceMode:'Mobile'};
    await refused('propose_new_services',{services:[wash],jobs_at_the_same_time:1},/"Wash" needs detailing \(at sign-up they only worked at the customer, so where and the service_area\)/);
    // By now there can be a shop.
    await propose('propose_new_services',{services:[{...wash,location_id:business.addLocation('Garage')},{...wash,name:'Wax',detailing:{where:'shop'}}],jobs_at_the_same_time:1});
    expect(names()).toEqual(['Bays','Our shop','Wash','Wax']);
    talk.reject(1);
    await propose('propose_new_services',{services:[mobile],jobs_at_the_same_time:1});
    expect(names()).toEqual(['Crews','Our team','Mobile wash']);
  });
  it('can move its only bay to the shop when the address comes later, in three steps',async()=>{
    await propose('propose_new_services',{services:[wash,{...wash,name:'Wax'}],jobs_at_the_same_time:1});
    await talk.approveAll();
    const [a,b]=business.state.inventory.services.map(item=>item.id),location_id=business.addLocation('Garage'),{id:unit_id,categoryId:category_id}=unit('Our shop');
    const both=(over:object)=>propose('propose_service_changes',{changes:[{service_id:a,...over},{service_id:b,...over}]});
    await refused('propose_unit_changes',{changes:[{unit_id,location_id}]},/last unit in "Bays", which is used by "Wash" and "Wax"\. First switch that off and take the category out of it, then change the unit, and then put it back/);
    await both({active:false,category_id:null});
    await propose('propose_unit_changes',{changes:[{unit_id,location_id}]});
    await both({active:true,category_id,location_id});
    await talk.approveAll();
    expect(business.state.inventory).toMatchObject({resources:[{locationId:location_id}],services:[{active:true,categoryId:category_id,locationId:location_id},{active:true,categoryId:category_id}]});
  });
  it('needs a bay for each shop, and then every service finds the one of its own shop',async()=>{
    const [a,b]=[business.addLocation('North'),business.addLocation('South')],both=[{...wash,location_id:a},{...wash,name:'Wax',location_id:b}];
    await refused('propose_new_services',{services:both,jobs_at_the_same_time:1},/different locations, so they cannot share one bay\. Add a bay for each location with propose_new_units first/);
    await propose('propose_new_units',{units:[{name:'Bay North',location_id:a},{name:'Bay South',location_id:b}]});
    expect(names()).toEqual(['Bays','Bay North','Bays 2','Bay South']);
    await propose('propose_new_services',{services:both});
    expect([rows('Wash'),rows('Wax')]).toEqual([expect.arrayContaining(['Location: North','Uses one of: Bays']),expect.arrayContaining(['Location: South','Uses one of: Bays 2'])]);
    await refused('propose_new_units',{units:[{name:'Third bay'}]},/Say with category_id where it belongs: "Bays" \(.*\), "Bays 2" \(.*\)\./);
    await propose('propose_new_units',{units:[{name:'Third bay',location_id:b}]});
    expect(rows()).toContain('Category: Bays 2');
    await talk.approveAll();
  });
  it('tells the owner which addresses are accepted',async()=>{
    await refused('propose_new_services',{services:[{...mobile,detailing:{where:'both'}}],jobs_at_the_same_time:1},/"Mobile wash" needs service_area/);
    await propose('propose_new_services',{services:[mobile],jobs_at_the_same_time:1});
    expect(rows('Mobile wash')).toEqual(expect.arrayContaining(['Where: at the customer','Service area: Miami, FL','Vehicle type: Any vehicle: 100% of the whole price, extras and travel fee included']));
    expect(card().consequences).toContain('Work at the customer can only be booked when the address ends with "Miami, FL", for example "12 Main Street, Miami, FL".');
  });
  it('changes vehicle types by name, and drops what only mobile work has',async()=>{
    const everything=' of the whole price, extras and travel fee included';
    const id=business.addService({name:'Full detail',mode:'CONFIGURABLE_PACKAGE',detailing:{serviceMode:'Both',serviceArea:'Miami',mobileSurcharge:2500,
      vehicles:[{id:'sedan',label:'Sedan',multiplierBp:10000},{id:'suv',label:'SUV',multiplierBp:12500}]}});
    await propose('propose_service_changes',{changes:[{service_id:id,detailing:{where:'shop',add_vehicle_types:[{name:'Van',price_percent:'150'}],
      change_vehicle_types:[{name:'suv',price_percent:'130.5'}],remove_vehicle_types:['Sedan']}}]});
    expect(rows()).toEqual(['Where: at the customer or in the shop -> in the shop','Service area: Miami -> gone','Travel fee: USD 25.00 -> gone',
      'Vehicle type: SUV: 125%'+everything+' -> 130.5%'+everything,'Vehicle type: Van: 150%'+everything,'Vehicle type: Sedan: 100%'+everything+' -> gone']);
    await talk.approveAll();
    expect(service('Full detail').detailing).toEqual({serviceMode:'Shop',serviceArea:'',mobileSurcharge:0,vehicles:[{id:'suv',label:'SUV',multiplierBp:13050},{id:'van',label:'Van',multiplierBp:15000}]});
    await refused('propose_service_changes',{changes:[{service_id:id,detailing:{where:'shop',service_area:'Tampa'}}]},/Work only in the shop has neither a service area nor a travel fee/);
    await propose('propose_service_changes',{changes:[{service_id:id,detailing:{where:'mobile',service_area:'Tampa'}}]});
    expect(card().consequences).toContain('Work at the customer can only be booked when the address ends with "Tampa", for example "12 Main Street, Tampa".');
  });
});

describe('tours',()=>{
  beforeEach(()=>start('TOURS_EXPERIENCES'));
  const twice='"Catamaran seats" (by the seat) and "Catamaran" (as a whole) look like the same boat. Booking Lumin treats them as two, '+
    'so both can be sold for the same time unless the hours of their services never overlap.';
  it('warn when one boat is sold by the seat and as a whole',async()=>{
    await propose('propose_new_units',{units:[{name:'Catamaran seats',shared:true,capacity:12},{name:'Catamaran'},{name:'Speedboat'}],ref:'boats'});
    expect(card().warnings).toEqual([twice]);
    await propose('propose_new_services',{services:[{name:'Sunset tour',kind:'shared_tour',price:'75',duration_minutes:180,unit_id:'ref:boats'},
      {name:'Charter',kind:'private_tour',price:'600',duration_minutes:180,guest_limit:8,unit_id:'ref:boats.2'}]});
    expect(card().warnings).toEqual([twice]);
    // Not again for a service that has nothing to do with that boat.
    await propose('propose_new_services',{services:[{name:'Fast ride',kind:'private_tour',price:'300',duration_minutes:60,guest_limit:4,unit_id:'ref:boats.3'}]});
    expect(card().warnings).toEqual([]);
  });
  it('warn as well when a service gets the other half of the same boat, or a boat gets the same name',async()=>{
    const seats=business.addUnit({name:'Aurora shared',kind:'vessel',mode:'pooled',capacity:12}),whole=business.addUnit({name:'Aurora private charter',kind:'vessel'}),fast=business.addUnit({name:'Swift',kind:'vessel'});
    business.addService({name:'Sunset tour',mode:'SCHEDULED_CAPACITY',capacity:12,resourceId:seats});
    const charter=business.addService({name:'Charter',mode:'EXCLUSIVE_RESOURCE_SLOT',capacity:6,resourceId:fast});
    await propose('propose_service_changes',{changes:[{service_id:charter,unit_id:whole}]});
    expect(card().warnings).toEqual([expect.stringMatching(/^"Aurora shared" \(by the seat\) and "Aurora private charter" \(as a whole\) look like the same boat/)]);
    await propose('propose_unit_changes',{changes:[{unit_id:fast,name:'Aurora'}]});
    expect(card().warnings.join(' ')).toContain('"Aurora shared" (by the seat) and "Aurora" (as a whole) look like the same boat');
  });
  it('warn when several of them share a boat, because the server only counts its places',async()=>{
    const unit_id=business.addUnit({name:'Catamaran',kind:'vessel',mode:'pooled',capacity:12}),tour={kind:'shared_tour',price:'60',duration_minutes:60,unit_id};
    await propose('propose_new_services',{services:[{...tour,name:'Snorkel trip'}]});
    expect(card().warnings).toEqual([]);
    await propose('propose_new_services',{services:[{...tour,name:'Harbour round'}]});
    expect(card().warnings).toEqual(['"Snorkel trip" and "Harbour round" share "Catamaran". Booking Lumin only counts its places, so they can be sold for the same time unless their departures never overlap.']);
    await talk.approveAll();
    const [a,b]=business.state.inventory.services;
    business.openWeekdays(a!.id,b!.id);
    allow(12);
    business.addBooking(a!.id,MONDAY,{quantity:4});
    expect(await room(b!.id)).toBe(8);
    // It is no news with another price, and nothing is shared once one of them is off.
    for(const over of [{price:'70'},{active:false}]){
      await propose('propose_service_changes',{changes:[{service_id:b!.id,...over}]});
      expect(card().warnings).toEqual([]);
    }
    // Two cleanings can share machines without any departure.
    start('HOUSEKEEPING');
    const machines=business.addUnit({name:'Steam cleaners',kind:'equipment',mode:'pooled',capacity:3});
    await propose('propose_new_services',{services:[{...clean,unit_id:machines},{...clean,name:'Deep clean',unit_id:machines}]});
    expect(card().warnings).toEqual([]);
  });
  it('and rentals charge an extra or an answer once, which has to be seen beside a price per guest or day',async()=>{
    const location_id=business.addLocation('Pier'),boat=business.addUnit({name:'Catamaran',kind:'vessel',mode:'pooled',capacity:12,locationId:location_id}),ski=business.addUnit({name:'Jet ski',kind:'other',locationId:location_id});
    const more={extras:[{name:'Dinner',price:'25'}],questions:[{text:'Lunch?',kind:'choose_one',choices:[{label:'Fish',extra_price:'10'},{label:'None'}]},{text:'Towels?',kind:'number',max:9,unit_price:'2'}]};
    await propose('propose_new_services',{services:[{name:'Tour',kind:'shared_tour',price:'75',duration_minutes:60,unit_id:boat,...more},{name:'Ride',kind:'rental',price:'40',rental:{period:'day'},unit_id:ski,...more}]});
    for(const [name,price] of [['Tour','Price: USD 75.00 per guest'],['Ride','Price: USD 40.00 per day']] as const)
      expect(rows(name)).toEqual(expect.arrayContaining([price,'Extra: Dinner: USD 25.00, once per booking','Answer: Lunch? › Fish: + USD 10.00, once per booking',
        'Answer: Lunch? › None: no extra charge','Question: Towels?: a number from 0 to 9, USD 2.00 each, once per booking, required']));
  });
  it('take the number of guests from the boat, or less if the owner wants that',async()=>{
    const boat=business.addUnit({name:'Catamaran',kind:'vessel',mode:'pooled',capacity:12}),tour={name:'Sunset tour',kind:'shared_tour',price:'75',duration_minutes:180,unit_id:boat};
    await propose('propose_new_services',{services:[tour,{...tour,name:'Small tour',guest_limit:8}]});
    expect([rows('Sunset tour'),rows('Small tour')]).toEqual([expect.arrayContaining(['Price: USD 75.00 per guest','Guests at most: 12']),expect.arrayContaining(['Guests at most: 8'])]);
    await refused('propose_new_services',{services:[{...tour,name:'Big tour',guest_limit:20}]},/"Catamaran" has 12 places, fewer than the guest limit of 20/);
  });
  it('need the right kind of unit',async()=>{
    const seats=business.addUnit({name:'Catamaran',kind:'vessel',mode:'pooled',capacity:12}),whole=business.addUnit({name:'Swift',kind:'vessel'}),category_id=business.addCategory('Boats');
    const tour={name:'Tour',price:'75',duration_minutes:60,guest_limit:6};
    await refused('propose_new_services',{services:[{...tour,kind:'shared_tour',unit_id:whole}]},/"Swift" takes one booking at a time\. A shared tour needs a unit that is sold by the seat/);
    await refused('propose_new_services',{services:[{...tour,kind:'private_tour',unit_id:seats}]},/"Catamaran" is shared by several bookings\. A private tour needs a unit that takes one booking at a time/);
    await refused('propose_new_services',{services:[{...tour,kind:'shared_tour',category_id}]},/A shared tour needs one unit that is sold by the seat, for example a boat, and not a category/);
    await refused('propose_new_services',{services:[tour]},/Say what kind of service "Tour" is: shared_tour/);
    const location_id=business.addLocation('Pier');
    await refused('propose_new_services',{services:[{...tour,kind:'private_tour',unit_id:whole,location_id}]},/"Swift" is at no location, and the service is at Pier\. Both have to be at the same one/);
    unit('Catamaran').locationId=location_id;
    await refused('propose_new_services',{services:[{name:'Boat rental',kind:'rental',price:'75',rental:{period:'day'},unit_id:seats}]},
      /"Catamaran" is shared by several bookings\. A rental needs a unit that takes one booking at a time/);
  });
  it('can move to another pier, in three steps that are prepared together',async()=>{
    const [pier,beach]=[business.addLocation('Pier'),business.addLocation('Beach')],boat=business.addUnit({name:'Catamaran',kind:'vessel',mode:'pooled',capacity:12,locationId:pier});
    const service_id=business.addService({name:'Sunset tour',mode:'SCHEDULED_CAPACITY',capacity:12,resourceId:boat,locationId:pier});
    await refused('propose_unit_changes',{changes:[{unit_id:boat,location_id:beach}]},
      /while it is used by "Sunset tour"\. First switch that off and take the unit out of it, then change the unit, and then put it back/);
    await propose('propose_service_changes',{changes:[{service_id,active:false,unit_id:null}]});
    await propose('propose_unit_changes',{changes:[{unit_id:boat,location_id:beach}]});
    await propose('propose_service_changes',{changes:[{service_id,active:true,unit_id:boat,location_id:beach}]});
    await talk.approveAll();
    expect(service('Sunset tour')).toMatchObject({active:true,resourceId:boat,locationId:beach});
  });
  it('can have an outline of a combined trip, which is never booked',async()=>{
    await propose('propose_new_services',{services:[{name:'Island day',kind:'combined_outline',description:'Snorkelling and lunch'}]});
    expect(rows()).toEqual(['Name: Island day','Type: Outline of a combined trip','Description: Snorkelling and lunch','Status: switched off']);
    expect(card().consequences).toContain('"Island day" is only an outline for yourself. Customers neither see it nor book it.');
    await refused('propose_new_services',{services:[{name:'Reef day',kind:'combined_outline',price:'50'}]},/An outline of a combined trip has only a name and a description/);
  });
});

describe('rentals',()=>{
  beforeEach(()=>start('EQUIPMENT_RENTAL'));
  it.each([['hour',60],['per day',1440],['a week',10080],['30 minutes',30],['4 hours',240],['30 days',43200],[' Per  30 Minutes ',30]])('have a price per %s',async(period,minutes)=>{
    const locationId=business.addLocation(),unit_id=business.addUnit({name:'Drill',kind:'equipment',locationId});
    await propose('propose_new_services',{services:[{name:'Drill rental',price:'10',rental:{period,maximum:1},unit_id}]});
    await talk.approveAll();
    expect(service('Drill rental')).toMatchObject({active:true,durationMinutes:minutes,locationId,rental:{periodMinutes:minutes,maxPeriods:1}});
  });
  it('say what the longest rental is if the owner did not',async()=>{
    for(const [period,longest] of [['hour','1 day'],['day','30 days'],['week','28 days']])await propose('propose_new_services',{services:[{name:'Per '+period,price:'10',rental:{period}}]})
      .then(()=>{expect(card().consequences).toContain('You gave no longest rental for "Per '+period+'", so it is '+longest+'.');expect(rows()).toContain('Longest rental: '+longest);});
    await propose('propose_new_services',{services:[{name:'Sixty days',price:'10',rental:{period:'day',minimum:60}}]});
    expect(rows()).toEqual(expect.arrayContaining(['Shortest rental: 60 days','Longest rental: 60 days']));
  });
  it('cannot be longer than a year, or for a month without a length',async()=>{
    await refused('propose_new_services',{services:[{name:'Crane',price:'10',rental:{period:'day',maximum:366}}]},/Nothing can be rented for more than 365 days at once/);
    await refused('propose_new_services',{services:[{name:'Crane',price:'10',rental:{period:'month'}}]},/"month" is not one\. A month has no fixed length, so use "30 days"/);
    await refused('propose_new_services',{services:[{name:'Crane',price:'10',rental:{period:'day',minimum:5,maximum:3}}]},/The shortest rental is longer than the longest/);
    // The same for one that is there already. One from the Portal can be longer, and then the rest of it can still change.
    const service_id=business.addService({name:'Crane',...daily,active:false});
    for(const rental of [{maximum:366},{period:'week',maximum:53}])await refused('propose_service_changes',{changes:[{service_id,rental}]},/more than 365 days at once\. Give "Crane" a lower maximum/);
    service('Crane').rental!.maxPeriods=500;
    await propose('propose_service_changes',{changes:[{service_id,rental:{deposit:'50'}}]});
    expect(rows()).toEqual(['Deposit: USD 50.00, paid on top when booking, and you pay it back']);
  });
  it('have a limit for the number of periods too, which is said as a length of time',async()=>{
    const service_id=business.addService({name:'Crane',...daily,rental:{...daily.rental,maxPeriods:300},active:false});
    for(const limit of ['minimum','maximum']){
      const rental={period:'30 minutes',[limit]:10001},most=(name:string)=>new RegExp('With a price for 30 minutes nothing can be rented for more than 208 days 8 hours at once\\. Give "'+name+'" a lower '+limit);
      await refused('propose_new_services',{services:[{name:'Digger',price:'10',rental}]},most('Digger'));
      await refused('propose_service_changes',{changes:[{service_id,rental}]},most('Crane'));
    }
    await propose('propose_service_changes',{changes:[{service_id,price:'4',rental:{period:'30 minutes'}}]});
    expect(rows()).toContain('Longest rental: 300 days -> 208 days 8 hours');
  });
  it('need a new price with a new period, also when the owner wants the same number',async()=>{
    const service_id=business.addService({name:'Crane',...daily,price:9000,active:false}),change=(rental:object,price?:string)=>({changes:[{service_id,rental,...(price?{price}:{})}]});
    await refused('propose_service_changes',change({period:'week'}),/^Something is still missing: "Crane" needs price \(for 7 days, because "Crane" costs USD 90\.00 for 1 day\)\. Ask the owner for all of it at once, and do not invent it\.$/);
    await propose('propose_service_changes',change({period:'week'},'90'));
    expect(rows()).toContain('Price: USD 90.00 per day -> USD 90.00 per week');
    talk.reject(1);
    // The same length in other words, or another longest rental, is no new period.
    for(const rental of [{period:'24 hours',maximum:9},{maximum:8}])await propose('propose_service_changes',change(rental));
    business.addService({name:'Free ladder',...daily,price:0,active:false});
    await propose('propose_service_changes',{changes:[{service_id:service('Free ladder').id,rental:{period:'week'}}]});
  });
  it('say that one can follow right after the other, unless there is a time between two of them',async()=>{
    const locationId=business.addLocation(),tent=(turnaroundMinutes:number)=>business.addUnit({name:'Tent',kind:'equipment',locationId,turnaroundMinutes}),rental={price:'10',rental:{period:'day',maximum:9}};
    await propose('propose_new_services',{services:[{...rental,name:'Tight',unit_id:tent(0)},{...rental,name:'With a unit that is cleaned',unit_id:tent(60)},{...rental,name:'With an hour between',unit_id:tent(0),turnaround_minutes:60}]});
    expect(card().consequences.filter(line=>/between/.test(line))).toEqual(['There is no time between two rentals of "Tight", so the next one can begin as soon as one ends.']);
  });
  it('move with their units when they get others',async()=>{
    const [a,b]=[business.addLocation('Yard'),business.addLocation('Depot')],first=business.addUnit({name:'Drill 1',kind:'equipment',locationId:a}),second=business.addUnit({name:'Drill 2',kind:'equipment',locationId:b});
    const service_id=business.addService({name:'Drill rental',...daily,locationId:a,resourceId:first});
    await propose('propose_service_changes',{changes:[{service_id,unit_id:second}]});
    expect(rows()).toEqual(['Location: Yard -> Depot','Uses: Drill 1 -> Drill 2']);
    const category_id=business.addCategory('Drills');
    business.addUnit({name:'Drill 3',kind:'equipment',locationId:b,categoryId:category_id});
    await propose('propose_service_changes',{changes:[{service_id,category_id}]});
    expect(rows()).toEqual(['Uses: Drill 2 -> gone','Uses one of: Drills']);
    talk.reject(2);talk.reject(1);
    await refused('propose_service_changes',{changes:[{service_id,unit_id:second,location_id:a}]},/"Drill 2" is at Depot, and the service is at Yard\. Both have to be at the same one/);
    await propose('propose_service_changes',{changes:[{service_id,rental:{period:'week',maximum:4,deposit:'50'},price:'60'}]});
    expect(rows()).toEqual(['Price: USD 120.00 per day -> USD 60.00 per week','Shortest rental: 1 day -> 7 days','Longest rental: 30 days -> 28 days',
      'Deposit: USD 50.00, paid on top when booking, and you pay it back']);
  });
  const day='USD 120.00 per day -> USD 120.00 per ';
  it.each([
    [1,30,'hour',['Price: '+day+'hour','Shortest rental: 1 day -> 1 hour'],null],[3,30,'hour',['Price: '+day+'hour'],null],
    [1,30,'week',['Price: '+day+'week','Shortest rental: 1 day -> 7 days','Longest rental: 30 days -> 28 days'],'28 days'],
    [3,10,'30 days',['Price: '+day+'30 days','Shortest rental: 3 days -> 30 days','Longest rental: 10 days -> 30 days'],'30 days'],
    [1,500,'hour',['Price: '+day+'hour','Shortest rental: 1 day -> 1 hour','Longest rental: 500 days -> 365 days'],'365 days'],
  ] as const)('of %i to %i days keep their length as time with a price per %s',async(minPeriods,maxPeriods,period,expected,longest)=>{
    const service_id=business.addService({name:'Drill',...daily,rental:{...daily.rental,minPeriods,maxPeriods},active:false});
    await propose('propose_service_changes',{changes:[{service_id,price:'120',rental:{period}}]});
    expect(rows()).toEqual(expected);
    // What the owner did not ask for is said, not only shown.
    expect(card().consequences.filter(line=>/longest rental/.test(line))).toEqual(longest?['You gave no new longest rental for "Drill", so it is '+longest+' now.']:[]);
    await talk.approveAll();
  });
});

// ---- What cannot be saved -------------------------------------------------------

describe('a new service that the server would refuse',()=>{
  const extras=(count:number)=>Array.from({length:count},(_,n)=>({name:'Extra '+n,price:'1'})),ask=(over:object)=>({questions:[{text:'Pets?',kind:'choose_one',choices:[{label:'Yes'}],...over}]});
  const detail=(over:object)=>({detailing:{where:'shop',...over}});
  const CASES:[why:RegExp,over:object,type?:BusinessType][]=[
    [/the price of "Standard clean" as a plain amount in USD such as "49\.50"\. "\$120" is not one/,{price:'$120'}],
    [/plain amount in USD/,{price:'-5'}],[/plain amount in USD/,{price:'1.005'}],[/plain amount in USD/,{extras:[{name:'Wax',price:'free'}]}],
    [/tax as a percentage from 0 to 100/,{tax_percent:'101'}],[/tax as a percentage from 0 to 100/,{tax_percent:'7%'}],
    [/"8\.875" is not one\. Only two decimals can be saved, so with more of them let the owner choose the next lower or higher one/,{tax_percent:'8.875'}],
    [/No amount in Booking Lumin can be above USD 10,000,000\.00, so the price of "Standard clean" has to be lower/,{price:'10000000.01'}],
    [/can be above USD 10,000,000\.00, so the price of "Wax" has to be lower/,{extras:[{name:'Wax',price:'2500000000'}]}],
    [/Two extras have the same name/,{extras:[{name:'Wax',price:'1'},{name:'wax ',price:'2'}]}],
    [/Two questions are the same/,{questions:[{text:'Rooms?',kind:'number'},{text:'rooms?',kind:'number'}]}],
    [/Two answers to one question are the same/,ask({choices:[{label:'Yes'},{label:'YES'}]})],
    [/A question with answers to choose from needs at least one/,ask({choices:[]})],[/A question with answers to choose from needs at least one/,ask({unit_price:'5'})],
    [/A question for a number has no answers to choose from/,ask({kind:'number'})],[/lowest number cannot be above the highest/,{questions:[{text:'Rooms?',kind:'number',min:5,max:2}]}],
    [/The duration has to be between 5 minutes and 24 hours/,{duration_minutes:4}],[/The duration has to be between 5 minutes and 24 hours/,{duration_minutes:1441}],
    [/Only tours have a guest limit/,{guest_limit:4}],[/Only rentals and private tours have a time between bookings of their own/,{turnaround_minutes:30}],
    [/The location does not exist or is closed/,{location_id:NOBODY}],[/The category does not exist or is switched off/,{category_id:NOBODY}],[/The unit it should use does not exist/,{unit_id:NOBODY}],
    [/A service uses either one unit or one category, not both/,{unit_id:NOBODY,category_id:NOBODY}],[/name: Too big: .*100 characters/,{name:'x'.repeat(101)}],
    [/Two questions or answers could not be told apart/,{questions:[{text:'A › B',kind:'choose_one',choices:[{label:'C'}]},{text:'A',kind:'choose_one',choices:[{label:'B › C'}]}]}],
    [/Leave out `kind`.*Only a tours business/,{kind:'shared_tour'}],[/Leave out `rental`/,{rental:{period:'day'}}],[/Leave out `detailing`.*only for car detailing/,detail({})],
    [/A detailing package can have at most 5 extras/,{...detail({}),extras:extras(6)},'AUTO_DETAILING'],
    [/Work only in the shop has neither a service area nor a travel fee/,detail({travel_fee:'10'}),'AUTO_DETAILING'],
    [/Two vehicle types have the same name/,detail({vehicle_types:[{name:'SUV',price_percent:'100'},{name:'suv',price_percent:'120'}]}),'AUTO_DETAILING'],
    [/percent of the whole price such as "100" or "125"\. "1\.25x" is not one/,detail({vehicle_types:[{name:'SUV',price_percent:'1.25x'}]}),'AUTO_DETAILING'],
  ];
  it.each(CASES)('%s',async(why,over,type='HOUSEKEEPING')=>{
    start(type);
    const jobs='unit_id' in over||'category_id' in over?{}:{jobs_at_the_same_time:1};
    await refused('propose_new_services',{services:[{...clean,...over}],...jobs},why);
    expect(talk.proposals).toEqual([]);
  });
  it('explains a price of zero before anybody tries to pay it',async()=>{
    await propose('propose_new_services',{services:[{...clean,price:'0'}],jobs_at_the_same_time:1});
    expect(card().warnings).toEqual(['"Standard clean" costs nothing. A booking with a total of 0 cannot be completed online.']);
    start('EVENT_RENTAL');
    // A deposit is a payment too.
    await propose('propose_new_services',{services:[{name:'Free',price:'0',rental:{period:'day'}},{name:'Only a deposit',price:'0',rental:{period:'day',deposit:'50'}}]});
    expect(card().warnings).toEqual(['"Free" costs nothing. A booking with a total of 0 cannot be completed online.']);
  });
  it.each([[{questions:[{text:'Size?',kind:'choose_one',choices:[{label:'S',extra_price:'90'},{label:'L',extra_price:'150'}]}]},false],[{questions:[{text:'Rooms?',kind:'number',min:1,unit_price:'30'}]},false],
    [{detailing:{where:'mobile',service_area:'Miami',travel_fee:'25'}},false],[{questions:[{text:'Size?',kind:'choose_one',choices:[{label:'S'},{label:'L',extra_price:'150'}]}]},true],
    [{questions:[{text:'Rooms?',kind:'number',unit_price:'30'}]},true],[{questions:[{text:'Size?',kind:'choose_one',required:false,choices:[{label:'S',extra_price:'90'}]}]},true],
    [{detailing:{where:'both',service_area:'Miami',travel_fee:'25'}},true],[{extras:[{name:'Wax',price:'20'}]},true]])(
    'knows whether everybody pays something although the price is zero: %j',async(over,free)=>{
      start('AUTO_DETAILING');
      await propose('propose_new_services',{services:[{...clean,price:'0',...over}],jobs_at_the_same_time:1});
      expect(card().warnings.length).toBe(free?1:0);
    });
});

describe('a service that is there already',()=>{
  const twice='Leave these out and propose the others\\. To change one that is there use propose_service_changes with its id';
  it('is not added a second time, whether it is switched off, waits, is written a little differently or is twice in one list',async()=>{
    const id=business.addService({name:'Standard clean',active:false});
    await refused('propose_new_services',{services:[clean,{...clean,name:'Windows'},{...clean,name:'windows'},{...clean,name:'Standard cleaning'}],jobs_at_the_same_time:1},
      new RegExp('^"Standard clean" is already there with the id '+id+', switched off: USD 120\\.00, 2 hours\\. "Windows" and "windows" are the same\\. '+
        '"Standard cleaning" looks like "Standard clean", which is already there with the id '+id+', switched off: USD 120\\.00, 2 hours\\. '+twice));
    expect(talk.proposals).toEqual([]);
    await propose('propose_new_services',{services:[{...clean,name:'Windows'}],jobs_at_the_same_time:1,ref:'windows'});
    await refused('propose_new_services',{services:[{...clean,name:'WINDOWS'}]},/^"WINDOWS" already waits in proposal #1: USD 120\.00, 2 hours\..* to correct one that waits propose it again with the same ref/);
    // The same proposal with another price is a correction and no second service.
    expect(await propose('propose_new_services',{services:[{...clean,name:'Windows',price:'90'}],jobs_at_the_same_time:1,ref:'windows'})).toMatchObject({replaces:1});
    await talk.approveAll();
    expect(business.state.inventory.services.map(item=>[item.name,item.price])).toEqual([['Standard clean',12000],['Windows',9000]]);
  });
  it('says what it is in the words of a rental or an outline',async()=>{
    start('TOURS_EXPERIENCES');
    business.addService({name:'Kayak',...daily,active:false});
    business.addService({name:'Island day',mode:'RESERVATION_GROUP',durationMinutes:0,price:0,active:false});
    await refused('propose_new_services',{services:[{name:'Kayaks',kind:'rental',price:'30',rental:{period:'day'}},{name:'Island day',kind:'combined_outline'}]},
      /"Kayaks" looks like "Kayak", which is already there with the id \S+, switched off: USD 120\.00 per day\. "Island day" is already there with the id \S+, switched off: an outline of a combined trip\./);
  });
  it('can have a second one when the owner wants that, and the card says so',async()=>{
    business.addService({name:'Standard clean'});
    const wanted={...clean,same_name_on_purpose:true};
    await propose('propose_new_services',{services:[wanted,{...wanted,name:'Windows'},{...wanted,name:'windows'}],jobs_at_the_same_time:1});
    expect(card().warnings).toEqual(expect.arrayContaining(['There is already a service called "Standard clean".','Two of these are called "windows".']));
    await propose('propose_new_services',{services:[{...wanted,name:'Window'}]});
    expect(card().warnings).toEqual(expect.arrayContaining(['There is already a service called "Windows" in proposal #1, which waits for you.']));
    await talk.approveAll();
    expect(business.state.inventory.services.map(item=>item.name)).toEqual(['Standard clean','Standard clean','Windows','windows','Window']);
  });
  it('is not added when somebody has done it by hand while the card waited',async()=>{
    await propose('propose_new_services',{services:[clean],jobs_at_the_same_time:1});
    business.addService({name:'Standard Cleaning'});
    expect(await talk.approve(1)).toMatchObject({outcome:'stale',message:'There is a service like this now that was not there when the proposal was written.'});
    await propose('propose_new_units',{units:[{name:'Pressure washer',type:'equipment'}]});
    business.addUnit({name:'pressure washer',kind:'equipment'});
    expect(await talk.approve(2)).toMatchObject({outcome:'stale',message:'There is a unit like this now that was not there when the proposal was written.'});
    expect([business.state.inventory.services.length,business.state.inventory.resources.length]).toEqual([1,1]);
  });
  it('does not mean another car of the same model, or a card from before this was counted',async()=>{
    start('VEHICLE_RENTAL');
    const locationId=business.addLocation(),fleet=(plate:string)=>({name:'Kia Rio',make:'Kia',model:'Rio',year:2024,plate,location_id:locationId});
    await propose('propose_new_units',{units:[fleet('A-1')]});
    business.addUnit({name:'Kia Rio',kind:'vehicle',vehicle:car('A-2'),locationId});
    expect(await talk.approve(1)).toMatchObject({outcome:'applied'});
    await propose('propose_new_services',{services:[{name:'Compact',price:'50',rental:{period:'day'}}]});
    const step=talk.proposals.at(-1)!.steps[0]!;
    expect(step.facts).toMatchObject({twins:0});
    delete (step.facts as {twins?:number}).twins;
    business.addService({name:'Compact',...daily,active:false});
    expect(await talk.approve(2)).toMatchObject({outcome:'applied'});
  });
});

describe('a copy of a service',()=>{
  const extras={addons:[{id:'oven',name:'Oven',price:2500}],questions:[{id:'pets',prompt:'Pets?',kind:'single_choice' as const,required:true,
    choices:[{id:'yes',label:'Yes',priceDelta:1500},{id:'no',label:'No',priceDelta:0}],unitPrice:0,minQty:0,maxQty:1}]};
  it('has everything the other one has, except for what the owner wants different',async()=>{
    const team=business.addUnit({name:'Our team',mode:'pooled',capacity:2}),copy_of=business.addService({resourceId:team,description:'Two people',taxRateBp:725,...extras}),before=structuredClone(service('Standard clean'));
    await propose('propose_new_services',{services:[{name:'Standard clean XL',copy_of,price:'180',duration_minutes:240}]});
    expect(card()).toMatchObject({title:'Add the service "Standard clean XL" as a copy',warnings:[]});
    expect(card().consequences).toContain('"Standard clean XL" is a copy of "Standard clean". "Standard clean" stays as it is.');
    expect(rows()).toEqual(expect.arrayContaining(['Price: USD 180.00','Duration: 4 hours','Tax added on top: 7.25%','Extra: Oven: USD 25.00','Answer: Pets? › Yes: + USD 15.00','Uses: Our team','Status: switched on']));
    await talk.approveAll();
    const {id,...copy}=service('Standard clean XL'),{id:old,...source}=before;
    expect(id).not.toBe(old);
    expect(copy).toEqual({...source,name:'Standard clean XL',price:18000,durationMinutes:240});
    expect(service('Standard clean')).toEqual(before);
  });
  it('says that the hours, the rules and the form come separately',async()=>{
    const copy_of=business.addService();
    business.addUnit({name:'Our team',mode:'pooled'});
    expect((await propose('propose_new_services',{services:[{name:'Evening clean',copy_of}]})).next)
      .toContain('The hours, booking rules, form and pictures of "Standard clean" do not come along');
    start('TOURS_EXPERIENCES');
    const tour=business.addService({name:'Sunset tour',mode:'SCHEDULED_CAPACITY',capacity:12,resourceId:business.addUnit({name:'Swift',kind:'vessel',mode:'pooled',capacity:12})});
    expect((await propose('propose_new_services',{services:[{name:'Morning tour',copy_of:tour}]})).next)
      .toContain('The hours, package dates, booking rules, form and pictures of "Sunset tour" do not come along');
  });
  it('or a change of several rentals asks for every price that is missing at once',async()=>{
    start('EQUIPMENT_RENTAL');
    const locationId=business.addLocation(),resourceId=business.addUnit({name:'Kayak',kind:'equipment',locationId}),rental=(name:string,price:number)=>business.addService({name,...daily,price,resourceId,locationId});
    const [drill,saw,lamp]=[rental('Drill rental',4000),rental('Saw rental',3000),rental('Lamp rental',0)];
    await refused('propose_service_changes',{changes:[{service_id:drill,rental:{period:'week'}},{service_id:lamp,rental:{period:'week'}},{service_id:saw,rental:{period:'week'}}]},
      /^Something is still missing: "Drill rental" needs price \(for 7 days, because "Drill rental" costs USD 40\.00 for 1 day\); "Saw rental" needs price \(for 7 days, because "Saw rental" costs USD 30\.00 for 1 day\)\. Ask the owner for all of it at once/);
    // The price can also stand in an entry of its own.
    await propose('propose_service_changes',{changes:[{service_id:drill,price:'150'},{service_id:drill,rental:{period:'week'}}]});
  });
  it('of a rental keeps its terms, and takes the place of another unit',async()=>{
    start('EQUIPMENT_RENTAL');
    const [yard,shop]=[business.addLocation('Yard'),business.addLocation('Shop')],drill=business.addUnit({name:'Drill',kind:'equipment',locationId:yard}),saw=business.addUnit({name:'Saw',kind:'equipment',locationId:shop});
    const copy_of=business.addService({name:'Drill rental',...daily,rental:{...daily.rental,maxPeriods:9,depositAmount:5000},resourceId:drill,locationId:yard,turnaroundMinutes:30});
    await propose('propose_new_services',{services:[{name:'Saw rental',copy_of,unit_id:saw}]});
    await talk.approveAll();
    expect(service('Saw rental')).toMatchObject({active:true,mode:'DATE_RANGE_RESOURCE',rental:{periodMinutes:1440,maxPeriods:9,depositAmount:5000},resourceId:saw,locationId:shop,turnaroundMinutes:30});
    // Another period keeps the lengths, as in a change, but what a day costs says nothing about a week.
    await refused('propose_new_services',{services:[{name:'Weekly drill',copy_of,rental:{period:'week'}}]},/^Something is still missing: "Weekly drill" needs price \(for 7 days, because "Drill rental" costs USD [\d.]+ for 1 day\)\. Ask the owner/);
    await propose('propose_new_services',{services:[{name:'Weekly drill',copy_of,price:'60',rental:{period:'week',deposit:'80'}}]});
    expect(rows()).toEqual(expect.arrayContaining(['Price: USD 60.00 per week','Longest rental: 7 days','Deposit: USD 80.00, paid on top when booking, and you pay it back']));
    await propose('propose_new_services',{services:[{name:'Longer drill',copy_of,rental:{period:'day',maximum:20}}]});
    for(const over of [{duration_minutes:60},{kind:'rental'},{detailing:{where:'shop'}}])await refused('propose_new_services',{services:[{name:'Sander rental',copy_of,...over}]},
      /^"Sander rental" is sold the same way as "Drill rental"\. Leave out kind, and rental, detailing and duration_minutes unless "Drill rental" has them\.$/);
  });
  it('adds the extras, questions and vehicle types that are given, and one with a known name takes its place',async()=>{
    start('AUTO_DETAILING');
    const team=business.addUnit({name:'Our team',mode:'pooled'}),copy_of=business.addService({name:'Full detail',mode:'CONFIGURABLE_PACKAGE',resourceId:team,...extras,
      detailing:{serviceMode:'Mobile',serviceArea:'Miami, FL',mobileSurcharge:2500,vehicles:[{id:'sedan',label:'Sedan',multiplierBp:10000},{id:'suv',label:'SUV',multiplierBp:12500}]}});
    await propose('propose_new_services',{services:[{name:'Full detail Tampa',copy_of,extras:[{name:'oven',price:'30'},{name:'Wax',price:'20'}],
      questions:[{text:'Pets?',kind:'choose_one',choices:[{label:'Yes',extra_price:'5'},{label:'No'}]}],detailing:{where:'mobile',service_area:'Tampa, FL',vehicle_types:[{name:'SUV',price_percent:'130'},{name:'Van',price_percent:'150'}]}}]});
    await talk.approveAll();
    expect(service('Full detail Tampa')).toMatchObject({addons:[{id:'oven',name:'oven',price:3000},{id:'wax',name:'Wax',price:2000}],questions:[{id:'pets',choices:[{id:'yes',priceDelta:500},{id:'no',priceDelta:0}]}],
      detailing:{serviceMode:'Mobile',serviceArea:'Tampa, FL',mobileSurcharge:2500,vehicles:[{id:'sedan',multiplierBp:10000},{id:'suv',multiplierBp:13000},{id:'van',multiplierBp:15000}]}});
    expect(service('Full detail')).toMatchObject({addons:[{id:'oven',price:2500}],detailing:{serviceArea:'Miami, FL',vehicles:[{id:'sedan'},{id:'suv',multiplierBp:12500}]}});
  });
  it('needs another name, stays off like the other one, and can be of one that waits',async()=>{
    await propose('propose_new_services',{services:[clean],jobs_at_the_same_time:1,ref:'clean'});
    await refused('propose_new_services',{services:[{name:'Standard clean',copy_of:'ref:clean'}]},/^"Standard clean" already waits in proposal #1/);
    await propose('propose_new_services',{services:[{name:'Weekend clean',copy_of:'ref:clean',price:'150'}]});
    const copy_of=business.addService({name:'Old clean',active:false,resourceId:business.addUnit({name:'Van',mode:'pooled'})});
    await propose('propose_new_services',{services:[{name:'New clean',copy_of}]});
    expect(rows()).toContain('Status: switched off');
    await refused('propose_new_services',{services:[{name:'Spring clean',copy_of:NOBODY}]},/There is no service with the id/);
    await talk.approveAll();
    expect(service('Weekend clean')).toMatchObject({price:15000,durationMinutes:120,categoryId:service('Standard clean').categoryId,active:true});
  });
});

// ---- Changing services ------------------------------------------------------------

describe('a change to a service',()=>{
  let id:string;
  beforeEach(()=>{
    id=business.addService({addons:[{id:'oven',name:'Oven',price:2500},{id:'fridge',name:'Fridge',price:1500}],questions:[
      {id:'pets',prompt:'Pets?',kind:'single_choice',required:true,choices:[{id:'yes',label:'Yes',priceDelta:1000},{id:'no',label:'No',priceDelta:0}],unitPrice:0,minQty:0,maxQty:1},
      {id:'rooms',prompt:'Rooms?',kind:'quantity',required:true,choices:[],unitPrice:1500,minQty:1,maxQty:8}]});
  });
  const change=(over:object)=>({changes:[{service_id:id,...over}]});
  const ONE:[over:object,rows:string[],title?:string][]=[
    [{price:'130'},['Price: USD 120.00 -> USD 130.00'],'Change the price of "Standard clean"'],
    [{name:'Basic clean'},['Name: Standard clean -> Basic clean'],'Rename "Standard clean" to "Basic clean"'],
    [{active:false},['Status: switched on -> switched off'],'Switch off "Standard clean"'],
    [{tax_percent:'7',description:'With products'},['Description: With products','Tax added on top: none -> 7%']],
    [{duration_minutes:90},['Duration: 2 hours -> 1 hour 30 minutes']],
    [{add_extras:[{name:'Windows',price:'30'}]},['Extra: Windows: USD 30.00']],
    [{remove_extras:['oven']},['Extra: Oven: USD 25.00 -> gone']],
    [{change_extras:[{name:'fridge',price:'20'}]},['Extra: Fridge: USD 15.00 -> USD 20.00']],
    [{remove_extras:['Oven'],add_extras:[{name:'Oven',price:'30'}]},['Extra: Oven: USD 25.00 -> USD 30.00','Order of extras: Oven › Fridge -> Fridge › Oven']],
    // Nothing but another place in the list.
    [{remove_extras:['Oven'],add_extras:[{name:'Oven',price:'25'}]},['Order of extras: Oven › Fridge -> Fridge › Oven']],
    [{remove_questions:['Pets?'],add_questions:[{text:'Pets?',kind:'choose_one',choices:[{label:'Yes',extra_price:'10'},{label:'No'}]}]},['Order of questions: Pets? › Rooms? -> Rooms? › Pets?']],
    [{change_questions:[{text:'Pets?',remove_choices:['Yes'],add_choices:[{label:'Yes',extra_price:'10'}]}]},['Order of answers: Pets?: Yes › No -> No › Yes']],
    // What is named twice counts as a whole, and what goes is not changed any more.
    [{change_extras:[{name:'Oven',price:'30'},{name:'Oven',new_name:'Stove'}]},['Extra: Stove: USD 30.00','Extra: Oven: USD 25.00 -> gone']],
    [{change_questions:[{text:'Rooms?',required:false}],remove_questions:['Rooms?']},['Question: Rooms?: a number from 1 to 8, USD 15.00 each, required -> gone']],
    [{change_extras:[{name:'Fridge',new_name:'Inside the fridge'}]},['Extra: Inside the fridge: USD 15.00','Extra: Fridge: USD 15.00 -> gone']],
    [{add_questions:[{text:'Parking?',kind:'choose_one',choices:[{label:'Street'}]}]},['Question: Parking?: one answer, required','Answer: Parking? › Street: no extra charge']],
    [{remove_questions:['Rooms?']},['Question: Rooms?: a number from 1 to 8, USD 15.00 each, required -> gone']],
    [{change_questions:[{text:'Rooms?',unit_price:'20',max:10,required:false}]},
      ['Question: Rooms?: a number from 1 to 8, USD 15.00 each, required -> a number from 1 to 10, USD 20.00 each, optional']],
    [{change_questions:[{text:'Pets?',kind:'choose_several',add_choices:[{label:'A bird',extra_price:'5'}],change_choices:[{label:'Yes',new_label:'A dog',extra_price:'12'}],remove_choices:['No']}]},
      ['Question: Pets?: one answer, required -> several answers possible, required','Answer: Pets? › A dog: + USD 12.00','Answer: Pets? › A bird: + USD 5.00',
        'Answer: Pets? › Yes: + USD 10.00 -> gone','Answer: Pets? › No: no extra charge -> gone']],
  ];
  it.each(ONE)('shows only what changes: %j',async(over,expected,title='Change "Standard clean"')=>{
    const before=structuredClone(business.state.inventory.services[0]!);
    await propose('propose_service_changes',change(over));
    expect(rows()).toEqual(expected);
    expect(card()).toMatchObject({title,risk:'low',warnings:[]});
    await talk.approveAll();
    // Whatever was not named is as it was.
    const after=business.state.inventory.services[0]!,named=Object.keys(over).map(key=>({tax_percent:'taxRateBp',duration_minutes:'durationMinutes'})[key]??key.replace(/^.*extras$/,'addons').replace(/^.*questions$/,'questions'));
    expect(Object.fromEntries(Object.entries(after).filter(([key])=>!named.includes(key)))).toEqual(Object.fromEntries(Object.entries(before).filter(([key])=>!named.includes(key))));
    expect(after).not.toEqual(before);
  });
  it('keeps the inner names, so that earlier bookings still find their extras and answers',async()=>{
    await propose('propose_service_changes',change({change_extras:[{name:'Oven',new_name:'Inside the oven'}],change_questions:[{text:'Pets?',new_text:'Any animals?',change_choices:[{label:'Yes',new_label:'Yes, some'}]}]}));
    await talk.approveAll();
    expect(service('Standard clean')).toMatchObject({addons:[{id:'oven',name:'Inside the oven',price:2500},{id:'fridge'}],
      questions:[{id:'pets',prompt:'Any animals?',choices:[{id:'yes',label:'Yes, some',priceDelta:1000},{id:'no'}]},{id:'rooms'}]});
  });
  it('that only puts something in another place says so on the receipt too, and it stays the same thing',async()=>{
    await propose('propose_service_changes',change({remove_extras:['Oven'],add_extras:[{name:'Oven',price:'25'}]}));
    expect((await talk.approve(1)).message).toBe('Changed "Standard clean". Order of extras: Fridge › Oven.');
    await propose('propose_service_changes',change({change_questions:[{text:'Pets?',remove_choices:['Yes'],add_choices:[{label:'Yes',extra_price:'10'}]}]}));
    expect((await talk.approve(2)).message).toBe('Changed "Standard clean". Order of answers: Pets?: No › Yes.');
    expect(service('Standard clean')).toMatchObject({addons:[{id:'fridge'},{id:'oven'}],questions:[{id:'pets',choices:[{id:'no'},{id:'yes'}]},{id:'rooms'}]});
  });
  const WRONG:[why:RegExp,over:object][]=[
    [/"Standard clean" already is like this, so nothing would change/,{price:'120.00',name:'Standard clean',active:true}],
    [/nothing would change/,{}],[/nothing would change/,{change_extras:[{name:'Oven',price:'25'}]}],
    [/nothing would change/,{remove_extras:['Fridge'],add_extras:[{name:'Fridge',price:'15'}]}],
    [/There is no extra "Garage"\. There is: "Oven", "Fridge"\./,{remove_extras:['Garage']}],
    [/There is no question "Floors\?"\. There is: "Pets\?", "Rooms\?"\./,{change_questions:[{text:'Floors?',required:false}]}],
    [/There is no answer "Maybe"\. There is: "Yes", "No"\./,{change_questions:[{text:'Pets?',remove_choices:['Maybe']}]}],
    [/"Oven" is already there\. Change this extra instead of adding it/,{add_extras:[{name:'oven',price:'30'}]}],
    [/Two extras have the same name/,{change_extras:[{name:'Oven',new_name:'Fridge'}]}],
    [/needs at least one/,{change_questions:[{text:'Pets?',remove_choices:['Yes','No']}]}],
    [/A question with answers to choose from .* has no lowest or highest number and no price per unit/,{change_questions:[{text:'Pets?',unit_price:'5'}]}],
    [/Give unit_id or category_id for "Standard clean", not both/,{unit_id:NOBODY,category_id:NOBODY}],
    [/"Standard clean" is not a rental\. What it is cannot be changed: add a new service/,{rental:{maximum:3}}],
    [/simple appointment without vehicle types and service area\. That cannot be changed: add a new service/,{detailing:{where:'mobile'}}],
    [/Only tours have a guest limit/,{guest_limit:5}],
  ];
  it.each(WRONG)('is refused: %s',async(why,over)=>refused('propose_service_changes',change(over),why));
  it('is refused for a service that does not exist, and for the outline of a trip',async()=>{
    await refused('propose_service_changes',{changes:[{service_id:NOBODY,price:'1'}]},/There is no service with the id .*get_catalog/);
    await refused('propose_service_changes',{changes:[{service_id:'Standard clean',price:'1'}]},/service_id: Use an id from a look-up, or the ref of a waiting proposal/);
    start('TOURS_EXPERIENCES');
    const outline=business.addService({name:'Island day',mode:'RESERVATION_GROUP',active:false,price:0,durationMinutes:0});
    await refused('propose_service_changes',{changes:[{service_id:outline,active:true}]},/It is never switched on/);
  });
  it('that already waits is not made twice',async()=>{
    await propose('propose_service_changes',change({price:'130'}));
    await refused('propose_service_changes',change({price:'130.00'}),/"Standard clean" already is like this, counting proposal #1 that still waits, so nothing would change/);
  });
  it('that is corrected keeps the title and the warnings of everything in it',async()=>{
    business.addBooking(id,MONDAY);
    await propose('propose_service_changes',{...change({price:'130',name:'Basic clean',description:'New'}),ref:'basic'});
    await propose('propose_service_changes',{...change({price:'130',name:'Basic clean'}),ref:'basic'});
    expect(rows()).toEqual(['Name: Standard clean -> Basic clean','Price: USD 120.00 -> USD 130.00']);
    expect(card()).toMatchObject({title:'Change "Standard clean"',risk:'medium',warnings:[expect.stringMatching(/^1 upcoming booking of "Standard clean" can then no longer be moved/)]});
    const crew=business.addUnit({name:'Our team',mode:'pooled',capacity:2});
    business.state.inventory.services[0]!.resourceId=crew;
    await propose('propose_unit_changes',{changes:[{unit_id:crew,active:false}],ref:'crew'});
    await propose('propose_unit_changes',{changes:[{unit_id:crew,active:false,name:'Old team'}],ref:'crew'});
    expect(card()).toMatchObject({title:'Change "Our team"',consequences:['"Old team" cannot be booked any more until you change this back.'],warnings:['Nothing is left to book for "Basic clean" then.']});
  });
  it('can turn one answer into several and back',async()=>{
    for(const [kind,row] of [['choose_several','one answer, required -> several answers possible, required'],['choose_one','several answers possible, required -> one answer, required']]){
      await propose('propose_service_changes',change({change_questions:[{text:'Pets?',kind}]}));
      expect(rows()).toEqual(['Question: Pets?: '+row]);
      await talk.approveAll();
    }
  });
  it('says that there is nothing to take away when there is nothing at all',async()=>{
    await refused('propose_service_changes',{changes:[{service_id:business.addService({name:'Simple'}),remove_extras:['Oven']}]},/There is no extra "Oven"\. There is none at all\./);
  });
  it('can be several services at once, and one service twice',async()=>{
    const other=business.addService({name:'Deep clean'});
    await propose('propose_service_changes',{changes:[{service_id:id,price:'130'},{service_id:other,active:false},{service_id:id,add_extras:[{name:'Windows',price:'30'}]}]});
    expect(card().title).toBe('Change "Standard clean" and 1 more');
    expect(lines()).toEqual([['Price: USD 120.00 -> USD 130.00'],['Status: switched on -> switched off'],['Extra: Windows: USD 30.00']]);
    expect(card().consequences).toEqual(['This counts for new bookings. Bookings that already exist stay as they were made, with the same price.',
      'Customers can no longer book "Deep clean". Everything about it stays saved, so it can be switched on again.']);
    await talk.approveAll();
    expect(business.state.inventory.services).toMatchObject([{price:13000,addons:[{id:'oven'},{id:'fridge'},{id:'windows'}]},{active:false}]);
  });
  it('replaces the version it corrects, and drops what the owner no longer wants',async()=>{
    await propose('propose_service_changes',{...change({price:'150',add_extras:[{name:'Windows',price:'30'},{name:'Attic',price:'40'}]}),ref:'more'});
    await propose('propose_service_changes',{...change({price:'150',add_extras:[{name:'Windows',price:'35'}]}),ref:'more'});
    expect(rows()).toEqual(['Price: USD 120.00 -> USD 150.00','Extra: Windows: USD 35.00']);
    // Two proposals about one service are decided in order, and the second one shows only its own change.
    await propose('propose_service_changes',change({add_extras:[{name:'Cellar',price:'10'}]}));
    expect(rows()).toEqual(['Extra: Cellar: USD 10.00']);
    expect(await talk.approve(3)).toMatchObject({outcome:'blocked'});
    talk.reject(2);
    expect(await talk.approve(3)).toMatchObject({outcome:'applied'});
    expect(service('Standard clean')).toMatchObject({price:12000,addons:[{id:'oven'},{id:'fridge'},{id:'cellar'}]});
  });
  it('can give an old service the crew that does the work, and take it away again',async()=>{
    const crew=business.addUnit({name:'Our team',mode:'pooled',capacity:2});
    await propose('propose_service_changes',change({unit_id:crew}));
    expect(rows()).toEqual(['Uses: Our team']);
    await talk.approveAll();
    const category_id=business.addCategory('Crews');
    business.addUnit({name:'Crew 1',categoryId:category_id});
    await propose('propose_service_changes',change({category_id}));
    expect(rows()).toEqual(['Uses: Our team -> gone','Uses one of: Crews']);
    await talk.approveAll();
    await propose('propose_service_changes',change({category_id:null}));
    expect(rows()).toEqual(['Uses one of: Crews -> gone']);
  });
  it('that takes its crew away warns that the same hour can be sold twice, as soon as there is another service',async()=>{
    business.state.inventory.services[0]!.resourceId=business.addUnit({name:'Our team',mode:'pooled'});
    const warned=async(over:object)=>{await propose('propose_service_changes',change(over));talk.reject(talk.proposals.length);return card().warnings;};
    const twice=['"Standard clean" then uses no crew, so the same hour can be sold twice.'];
    expect(await warned({unit_id:null})).toEqual([]);
    business.addService({name:'Deep clean'});
    expect(await warned({unit_id:null})).toEqual(twice);
    expect(await warned({unit_id:null,active:false})).toEqual([]);
    // Switching it on again without one is the same.
    Object.assign(business.state.inventory.services[0]!,{active:false,resourceId:null});
    expect(await warned({active:true})).toEqual(twice);
  });
  it('that takes longer names the start times that are gone, and trips that then overlap',async()=>{
    business.openWeekdays(id);
    const warned=async(over:object)=>{const {next}=await propose('propose_service_changes',change(over));talk.reject(talk.proposals.length);return [card().warnings,next];};
    // Open from nine to five, every hour. That it ends later than before is all there is to say.
    expect(await warned({duration_minutes:240})).toEqual([['"Standard clean" can then no longer start at 2:00 PM and 3:00 PM, because it would not fit into its hours.'],undefined]);
    expect(await warned({duration_minutes:540})).toEqual([['"Standard clean" then no longer fits into its hours, so nobody can book it.'],undefined]);
    expect(await warned({duration_minutes:60})).toEqual([[],undefined]);
    start('TOURS_EXPERIENCES');
    const boat=business.addUnit({name:'Catamaran',kind:'vessel',mode:'pooled',capacity:12}),tour={mode:'SCHEDULED_CAPACITY',capacity:12,resourceId:boat} as const;
    id=business.addService({name:'Snorkel trip',...tour,durationMinutes:120});
    const round=business.addService({name:'Harbour round',...tour,durationMinutes:60});
    business.openWeekdays(id,round);
    /** Hours of its own, cut to these departures as propose_hours does it. */
    const departures=(targetId:string,from:number,every:number,until:number)=>{
      const schedule=business.state.calendar.schedules.find(item=>item.targetId===targetId)!;
      Object.assign(schedule,{windows:[1,2,3,4,5].map(weekday=>({weekday,startMinute:from*60,endMinute:until*60})),policy:{...schedule.policy!,slotIntervalMinutes:every*60}});
    };
    departures(id,9,2,15);departures(round,16,1,17);
    const overlap=(names:string)=>'Trips of '+names+' then overlap, for the same boat or guide. While seats are free, guests can still book them.';
    const gone='"Snorkel trip" can then no longer start at 1:00 PM, because it would not fit into its hours.',next=expect.stringContaining('Until now it could start at ["09:00","11:00","13:00"].');
    expect(await warned({duration_minutes:150})).toEqual([[gone,overlap('"Snorkel trip"')],next]);
    // More time between trips is set on the boat, and it does the same.
    const result=await propose('propose_unit_changes',{changes:[{unit_id:boat,turnaround_minutes:30}]});
    expect([card().warnings,result.next]).toEqual([[gone,expect.stringContaining('"Harbour round" then no longer fits'),overlap('"Snorkel trip"')],next]);
    talk.reject(talk.proposals.length);
    departures(round,11,1,12);departures(id,9,4,15);
    expect((await warned({duration_minutes:180}))[0]).toEqual([gone,overlap('"Snorkel trip" and "Harbour round"')]);
  });
  it('that takes longer names single dates with other hours as well, and says first what is lost on every day',async()=>{
    business.openWeekdays(id);
    const shop=business.state.calendar.schedules[0]!;
    shop.special=[{date:'2026-12-31',startMinute:540,endMinute:720},{date:'2027-01-05',startMinute:540,endMinute:840}];
    const warned=async()=>{await propose('propose_service_changes',change({duration_minutes:240}));return card().warnings;};
    expect(await warned()).toEqual(['"Standard clean" can then no longer start at 2:00 PM and 3:00 PM, because it would not fit into its hours.',
      '"Standard clean" can then no longer start on Thu, Dec 31, 2026, because it would not fit into its hours.',
      '"Standard clean" can then no longer start on Tue, Jan 5, 2027 at 11:00 AM, 12:00 PM, because it would not fit into its hours.']);
    // Each of these sentences has to be true still when it is approved. What the card does not speak about can change.
    shop.special[1]!.endMinute=1020;
    expect(await talk.approve(1)).toMatchObject({outcome:'stale'});
    shop.special[1]!.endMinute=840;
    await warned();
    business.state.inventory.services[0]!.description='New words';
    expect(await talk.approve(2)).toMatchObject({outcome:'applied'});
    // Noon is only lost on one of the days that have it. Half past eleven is only one of the start times of Tuesday, and lost there.
    business.state.inventory.services[0]!.durationMinutes=120;
    business.state.calendar.schedules[0]!.special=[];
    business.state.calendar.schedules.find(item=>item.targetId===id)!.windows=[{weekday:1,startMinute:540,endMinute:1020},{weekday:2,startMinute:570,endMinute:900},{weekday:3,startMinute:540,endMinute:900}];
    expect(await warned()).toEqual(['"Standard clean" can then no longer start at 11:30 AM, 12:30 PM, 2:00 PM and 3:00 PM and at 12:00 PM and 1:00 PM on Wednesdays, because it would not fit into its hours.']);
  });
  it('that is rented for longer at least names the pickup times that no allowed length fits, and nothing when it is less',async()=>{
    start('VEHICLE_RENTAL');
    const locationId=business.addLocation(),resourceId=business.addUnit({name:'Kia',kind:'vehicle',locationId,vehicle:{make:'Kia',model:'Rio',year:2024,plate:'A-1',odometer:100,maintenanceNote:''}});
    const rent=(name:string,periodMinutes:number,minPeriods:number,maxPeriods:number)=>business.addService({name,mode:'DATE_RANGE_RESOURCE',durationMinutes:periodMinutes,locationId,resourceId,rental:{periodMinutes,minPeriods,maxPeriods,depositAmount:0}});
    const van=rent('Van',60,2,8),car=rent('Car',1440,1,2),truck=rent('Truck',1440,1,7),bus=rent('Bus',60,2,48);
    business.openWeekdays(van,car,truck,bus);
    business.state.calendar.schedules[0]!.windows=[1,2,3,4,5,6].map(weekday=>({weekday,startMinute:540,endMinute:1020}));
    business.state.calendar.schedules[0]!.special=[{date:'2026-12-31',startMinute:540,endMinute:780}];
    const warned=async(service_id:string,rental:object)=>{await propose('propose_service_changes',{changes:[{service_id,rental}]});talk.reject(talk.proposals.length);return card().warnings;};
    expect(await warned(van,{minimum:6})).toEqual(['"Van" can then no longer be picked up on Thu, Dec 31, 2026, because it could not be brought back within its hours.',
      '"Van" can then no longer be picked up on Mondays, Tuesdays, Wednesdays, Thursdays, Fridays and Saturdays at 12:00 PM, 1:00 PM, 2:00 PM, 3:00 PM, because it could not be brought back within its hours.']);
    // On a Friday it would have to come back on the closed Sunday. A longer one can be back on Monday.
    expect(await warned(car,{minimum:2})).toEqual(['"Car" cannot be picked up on Friday, because Sunday is closed.',
      '"Car" can then no longer be picked up on Tue, Dec 29, 2026 at 2:00 PM, 3:00 PM, 4:00 PM, because it could not be brought back within its hours.']);
    expect(await warned(truck,{minimum:2})).toEqual(['"Truck" cannot be picked up on Friday for less than 3 days, because Sunday is closed.']);
    // Over night it can stay out, so every pickup time is still possible.
    expect(await warned(bus,{minimum:6})).toEqual([]);
    expect(await warned(van,{minimum:1})).toEqual([]);
    expect(await warned(van,{maximum:4})).toEqual([]);
  });
  it.each(['SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT'] as const)('that takes less time names the new start times of a tour whose hours were cut to its departures: %s',async mode=>{
    start('TOURS_EXPERIENCES');
    const warned=async(duration_minutes:number)=>{
      const {next}=await propose('propose_service_changes',{changes:[{service_id:id,duration_minutes}]});
      talk.reject(talk.proposals.length);
      return [card().warnings,next];
    };
    const boat=mode==='SCHEDULED_CAPACITY'?{mode:'pooled' as const,capacity:12}:{};
    id=business.addService({name:'Island package',mode,capacity:12,durationMinutes:4320,resourceId:business.addUnit({name:'Explorer',kind:'vessel',...boat})});
    business.openWeekdays(id);
    // Three days from Friday at eight, as propose_hours sets it: the hours go on until Monday at eight.
    const windows=[[5,480,1440],[6,0,1440],[0,0,1440],[1,0,480]].map(([weekday,startMinute,endMinute])=>({weekday:weekday!,startMinute:startMinute!,endMinute:endMinute!}));
    for(const schedule of business.state.calendar.schedules)Object.assign(schedule,schedule.scope==='business'?{windows:[0,1,2,3,4,5,6].map(weekday=>({weekday,startMinute:0,endMinute:1440}))}
      :{windows,policy:{...schedule.policy!,slotIntervalMinutes:1440}});
    const until=expect.stringContaining('set those times with departures in propose_hours. Until now it could start at ["08:00"].');
    const crossing=mode==='SCHEDULED_CAPACITY'?['Trips of "Island package" then overlap, for the same boat or guide. While seats are free, guests can still book them.']:[];
    expect(await warned(2880)).toEqual([['"Island package" can then also start on Saturdays at 12:00 AM.',...crossing],until]);
    expect(await warned(1440)).toEqual([['"Island package" can then also start on Saturdays and Sundays at 12:00 AM.',...crossing],until]);
    expect(await warned(5760)).toEqual([['"Island package" then no longer fits into its hours, so nobody can book it.'],until]);
  });
  it('from one crew to another with the same name can be seen',async()=>{
    const [first,second]=[business.addUnit({name:'Crew'}),business.addUnit({name:'Crew'})];
    business.state.inventory.services[0]!.resourceId=first;
    await propose('propose_service_changes',change({unit_id:second}));
    expect(rows()).toEqual(['Uses: Crew (1) -> Crew (2)']);
  });
  it('can switch it on only when everything it needs is there',async()=>{
    start('VEHICLE_RENTAL');
    business.answers={ageRule:'No'};
    const service_id=business.addService({name:'SUV',...daily,active:false}),locationId=business.addLocation();
    await refused('propose_service_changes',{changes:[{service_id,active:true}]},/"SUV": A rental needs the location where customers collect it/);
    const unit_id=business.addUnit({name:'Kia',kind:'vehicle',vehicle:car('A-1'),locationId});
    await propose('propose_service_changes',{changes:[{service_id,active:true,unit_id}]});
    expect(rows()).toEqual(['Location: Main shop','Uses: Kia','Status: switched off -> switched on']);
    expect(card().consequences).toContain('Customers cannot book a service before it has opening hours and a published booking form.');
    await talk.approveAll();
    // The server checks an active service as a whole, so even its price is stuck while its only car is away.
    unit('Kia').maintenance=true;
    await refused('propose_service_changes',{changes:[{service_id,price:'90'}]},/"Kia" is out of service\. Put that right first, or switch the service off in the same change/);
    Object.assign(unit('Kia'),{maintenance:false,active:false});
    await refused('propose_service_changes',{changes:[{service_id,price:'90'}]},/"Kia" is switched off/);
    await propose('propose_service_changes',{changes:[{service_id,price:'90',active:false}]});
  });
  it('says so when a booking could then cost nothing, or when another service has the name',async()=>{
    const plain=business.addService({name:'Deep clean'});
    await propose('propose_service_changes',{changes:[{service_id:plain,price:'0',name:'standard clean'}]});
    expect(card().warnings).toEqual(['There is already a service called "Standard clean".','"standard clean" costs nothing. A booking with a total of 0 cannot be completed online.']);
    // Here everybody has to choose an answer that costs something.
    await propose('propose_service_changes',change({price:'0',change_questions:[{text:'Pets?',change_choices:[{label:'No',extra_price:'5'}]}]}));
    expect(card().warnings).toEqual([]);
    // The same in two steps on one card.
    const service_id=business.addService({name:'Windows'});
    await propose('propose_service_changes',{changes:[{service_id,price:'0'},{service_id,add_questions:[{text:'Rooms?',kind:'number',min:1,unit_price:'30'}]}]});
    expect(card().warnings).toEqual([]);
  });
  const load=(over:object)=>({change_questions:[{text:'How much?',...over}]}),MAYBE='can cost nothing, depending on what customers choose.';
  it.each([[load({add_choices:[{label:'Not sure'}]}),MAYBE],[load({required:false}),MAYBE],[load({change_choices:[{label:'Quarter',extra_price:'0'}]}),MAYBE],[{remove_questions:['How much?']},'costs nothing.'],
    [load({change_choices:[{label:'Quarter',extra_price:'90'}]}),null],[{add_questions:[{text:'Stairs?',kind:'choose_one',choices:[{label:'Yes',extra_price:'10'},{label:'No'}]}]},null]])(
    'warns when an answer that everybody paid for no longer costs anything: %j',async(over,free)=>{
      const service_id=business.addService({name:'Junk pickup',price:0,questions:[{id:'load',prompt:'How much?',kind:'single_choice',required:true,
        choices:[{id:'quarter',label:'Quarter',priceDelta:9900},{id:'half',label:'Half',priceDelta:19900}],unitPrice:0,minQty:0,maxQty:1}]});
      await propose('propose_service_changes',{changes:[{service_id,...over}]});
      expect(card().warnings).toEqual(free?['"Junk pickup" '+free+' A booking with a total of 0 cannot be completed online.']:[]);
    });
});

// ---- Bookings in the way ------------------------------------------------------------

describe('while bookings are still to come',()=>{
  let id:string,crew:string,booking:OperationBooking;
  const change=(over:object)=>({changes:[{service_id:id,...over}]}),named=()=>booking.reference+' (Mon, Dec 28, 2026, 10:00 AM)';
  beforeEach(()=>{
    crew=business.addUnit({name:'Our team',mode:'pooled',capacity:2});
    id=business.addService({resourceId:crew,addons:[{id:'oven',name:'Oven',price:2500}],questions:[
      {id:'dogs',prompt:'Dogs?',kind:'multi_choice',required:true,choices:[{id:'big',label:'Big',priceDelta:1000},{id:'none',label:'None',priceDelta:0}],unitPrice:0,minQty:0,maxQty:1},
      {id:'rooms',prompt:'Rooms?',kind:'quantity',required:false,choices:[],unitPrice:500,minQty:1,maxQty:9}]});
    booking=business.addBooking(id,MONDAY);
  });
  it('the terms of a service are fixed, and the refusal names the booking and a way out',async()=>{
    const [other,category_id,location_id]=[business.addUnit({name:'Crew 2'}),business.addCategory('Crews'),business.addLocation()];
    business.addUnit({name:'Crew 3',categoryId:category_id});
    for(const [over,what] of [[{duration_minutes:60},'the duration'],[{unit_id:other},'the unit it uses'],[{unit_id:null,duration_minutes:60},'the duration, the unit it uses'],
      [{category_id},'the unit it uses, the category it uses'],[{unit_id:null,location_id},'the location, the unit it uses']] as const){
      const result=await talk.use('propose_service_changes',change(over));
      expect(result.error).toBe('"Standard clean" has 1 upcoming booking: '+named()+'. As long as there is one, this cannot change: '+what+
        '. Cancel what is left, or add a new service with the new values and switch this one off later.');
    }
    await refused('propose_service_changes',change({active:false}),/"Standard clean" has 1 upcoming booking: .*It can only be switched off when no booking is left\. Cancel what is left/);
  });
  it('the terms of tours, rentals and detailing are fixed too',async()=>{
    const CASES:[BusinessType,Partial<InventoryService>,Partial<InventoryResource>,object,string][]=[
      ['TOURS_EXPERIENCES',{mode:'EXCLUSIVE_RESOURCE_SLOT',capacity:6},{kind:'vessel'},{guest_limit:8},'the guest limit'],
      ['TOURS_EXPERIENCES',{mode:'EXCLUSIVE_RESOURCE_SLOT',capacity:6},{kind:'vessel'},{turnaround_minutes:30},'the time between bookings'],
      ['EQUIPMENT_RENTAL',daily,{kind:'equipment'},{rental:{period:'hour'}},'the duration'],
      ['AUTO_DETAILING',{mode:'CONFIGURABLE_PACKAGE',detailing:{serviceMode:'Shop',serviceArea:'',mobileSurcharge:0,vehicles:[{id:'any',label:'Any',multiplierBp:10000}]}},{kind:'bay'},
        {detailing:{add_vehicle_types:[{name:'SUV',price_percent:'120'}]}},'where the work is done, the travel fee and the vehicle types'],
    ];
    for(const [type,over,what,patch,words] of CASES){
      start(type);
      const locationId=business.addLocation();
      id=business.addService({...over,locationId,resourceId:business.addUnit({...what,locationId})});
      business.addBooking(id,MONDAY);
      await refused('propose_service_changes',change(patch),new RegExp('this cannot change: '+words+'\\.'));
    }
  });
  it('nothing is fixed any more by bookings that are over or cancelled',async()=>{
    booking.state='cancelled';
    business.addBooking(id,'2026-12-20T15:00:00.000Z');
    await propose('propose_service_changes',change({duration_minutes:60}));
    await talk.approveAll();
    expect(service('Standard clean').durationMinutes).toBe(60);
  });
  it('a new price or name is possible, and the owner learns which bookings can then no longer be moved',async()=>{
    const later=business.addBooking(id,TUESDAY);
    for(const over of [{price:'130'},{name:'Basic clean'},{tax_percent:'5'},{add_questions:[{text:'Pets?',kind:'choose_one',choices:[{label:'Yes'}]}]}]){
      await propose('propose_service_changes',change(over));
      expect(card().warnings,JSON.stringify(over)).toEqual(['2 upcoming bookings of "Standard clean" can then no longer be moved to another day, only cancelled: '+
        booking.reference+' of Maria Lopez (Mon, Dec 28, 2026, 10:00 AM), '+later.reference+' of Maria Lopez (Tue, Dec 29, 2026, 10:00 AM). Move a booking that has to change before you approve this. The same goes for every booking that comes in until then.']);
      expect(card()).toMatchObject({risk:'medium',evidence:{items:['2 upcoming bookings']}});
      talk.reject(talk.proposals.length);
    }
    // The practice server follows the same rule.
    business.openWeekdays(id);
    await propose('propose_service_changes',change({price:'130'}));
    await talk.approveAll();
    const [first]=business.state.bookings,preview=await business.port().operations!.preview({action:'reschedule',bookingId:first!.id,revision:first!.revision,date:'2026-12-30'});
    expect(preview.issue).toBe('PRICE_CHANGED');
  });
  const dogs=(over:object)=>({change_questions:[{text:'Dogs?',...over}]}),rooms=(over:object)=>({change_questions:[{text:'Rooms?',...over}]});
  /** What an owner may change, and which line on the bill of a booking makes a difference. */
  const BILLS:[over:object,line:string|null][]=[
    [{description:'New text'},null],[{add_extras:[{name:'Windows',price:'30'}]},null],[{add_questions:[{text:'Cats?',kind:'choose_one',required:false,choices:[{label:'Yes'}]}]},null],
    [dogs({add_choices:[{label:'Small',extra_price:'5'}]}),null],[dogs({required:false}),null],[rooms({max:12}),null],
    [{change_extras:[{name:'Oven',price:'30'}]},'addon:oven'],[{remove_extras:['Oven']},'addon:oven'],[dogs({new_text:'Any dogs?'}),'question:dogs:big'],
    [dogs({change_choices:[{label:'Big',extra_price:'12'}]}),'question:dogs:big'],[rooms({unit_price:'6'}),'question:rooms'],
    // Taken out and added again it is still the same. Only the answers are on the bill in the order of the questions.
    [{remove_extras:['Oven'],add_extras:[{name:'Windows',price:'30'},{name:'Oven',price:'25'}]},null],
    [{remove_questions:['Dogs?'],add_questions:[{text:'Dogs?',kind:'choose_several',choices:[{label:'Big',extra_price:'10'},{label:'None'}]}]},'question:dogs:big'],
  ];
  it.each(BILLS)('nobody is warned about %j, unless it is on their bill: %s',async(over,line)=>{
    await propose('propose_service_changes',change(over));
    expect(card().warnings).toEqual([]);
    talk.reject(1);
    booking.pricing.lines.push(...['addon:oven','question:dogs:big','question:rooms'].map(code=>({code,label:code,amount:{amount:1000,currency:'USD'},quantity:1})));
    await propose('propose_service_changes',change(over));
    expect(card().warnings).toEqual(line?[expect.stringMatching(/^1 upcoming booking of "Standard clean" can then no longer be moved/)]:[]);
  });
  it('names no customer when the provider has refused what customers wrote',async()=>{
    const {warnings}=await talk.use('propose_service_changes',change({price:'130'}),{withholdGuestText:true});
    expect(warnings).toEqual([expect.stringContaining('only cancelled: '+named()+'. Move')]);
    expect(card().warnings).toEqual(warnings);
  });
  // An answer that costs nothing is on no bill, so nobody can tell who has given it.
  it.each([dogs({remove_choices:['None']}),dogs({change_choices:[{label:'None',extra_price:'5'}]}),dogs({kind:'choose_one'}),rooms({required:true}),rooms({min:2}),{remove_questions:['Dogs?']}])(
    'everybody could be affected by %j',async over=>{
      await propose('propose_service_changes',change(over));
      expect(card().warnings).toHaveLength(1);
    });
  it('a unit can only be renamed, and the way out depends on how it is used',async()=>{
    await propose('propose_unit_changes',{changes:[{unit_id:crew,name:'The team'}]});
    expect(card().title).toBe('Rename "Our team" to "The team"');
    talk.reject(1);
    const reserved='"Our team" is reserved: '+named()+'. As long as that is so, only its name can change. ';
    for(const [over,way] of [[{capacity:3},'To do more at the same time, add another crew and a copy of each service that uses this one.'],
      [{active:false},'Wait until they are over, or cancel them first. If it cannot be used on certain days, close it on those days instead.']] as const)
      expect((await talk.use('propose_unit_changes',{changes:[{unit_id:crew,...over}]})).error).toBe(reserved+way);
    const categoryId=business.addCategory('Crews'),one=business.addUnit({name:'Crew 1',categoryId});
    business.addBooking(business.addService({name:'Deep clean',categoryId}),MONDAY,{resourceId:one});
    await refused('propose_unit_changes',{changes:[{unit_id:one,maintenance:true}]},/Give these bookings another unit of the same category, or cancel them first/);
    // More seats do not make a second boat.
    start('TOURS_EXPERIENCES');
    const boat=business.addUnit({name:'Catamaran',kind:'vessel',mode:'pooled',capacity:12});
    business.addBooking(business.addService({name:'Sunset tour',mode:'SCHEDULED_CAPACITY',capacity:12,resourceId:boat}),MONDAY,{resourceId:boat});
    const {error}=await talk.use('propose_unit_changes',{changes:[{unit_id:boat,capacity:14}]});
    expect(error).toMatch(/Wait until they are over, or cancel them first/);
    expect(error).not.toMatch(/add another/);
  });
  it('a unit stays fixed for the time it needs after the last booking',async()=>{
    unit('Our team').turnaroundMinutes=60;
    Object.assign(booking,{start:'2026-12-24T11:30:00.000Z',end:'2026-12-24T13:30:00.000Z'});
    // Nobody can cancel what is over, so the only way is to wait.
    expect((await talk.use('propose_unit_changes',{changes:[{unit_id:crew,capacity:3}]})).error).toBe('"Our team" is still being made ready after '+
      booking.reference+' (Thu, Dec 24, 2026, 6:30 AM). This is possible from Thu, Dec 24, 2026, 9:30 AM on.');
    expect((await talk.use('get_catalog',{ids:[crew]})).units[0]).toMatchObject({being_made_ready_until:'Thu, Dec 24, 2026, 9:30 AM'});
    business.now='2026-12-24T14:31:00.000Z';
    await propose('propose_unit_changes',{changes:[{unit_id:crew,capacity:3}]});
  });
  it('bookings of a unit are named in their order',async()=>{
    const sooner=business.addBooking(id,'2026-12-26T15:00:00.000Z');
    await refused('propose_unit_changes',{changes:[{unit_id:crew,capacity:3}]},new RegExp('is reserved: '+sooner.reference+' .*, '+booking.reference));
  });
  it.each([['VEHICLE_RENTAL',{kind:'vehicle',vehicle:car('A-1')},{odometer:5000},'IN_USE'],['EQUIPMENT_RENTAL',{kind:'equipment'},{turnaround_minutes:5},'CHECKED_IN']] as const)(
    'in %s, what is out with a customer waits until it is back, however late',async(type,over,edit,phase)=>{
      start(type);
      const locationId=business.addLocation(),unit_id=business.addUnit({name:'Red one',locationId,...over});
      const late=business.addBooking(business.addService({name:'Rental',...daily,resourceId:unit_id,locationId}),'2026-12-22T15:00:00.000Z',{phase,actions:['return']});
      await refused('propose_unit_changes',{changes:[{unit_id,...edit}]},new RegExp('"Red one" is out with a customer: '+late.reference+' .*Until it is back, only its name can change'));
      await propose('propose_unit_changes',{changes:[{unit_id,name:'Kia red'}]});
      talk.reject(1);
      // It is back, but the server still keeps the time to get it ready.
      Object.assign(business.state.bookings[0]!,{phase:'RETURNED',state:'completed',turnaroundUntil:'2026-12-24T14:30:00.000Z'});
      await refused('propose_unit_changes',{changes:[{unit_id,...edit}]},/"Red one" is still being made ready after .* This is possible from/);
      business.now='2026-12-24T14:31:00.000Z';
      await propose('propose_unit_changes',{changes:[{unit_id,...edit}]});
    });
});

// ---- Units --------------------------------------------------------------------------

describe('new units',()=>{
  it('can be a whole fleet on one card, with only the missing details to ask for',async()=>{
    start('VEHICLE_RENTAL');
    business.addLocation('Airport');
    const kia={name:'Kia Rio',make:'Kia',model:'Rio',year:2024};
    await refused('propose_new_units',{units:[{...kia,plate:'A-1'},kia,{name:'Ford',plate:'A-3'}]},/missing: "Kia Rio" needs plate; "Ford" needs make, model, year\. Ask the owner for all of it at once/);
    await propose('propose_new_units',{units:[{...kia,plate:'A-1',odometer:18250,notes:'Oil in March'},{...kia,name:'Kia Picanto',plate:'A-2'}]});
    expect(card().title).toBe('Add "Kia Rio" and 1 more');
    expect(rows()).toEqual(['Name: Kia Rio','Type: Vehicle','Booked as: one booking at a time','Make: Kia','Model: Rio','Year: 2024','Plate: A-1','Odometer: 18,250 km','Notes: Oil in March',
      'Location: Airport','Status: switched on']);
    expect(card().consequences).toEqual([expect.stringContaining('time zone'),'They cannot be booked yet. A service that is switched on has to use them first.',
      'No odometer reading was given for "Kia Picanto", so it starts at 0 km.']);
    await talk.approveAll();
    await refused('propose_new_units',{units:[{...kia,name:'Twin',plate:'a-2'}]},/"Twin": "Kia Picanto" already has the plate a-2\./);
    unit('Kia Picanto').active=false;
    await refused('propose_new_units',{units:[{...kia,name:'Twin',plate:'A-2'}]},/It is switched off, but keeps its plate/);
  });
  it('are counted on from the ones that exist, twenty on a card',async()=>{
    start('EVENT_RENTAL');
    const locationId=business.addLocation(),category_id=business.addCategory('Tents');
    ['Tent 1','tent 7','Tent pole 12'].forEach(name=>business.addUnit({name,kind:'equipment',locationId,categoryId:category_id}));
    await propose('propose_new_units',{units:[{name:'Tent',count:2,category_id}]});
    expect(names()).toEqual(['Tent 8','Tent 9']);
    const {next}=await propose('propose_new_units',{units:[{name:'Chair',count:50}],ref:'chairs'});
    expect(names()).toEqual(Array.from({length:20},(_,n)=>'Chair '+(n+1)));
    // With the same ref it would be a correction of the first twenty.
    expect(next).toContain('Only the first 20 fit on one card. Call this again for the rest, without this ref: "Chair" with count 30.');
    await propose('propose_new_units',{units:[{name:'Chair',count:30}]});
    expect(names()[0]).toBe('Chair 21');
    // Several kinds, and one that would lose its number.
    const more=await propose('propose_new_units',{units:[{name:'Table',count:15},{name:'Lamp',count:6},{name:'Bench',count:4}]});
    expect(more.next).toContain('for the rest, without this ref: "Lamp 6", "Bench" with count 4.');
  });
  it('that join a category can be used right away, and the owner learns what still holds them back',async()=>{
    start('TOURS_EXPERIENCES');
    const category_id=business.addCategory('Jet skis'),first=business.addUnit({name:'Jet ski 1',kind:'other',categoryId:category_id});
    const id=business.addService({name:'Jet ski ride',mode:'EXCLUSIVE_RESOURCE_SLOT',capacity:2,categoryId:category_id});
    business.openWeekdays(id);
    business.addBooking(id,MONDAY,{resourceId:first});
    const {next}=await propose('propose_new_units',{units:[{name:'Jet ski',count:2,category_id}]});
    expect(card().consequences).toEqual(['"Jet ski ride" can use them right away.','The booking rules of "Jet ski ride" still allow fewer at the same time. That limit has to be raised as well.']);
    expect(next).toContain('raise at_the_same_time with propose_hours as well: "Jet ski ride" to 3.');
    await talk.approveAll();
    expect(await room(id)).toBe(0);
    allow(3);
    expect(await room(id)).toBe(2);
  });
  it('are told apart when a service can use only some of them, also when they have the same name',async()=>{
    start('VEHICLE_RENTAL');
    const locationId=business.addLocation(),category_id=business.addCategory('Compact'),kia=(plate:string)=>({name:'Kia Rio',make:'Kia',model:'Rio',year:2024,plate,odometer:1});
    business.addUnit({name:'Kia Rio',kind:'vehicle',vehicle:car('A-1'),locationId,categoryId:category_id});
    const id=business.addService({name:'Compact car',...daily,locationId,categoryId:category_id});
    const {next}=await propose('propose_new_units',{units:[kia('A-3'),{...kia('A-2'),category_id}]});
    expect(card().consequences).toEqual(['"Kia Rio (A-3)" cannot be booked yet. A service that is switched on has to use it first.','"Compact car" can use "Kia Rio (A-2)" right away.']);
    expect(next).toMatch(/^Next a service has to use "Kia Rio \(A-3\)": /);
    await talk.approveAll();
    business.openWeekdays(id);
    expect(await room(id)).toBe(2);
  });
  it('get their number behind a "#" when the name already ends in one',async()=>{
    start('EVENT_RENTAL');
    business.addLocation();
    await propose('propose_new_units',{units:[{name:'Party tent 6 x 12 m',count:2},{name:'Tent',count:2}]});
    expect(names()).toEqual(['Party tent 6 x 12 m #1','Party tent 6 x 12 m #2','Tent 1','Tent 2']);
    await propose('propose_new_units',{units:[{name:'Party tent 6 x 12 m',count:2}]});
    expect(names()).toEqual(['Party tent 6 x 12 m #3','Party tent 6 x 12 m #4']);
  });
  it('take the type, the way of booking and the place of the others in their category',async()=>{
    start('TOURS_EXPERIENCES');
    const category_id=business.addCategory('Jet skis'),locationId=business.addLocation();
    business.addUnit({name:'Jet ski 1',kind:'other',locationId,categoryId:category_id});
    await propose('propose_new_units',{units:[{name:'Jet ski 2',category_id}]});
    expect(rows()).toEqual(['Name: Jet ski 2','Type: Other','Booked as: one booking at a time','Category: Jet skis','Location: Main shop','Status: switched on']);
    await refused('propose_new_units',{units:[{name:'Boat',type:'boat',category_id}]},/Everything in the category "Jet skis" has to be of the same type, at the same location and booked in the same way/);
  });
  it('of a rental have a place where customers collect them',async()=>{
    start('EVENT_RENTAL');
    await refused('propose_new_units',{units:[{name:'Tent'}]},/the location comes first: propose_location with a ref/);
    business.addLocation('Yard');
    await propose('propose_new_units',{units:[{name:'Tent'}]});
    expect(rows()).toContain('Location: Yard');
    const depot=business.addLocation('Depot');
    await refused('propose_new_units',{units:[{name:'Tent'}]},new RegExp('Say at which location "Tent" is: "Yard" \\(.*\\), "Depot" \\('+depot+'\\)'));
  });
  const WRONG:[why:RegExp,type:BusinessType,unit:object][]=[
    [/This business can only have these types of units: crew, equipment\./,'HOUSEKEEPING',{type:'boat'}],
    [/Say whether "Boat 1" is sold by the seat \(shared: true\) or booked as a whole/,'TOURS_EXPERIENCES',{name:'Boat 1',capacity:12}],
    [/A rental always takes one whole unit.*Ten equal ones are ten units: use count/,'EVENT_RENTAL',{name:'Tent',capacity:10}],
    [/"Boat 1" needs capacity \(how many places\)/,'TOURS_EXPERIENCES',{name:'Boat 1',shared:true}],
    [/A unit that takes one booking at a time has no number of places or jobs\. How many guests a private tour takes is set on the service/,'TOURS_EXPERIENCES',{shared:false,capacity:12}],
    [/Only vehicles, ATVs and motorcycles have a make.*propose_note/,'TOURS_EXPERIENCES',{plate:'FL-1'}],
    [/Every vehicle needs its own plate, so list them one by one/,'VEHICLE_RENTAL',{count:3}],
    [/A vehicle takes one booking at a time\. It cannot be sold by the seat/,'TOURS_EXPERIENCES',{type:'vehicle',shared:true,capacity:8,make:'Ford',model:'Transit',year:2020,plate:'B-1'}],
    [/The category does not exist or is switched off/,'HOUSEKEEPING',{category_id:NOBODY}],[/The location does not exist or is closed/,'HOUSEKEEPING',{location_id:NOBODY}],
  ];
  it.each(WRONG)('are refused: %s',async(why,type,over)=>{start(type);await refused('propose_new_units',{units:[{name:'New unit',...over}]},why);});
  it('that are the first crews get a category along the way, and the services find it',async()=>{
    const {temporaryIds}=await propose('propose_new_units',{units:[{name:'Crew',count:3},{name:'Vacuum',type:'equipment'},{name:'Big crew',capacity:2}],ref:'crew'});
    expect(names()).toEqual(['Crews','Crew 1','Crew 2','Crew 3','Vacuum','Big crew']);
    expect(temporaryIds.map(({id,name}:any)=>id+' '+name)).toEqual(['ref:crew Crew 1','ref:crew.2 Crew 2','ref:crew.3 Crew 3','ref:crew.4 Vacuum','ref:crew.5 Big crew','ref:crew.6 Crews']);
    expect(rows('Big crew')).toEqual(['Name: Big crew','Type: Crew','Booked as: up to 2 jobs at the same time','Category: Crews','Status: switched on']);
    await propose('propose_new_services',{services:[clean]});
    expect(names()).toEqual(['Standard clean']);
    expect(card().consequences).toContain('All of this is done by "Crew 1", "Crew 2", "Crew 3" and "Big crew": up to 5 jobs at the same time, all their services together.');
    await talk.approveAll();
    const [only]=business.state.inventory.services;
    business.openWeekdays(only!.id);
    allow(9);
    expect(await room(only!.id)).toBe(5);
  });
  it('that are crews are like the ones from the Portal, so that they can share a category later',async()=>{
    // The Portal makes crews that take one booking at a time, and links services to them directly.
    const locationId=business.addLocation(),crew=business.addUnit({name:'Team A',locationId}),service_id=business.addService({resourceId:crew});
    const {next}=await propose('propose_new_units',{units:[{name:'Team B'}],ref:'b'});
    expect(rows('Team B')).toEqual(['Name: Team B','Type: Crew','Booked as: one booking at a time','Category: Crews','Location: Main shop','Status: switched on']);
    expect(card().consequences).toContain('It cannot be booked yet. A service that is switched on has to use it first.');
    expect(next).toMatch(/^The services use "Team A" and not a category, so it cannot take their jobs yet\. .*propose_unit_changes.*propose_service_changes/);
    await refused('propose_new_units',{units:[{name:'Team C',capacity:2}]},/Everything in the category "Crews" takes one booking at a time, so it has no number of jobs\. To do more at the same time, add one crew for each job/);
    await propose('propose_unit_changes',{changes:[{unit_id:crew,category_id:'ref:b.2'}]});
    await propose('propose_service_changes',{changes:[{service_id,category_id:'ref:b.2'}]});
    expect(rows()).toEqual(['Uses: Team A -> gone','Uses one of: Crews']);
    await talk.approveAll();
    business.openWeekdays(service_id);
    allow(2);
    expect(await room(service_id)).toBe(2);
  });
  it('that are bays stand in the only shop there is',async()=>{
    start('AUTO_DETAILING');
    business.addLocation('Garage');
    await propose('propose_new_units',{units:[{name:'Bay',count:2}]});
    expect([rows('Bay 1'),rows('Bay 2')]).toEqual([expect.arrayContaining(['Location: Garage']),expect.arrayContaining(['Location: Garage'])]);
  });
  it('are not added a second time, whether they are there, wait on a card or are in the same list',async()=>{
    const vacuum=business.addUnit({name:'Vacuum',kind:'equipment'}),old=business.addUnit({name:'Old ladder',kind:'equipment',active:false}),ladder={name:'Ladder',type:'equipment'};
    await refused('propose_new_units',{units:[{name:'vacuum',type:'equipment'},{name:'Old Ladder',type:'equipment'},ladder]},new RegExp('^"Vacuum" is already there with the id '+vacuum+
      '\\. "Old ladder" is already there with the id '+old+', switched off\\. Leave these out and propose the others\\. .* give it a name of its own, such as "vacuum 2"'));
    await refused('propose_new_units',{units:[ladder,{...ladder,name:'ladder'}]},/^"ladder" is in this list twice\. .*Several equal ones on one card need `count`/);
    for(const count of [1,2])await refused('propose_new_units',{units:[{...ladder,count:3},{...ladder,name:'ladder',count}]},/^"ladder" is in this list twice\. /);
    await propose('propose_new_units',{units:[ladder],ref:'ladder'});
    await refused('propose_new_units',{units:[ladder]},/^"Ladder" already waits in proposal #1\./);
    // Correcting the one that waits is no second one.
    await propose('propose_new_units',{units:[{...ladder,turnaround_minutes:15}],ref:'ladder'});
    await propose('propose_new_units',{units:[{name:'Vacuum 2',type:'equipment'}]});
    expect(card().warnings).toEqual([]);
  });
  it('can have the same name at another place or in another category, also on one card',async()=>{
    start('EVENT_RENTAL');
    const [miami,orlando]=[business.addLocation('Miami'),business.addLocation('Orlando')],tent={name:'Tent',type:'equipment'},where=()=>card().steps.map(({target,changes})=>target.name+' '+changes.find(({field})=>field==='Location')!.after);
    await propose('propose_new_units',{units:[{...tent,count:3,location_id:miami},{...tent,count:3,location_id:orlando}]});
    expect(where()).toEqual(['Tent 1 Miami','Tent 2 Miami','Tent 3 Miami','Tent 4 Orlando','Tent 5 Orlando','Tent 6 Orlando']);
    talk.reject(talk.proposals.length);
    await propose('propose_new_units',{units:[{...tent,location_id:miami},{...tent,location_id:orlando}]});
    expect([where(),card().warnings]).toEqual([['Tent Miami','Tent (Orlando) Orlando'],['Two of these are called "Tent".']]);
    talk.reject(talk.proposals.length);
    const [small,large]=[business.addCategory('Small tents'),business.addCategory('Large tents')];
    await propose('propose_new_units',{units:[{...tent,count:2,location_id:miami,category_id:small},{...tent,location_id:miami,category_id:large}]});
    talk.reject(talk.proposals.length);
    // The same place twice is one too many, and so is one of which nobody has said that it is somewhere else.
    for(const units of [[{...tent,count:3,location_id:miami},{...tent,count:2,location_id:miami}],[{...tent,location_id:miami},{...tent,location_id:orlando},{...tent,location_id:miami}],[{...tent,count:2,location_id:miami,category_id:small},{...tent,location_id:miami}]])
      await refused('propose_new_units',{units},/^"Tent" is in this list twice\. /);
    // What is there already is asked about, also for another place: it may only have moved.
    business.addUnit({name:'Tent',kind:'equipment',locationId:miami});
    await refused('propose_new_units',{units:[{...tent,location_id:orlando}]},/^"Tent" is already there with the id /);
  });
  it('that are numbered say how many are there already, because a list that is sent twice looks the same',async()=>{
    start('EVENT_RENTAL');
    business.addLocation();
    const tents={units:[{name:'Tent',count:3}]};
    await propose('propose_new_units',tents);
    expect(card().warnings).toEqual([]);
    await talk.approveAll();
    await propose('propose_new_units',tents);
    expect([names(),card().warnings]).toEqual([['Tent 4','Tent 5','Tent 6'],['There are already 3 with the name "Tent" and a number. These come on top.']]);
  });
});

describe('a change to a unit',()=>{
  it('shows what changes and keeps the rest of a car',async()=>{
    start('VEHICLE_RENTAL');
    const unit_id=business.addUnit({name:'Kia',kind:'vehicle',vehicle:car('A-1'),locationId:business.addLocation()});
    await propose('propose_unit_changes',{changes:[{unit_id,odometer:2000,plate:'B-7',notes:'New tyres'}]});
    expect(rows()).toEqual(['Plate: A-1 -> B-7','Odometer: 1,000 km -> 2,000 km','Notes: New tyres']);
    // The return of a rental writes a new reading in the meantime. A change of the notes alone would not mind.
    await talk.approveAll();
    expect(unit('Kia').vehicle).toEqual({...car('B-7'),odometer:2000,maintenanceNote:'New tyres'});
  });
  it('out of service has no dates, so the owner is pointed to a closure, and to services with nothing left',async()=>{
    const crew=business.addUnit({name:'Our team',mode:'pooled'});
    business.addService({resourceId:crew});
    await propose('propose_unit_changes',{changes:[{unit_id:crew,maintenance:true}]});
    expect(rows()).toEqual(['Out of service: yes']);
    expect(card().consequences).toEqual(['"Our team" cannot be booked any more until you change this back. If it is only for certain days, a closure for those days is better.']);
    expect(card().warnings).toEqual(['Nothing is left to book for "Standard clean" then.']);
    await talk.approveAll();
    await propose('propose_unit_changes',{changes:[{unit_id:crew,maintenance:false}]});
    expect(card().consequences).toEqual(['"Our team" can be booked again.']);
  });
  it('to more jobs says which services do not follow by themselves',async()=>{
    const crew=business.addUnit({name:'Our team',mode:'pooled'}),[a,b]=[business.addService({resourceId:crew}),business.addService({name:'Deep clean',resourceId:crew})];
    business.openWeekdays(a,b);
    const last=business.state.calendar.schedules.at(-1)!;
    last.policy={...last.policy!,capacity:5};
    const {next}=await propose('propose_unit_changes',{changes:[{unit_id:crew,capacity:3}]});
    expect(rows()).toEqual(['Booked as: one job at a time -> up to 3 jobs at the same time']);
    expect(card().consequences).toEqual(['"Our team" takes up to 3 jobs at the same time from now on.','The booking rules of "Standard clean" still allow fewer at the same time. That limit has to be raised as well.']);
    expect(next).toBe('The smaller limit counts, so raise at_the_same_time with propose_hours as well: "Standard clean" to 3.');
    await talk.approveAll();
    await propose('propose_unit_changes',{changes:[{unit_id:crew,capacity:2}]});
    expect(card().consequences).toEqual(['"Our team" takes up to 2 jobs at the same time from now on.']);
  });
  it('to more places names the tours whose guest limit stays behind, but not one that is small on purpose',async()=>{
    start('TOURS_EXPERIENCES');
    const unit_id=business.addUnit({name:'Aurora',kind:'vessel',mode:'pooled',capacity:12}),tour={mode:'SCHEDULED_CAPACITY',resourceId:unit_id} as const;
    const all=business.addService({name:'Snorkel trip',...tour,capacity:12}),few=business.addService({name:'Small group',...tour,capacity:8});
    business.openWeekdays(all,few);
    allow(12);
    const {next}=await propose('propose_unit_changes',{changes:[{unit_id,capacity:14}]});
    expect(card().consequences).toEqual(['"Aurora" takes up to 14 places at the same time from now on.','The guest limit of "Snorkel trip" stays as it is. It has to be raised before more guests can book.',
      'The booking rules of "Snorkel trip" still allow fewer at the same time. That limit has to be raised as well.']);
    expect(next).toBe('Raise guest_limit with propose_service_changes as well: "Snorkel trip" to 14. The smaller limit counts, so raise at_the_same_time with propose_hours as well: "Snorkel trip" to 14.');
    await propose('propose_service_changes',{changes:[{service_id:all,guest_limit:14}]});
    expect(card().consequences.join(' ')).not.toContain('guest limit');
    await talk.approveAll();
    allow(14);
    expect(await room(all)).toBe(14);
  });
  it('out of its category says that nobody can book it any more',async()=>{
    start('VEHICLE_RENTAL');
    const locationId=business.addLocation(),categoryId=business.addCategory('Compact'),[a,b]=['Kia','Hyundai'].map((name,n)=>business.addUnit({name,kind:'vehicle',vehicle:car('A-'+n),locationId,categoryId}));
    const id=business.addService({name:'Compact car',...daily,locationId,categoryId});
    business.openWeekdays(id);
    expect(await room(id)).toBe(2);
    await propose('propose_unit_changes',{changes:[{unit_id:b,category_id:null}]});
    expect(card().warnings).toEqual(['Nobody can book "Hyundai" then. A service that is switched on has to use it.']);
    await talk.approveAll();
    expect(await room(id)).toBe(1);
    // Back in, or switched off on purpose, there is nothing to warn about.
    await propose('propose_unit_changes',{changes:[{unit_id:b,category_id:categoryId}]});
    expect(card().warnings).toEqual([]);
    await propose('propose_unit_changes',{changes:[{unit_id:a,active:false}]});
    expect(card().warnings).toEqual([]);
  });
  it('shows which one of several with the same name is meant',async()=>{
    start('EVENT_RENTAL');
    const [yard,barn]=[business.addLocation('Yard'),business.addLocation('Barn')],categoryId=business.addCategory('Large'),tent={name:'Tent',kind:'equipment'} as const;
    const off=async(unit_id:string)=>{await propose('propose_unit_changes',{changes:[{unit_id,turnaround_minutes:5}]});return names()[0];};
    const [a,b,c,d]=[{locationId:yard},{locationId:barn},{locationId:barn,categoryId},{name:'Chair'}].map(over=>business.addUnit({...tent,...over}));
    expect([await off(a!),await off(b!),await off(c!),await off(d!)]).toEqual(['Tent (Yard)','Tent (2)','Tent (Large)','Chair']);
    start('VEHICLE_RENTAL');
    const place={locationId:business.addLocation()},[first,second]=['A-1','A-2'].map(plate=>business.addUnit({name:'Kia Rio',kind:'vehicle',vehicle:car(plate),...place}));
    expect(await off(first!)).toBe('Kia Rio (A-1)');
    // The title and the words around it say it too, and the model can see which is which before it proposes anything.
    await propose('propose_unit_changes',{changes:[{unit_id:first!,maintenance:true}]});
    expect(card()).toMatchObject({title:'Change "Kia Rio (A-1)"',consequences:[expect.stringMatching(/^"Kia Rio \(A-1\)" cannot be booked any more/)]});
    expect((await talk.use('get_catalog',{kind:'units'})).units.map((item:any)=>item.plate)).toEqual(['A-1','A-2']);
    await refused('propose_unit_changes',{changes:[{unit_id:second,capacity:2}]},/^"Kia Rio \(A-2\)": /);
    await talk.approveAll();
    expect(talk.proposal(2).receipt!.lines).toEqual(['Changed "Kia Rio (A-1)". Out of service: yes.']);
    await propose('propose_new_units',{units:['A-3','A-4'].map(plate=>({name:'Kia Rio',make:'Kia',model:'Rio',year:2024,plate}))});
    expect(names()).toEqual(['Kia Rio (A-3)','Kia Rio (A-4)']);
    expect(card().consequences).toContain('No odometer reading was given for "Kia Rio (A-3)" and "Kia Rio (A-4)", so it starts at 0 km.');
    // Services too, and the car they use.
    const service_id=business.addService({name:'Rental',...daily,...place,resourceId:first!,active:false});
    business.addService({name:'Rental',...daily,active:false});
    await propose('propose_service_changes',{changes:[{service_id,unit_id:second!}]});
    expect([names(),rows()]).toEqual([['Rental (Main shop)'],['Uses: Kia Rio (A-1) -> Kia Rio (A-2)']]);
    expect((await talk.use('get_catalog',{kind:'services'})).services[0].unit).toBe('Kia Rio (A-1)');
  });
  it('is refused if a service could no longer use it, or if nothing changes',async()=>{
    start('TOURS_EXPERIENCES');
    const [pier,beach]=[business.addLocation('Pier'),business.addLocation('Beach')],categoryId=business.addCategory('Boats');
    const seats=business.addUnit({name:'Catamaran',kind:'vessel',mode:'pooled',capacity:12,locationId:pier}),boat=business.addUnit({name:'Swift',kind:'vessel',locationId:pier,categoryId});
    business.addService({name:'Sunset tour',mode:'SCHEDULED_CAPACITY',capacity:12,resourceId:seats,locationId:pier});
    business.addService({name:'Charter',mode:'EXCLUSIVE_RESOURCE_SLOT',capacity:6,categoryId,locationId:pier});
    for(const [unit_id,over,why] of [[seats,{capacity:8},/It does not fit "Sunset tour"\. "Catamaran" has 8 places, fewer than the guest limit of 12/],
      [seats,{location_id:beach},/It cannot get another location while it is used by "Sunset tour"/],
      [boat,{category_id:null},/It is the last unit in "Boats", which is used by "Charter"\. First switch that off and take the category out of it, then change the unit, and then put it back/],
      [boat,{capacity:4},/A unit that takes one booking at a time has no number of places/],[boat,{plate:'X'},/Only vehicles, ATVs and motorcycles have a make/],
      [boat,{name:'Swift',active:true},/"Swift" already is like this, so nothing would change/],[NOBODY,{name:'X'},/There is no unit with the id/]] as const)
      await refused('propose_unit_changes',{changes:[{unit_id,...over}]},why);
  });
  it('can give an ATV its details later, all of them at once',async()=>{
    start('TOURS_EXPERIENCES');
    const unit_id=business.addUnit({name:'ATV 1',kind:'atv'});
    await refused('propose_unit_changes',{changes:[{unit_id,plate:'Q-1'}]},/"ATV 1" has no vehicle details yet, so give all of them\. Missing: make, model, year/);
    await propose('propose_unit_changes',{changes:[{unit_id,make:'Honda',model:'TRX',year:2022,plate:'Q-1'}]});
    expect(rows()).toEqual(['Make: Honda','Model: TRX','Year: 2022','Plate: Q-1','Odometer: 0 km']);
  });
});

describe('a category',()=>{
  it('is made, renamed and switched off again',async()=>{
    const {next}=await propose('propose_category',{name:'Party tents',description:'6 x 12 m'});
    expect(rows()).toEqual(['Name: Party tents','Description: 6 x 12 m','Status: switched on']);
    expect(next).toContain('propose_new_units');
    await talk.approveAll();
    const category_id=business.state.inventory.categories[0]!.id;
    await propose('propose_category',{category_id,name:'Tents'});
    expect(card()).toMatchObject({title:'Rename "Party tents" to "Tents"',consequences:['The units in it and their bookings stay as they are.']});
    await propose('propose_category',{category_id,active:false});
    expect(card().title).toBe('Switch off "Tents"');
    await talk.approveAll();
    expect(business.state.inventory.categories).toMatchObject([{name:'Tents',description:'6 x 12 m',active:false}]);
  });
  it('is seen by customers who rent from it, so its new name is news for them',async()=>{
    start('EVENT_RENTAL');
    const category_id=business.addCategory('Tents'),locationId=business.addLocation();
    business.addUnit({name:'Tent 1',kind:'equipment',locationId,categoryId:category_id});
    business.addService({name:'Tent',...daily,locationId,categoryId:category_id});
    await propose('propose_category',{category_id,name:'Party tents'});
    expect(card().consequences[0]).toMatch(/^Customers see the new name/);
  });
  it('is refused with the reason',async()=>{
    const category_id=business.addCategory('Crews');
    business.addUnit({name:'Crew 1',categoryId:category_id});
    business.addService({categoryId:category_id});
    for(const [input,why] of [[{name:'crews'},/There is already a category with this name\. A category that is switched off keeps its name too/],[{},/Give the new category a name/],[{name:'  '},/Give the new category a name/],
      [{category_id,active:false},/It is still used by "Standard clean" and "Crew 1"\. Switch these off or take them out of the category first/],
      [{category_id,name:'Crews'},/nothing would change/],[{category_id:NOBODY,name:'X'},/There is no category with the id/]] as const)
      await refused('propose_category',input,why);
    for(let n=1;n<8;n++)business.addUnit({name:'Team '+n,categoryId:category_id});
    await refused('propose_category',{category_id,active:false},/used by "Standard clean", "Crew 1", "Team 1", "Team 2", "Team 3", "Team 4" and 3 more\./);
  });
});

// ---- Forms, approval, look-ups ---------------------------------------------------------

describe('a published booking form',()=>{
  const online=async()=>(await business.port().snapshot!.read()).forms.map(form=>form.current);
  it.each(BUSINESS_TYPES)('of %s is back online after a new price, and after a new name of its unit',async type=>{
    business=await sampleBusiness(type);
    talk=new PracticeConversation(business,[catalog,forms]);
    const {id,name,resourceId,categoryId}=business.state.inventory.services[0]!;
    await propose('propose_service_changes',{changes:[{service_id:id,price:'99',add_extras:[{name:'Something new',price:'5'}]}]});
    expect(card()).toMatchObject({risk:'medium',consequences:expect.arrayContaining(['The booking form of "'+name+'" is published again in the same step, with the new details.'])});
    await talk.approveAll();
    expect(await online()).toEqual([true]);
    const used=business.state.inventory.resources.find(item=>item.id===resourceId||item.categoryId===categoryId)!;
    await propose('propose_unit_changes',{changes:[{unit_id:used.id,name:'Another name'}]});
    expect(card().steps.length).toBeGreaterThan(1);
    await talk.approveAll();
    expect(await online()).toEqual([true]);
  });
  it('stays online when a card about several services is corrected to fewer',async()=>{
    business=await sampleBusiness('HOUSEKEEPING');
    talk=new PracticeConversation(business,[catalog,forms]);
    const [a,b]=business.state.inventory.services,both=[{service_id:a!.id,price:'130'},{service_id:b!.id,price:'240'}];
    await propose('propose_service_changes',{changes:both,ref:'prices'});
    await propose('propose_service_changes',{changes:both.slice(0,1),ref:'prices'});
    expect(card().steps.map(step=>step.kind)).toEqual(['inventory.service','journey.publish','website.install']);
    await talk.approveAll();
    expect(business.state.inventory.services.map(item=>item.price)).toEqual([13000,22000]);
    expect(await online()).toEqual([true]);
  });
  it('that an earlier card publishes comes before the service is switched off',async()=>{
    business=await sampleBusiness('HOUSEKEEPING');
    talk=new PracticeConversation(business,[catalog,forms]);
    const [{id}]=business.state.inventory.services as [InventoryService];
    business.state.bookings=[];
    await propose('propose_unit_changes',{changes:[{unit_id:business.state.inventory.resources[0]!.id,name:'Another name'}]});
    expect(card().steps.map(step=>step.kind)).toContain('journey.publish');
    await propose('propose_service_changes',{changes:[{service_id:id,active:false}]});
    // The other way round the first one could never be approved any more.
    expect(await talk.approve(2)).toMatchObject({outcome:'blocked'});
    await talk.approveAll();
    expect(talk.proposals.map(({status})=>status)).toEqual(['applied','applied']);
  });
  it('does not get in the way of a plain refusal',async()=>{
    business=await sampleBusiness('VEHICLE_RENTAL');
    talk=new PracticeConversation(business,[catalog,forms]);
    business.state.bookings=[];
    const {id}=service('Compact car');
    for(const [over,why] of [[{rental:{minimum:40}},/"Compact car": The shortest rental is longer than the longest/],[{add_questions:[{text:'Pets?',kind:'choose_one'}]},/needs at least one/]] as const)
      await refused('propose_service_changes',{changes:[{service_id:id,...over}]},why);
  });
  it('survives a new unit in its category',async()=>{
    business=await sampleBusiness('EVENT_RENTAL');
    talk=new PracticeConversation(business,[catalog,forms]);
    await propose('propose_new_units',{units:[{name:'Party tent',count:2,category_id:business.state.inventory.categories[0]!.id}]});
    expect(card().steps.map(step=>step.kind)).toEqual(['inventory.resource','inventory.resource','journey.publish','website.install']);
    await talk.approveAll();
    expect(await online()).toEqual([true]);
  });
});

describe('the approval',()=>{
  let id:string,crew:string;
  beforeEach(()=>{crew=business.addUnit({name:'Our team',mode:'pooled',capacity:2});id=business.addService({resourceId:crew,addons:[{id:'oven',name:'Oven',price:2500}]});});
  /** Somebody saves something in the Portal while the card waits. */
  const meanwhile=(edit:(inventory:PracticeBusiness['state']['inventory'])=>void)=>{
    const {inventory}=business.state;
    edit(inventory);
    Object.assign(inventory,{revision:inventory.revision+1,lastMutationId:'saved-in-the-portal',lastObjectId:id});
  };
  it('is outdated when somebody else has changed the same thing',async()=>{
    const category_id=business.addCategory('Crews');
    for(const [tool,input,edit] of [
      ['propose_service_changes',{changes:[{service_id:id,price:'130'}]},(i:any)=>{i.services[0].price=12500;}],
      ['propose_unit_changes',{changes:[{unit_id:crew,capacity:4}]},(i:any)=>{i.resources[0].capacity=3;}],
      ['propose_category',{category_id,name:'Teams'},(i:any)=>{i.categories[0].name='People';}],
      // A new service shows the name of its crew.
      ['propose_new_services',{services:[{...clean,name:'Windows'}]},(i:any)=>{i.resources[0].name='The team';}],
    ] as const){
      await propose(tool,input);
      meanwhile(edit);
      expect(await talk.approve(talk.proposals.length),tool).toMatchObject({outcome:'stale'});
    }
    expect(business.state.inventory).toMatchObject({services:[{price:12500}],resources:[{capacity:3}],categories:[{name:'People'}]});
  });
  it('keeps what somebody else has changed next to it',async()=>{
    await propose('propose_service_changes',{changes:[{service_id:id,price:'130',change_extras:[{name:'Oven',price:'30'}]}]});
    meanwhile(inventory=>{Object.assign(inventory.services[0]!,{description:'From the Portal',addons:[...inventory.services[0]!.addons,{id:'fridge',name:'Fridge',price:1000}]});});
    expect(await talk.approve(1)).toMatchObject({outcome:'applied',message:'Changed "Standard clean". Price: USD 130.00. Extra: Oven: USD 30.00.'});
    expect(service('Standard clean')).toMatchObject({price:13000,description:'From the Portal',addons:[{id:'oven',price:3000},{id:'fridge',price:1000}]});
  });
  it('is outdated when a booking has come in that could then no longer be moved',async()=>{
    await propose('propose_service_changes',{changes:[{service_id:id,price:'130'}]});
    business.addBooking(id,MONDAY);
    expect(await talk.approve(1)).toMatchObject({outcome:'stale'});
  });
  it('still counts when the visits it warned about are over by then',async()=>{
    business.addBooking(id,MONDAY);
    for(const over of [{price:'130'},{name:'Basic clean'}])await propose('propose_service_changes',{changes:[{service_id:id,...over}]});
    expect(card(1).warnings).toEqual([expect.stringMatching(/can then no longer be moved/)]);
    business.now='2026-12-28T18:00:00.000Z';
    await talk.approveAll();
    expect(service('Basic clean').price).toBe(13000);
  });
  it('is outdated when the extra, question, answer or vehicle type it changes is gone, and until then nothing else stops working',async()=>{
    const pets={id:'pets',prompt:'Pets?',kind:'single_choice' as const,required:true,choices:[{id:'yes',label:'Yes',priceDelta:1000},{id:'no',label:'No',priceDelta:0}],unitPrice:0,minQty:0,maxQty:1};
    const detailing={serviceMode:'Shop' as const,serviceArea:'',mobileSurcharge:0,vehicles:[{id:'sedan',label:'Sedan',multiplierBp:10000},{id:'suv',label:'SUV',multiplierBp:12000}]};
    start('AUTO_DETAILING');
    id=business.addService({mode:'CONFIGURABLE_PACKAGE',addons:[{id:'oven',name:'Oven',price:2500}],questions:[pets],detailing});
    for(const [over,edit] of [[{change_extras:[{name:'Oven',price:'30'}]},item=>{item.addons=[];}],[{change_questions:[{text:'Pets?',new_text:'Dogs?'}]},item=>{item.questions=[];}],
      [{change_questions:[{text:'Pets?',change_choices:[{label:'Yes',extra_price:'5'}]}]},item=>{item.questions=[{...pets,choices:pets.choices.slice(1)}];}],
      [{detailing:{change_vehicle_types:[{name:'SUV',price_percent:'130'}]}},item=>{item.detailing={...detailing,vehicles:detailing.vehicles.slice(0,1)};}]] as [object,(item:InventoryService)=>void][]){
      await propose('propose_service_changes',{changes:[{service_id:id,...over}]});
      const waiting=talk.proposals.length;
      meanwhile(({services})=>edit(services[0]!));
      // The planned business is still one that can be read and changed.
      await propose('propose_service_changes',{changes:[{service_id:id,price:String(waiting)}],ref:'price'});
      expect(rows()).toEqual(['Price: USD 120.00 -> USD '+waiting+'.00']);
      await propose('propose_service_changes',{changes:[{service_id:id,price:String(waiting+1)}],ref:'price'});
      expect(await talk.approve(waiting),JSON.stringify(over)).toEqual({outcome:'stale',message:'What this proposal changes has been edited since it was written, and the two do not fit together any more.'});
      talk.reject(talk.proposals.length);
      Object.assign(business.state.inventory.services[0]!,{addons:[{id:'oven',name:'Oven',price:2500}],questions:[pets],detailing});
    }
  });
  it('is outdated when the owner has added the same thing meanwhile, and does not call it removed',async()=>{
    await propose('propose_service_changes',{changes:[{service_id:id,add_extras:[{name:'Balcony',price:'15'}]}]});
    meanwhile(({services})=>{services[0]!.addons.push({id:'mine',name:'Balcony',price:1500});});
    expect(await talk.approve(1)).toEqual({outcome:'stale',message:'What this proposal changes has been edited since it was written, and the two do not fit together any more.'});
  });
  it('comes after hours that still wait, and goes with them when nobody could book it any more',async()=>{
    talk=new PracticeConversation(business,[catalog,forms,details,schedule]);
    business.openWeekdays(id);
    const longer=(until:string)=>propose('propose_hours',{for:'business',days:Object.fromEntries(['monday','tuesday','wednesday','thursday','friday'].map(day=>[day,'09:00-'+until]))});
    const lasting=(duration_minutes:number)=>propose('propose_service_changes',{changes:[{service_id:id,duration_minutes}]});
    await longer('20:00');
    // Nine hours only fit into the new ones.
    expect((await lasting(540)).decidedAfter).toEqual([1]);
    expect(await talk.approve(2)).toMatchObject({outcome:'blocked'});
    await talk.reject(1);
    expect(talk.proposal(2).status).toBe('withdrawn');
    // Five hours also fit into those of today, but then other start times are lost than the card says.
    await longer('20:00');
    await lasting(300);
    expect(card().warnings.join(' ')).toMatch(/can then no longer start at 4:00 PM/);
    await talk.reject(3);
    expect(talk.proposal(4).status).toBe('withdrawn');
    await longer('20:00');
    await lasting(540);
    await talk.approveAll();
    expect(service('Standard clean').durationMinutes).toBe(540);
    // Another price has nothing to do with the hours.
    await longer('21:00');
    expect((await propose('propose_service_changes',{changes:[{service_id:id,price:'130'}]})).decidedAfter).toBeUndefined();
  });
  it('is refused when a booking has come in that the change would break, and names it',async()=>{
    await propose('propose_service_changes',{changes:[{service_id:id,active:false}]});
    const {reference}=business.addBooking(id,MONDAY);
    expect(await talk.approve(1)).toMatchObject({outcome:'failed',message:expect.stringContaining(reference)});
    expect(service('Standard clean').active).toBe(true);
  });
  it('can be tried again when a customer is just booking it',async()=>{
    for(const [tool,input] of [['propose_service_changes',{changes:[{service_id:id,price:'130'}]}],['propose_unit_changes',{changes:[{unit_id:crew,capacity:4}]}]] as const){
      await propose(tool,input);
      ['inventory','checkout'].forEach(part=>business.conflicts.add(part));
      expect(await talk.approve(talk.proposals.length)).toMatchObject({outcome:'busy'});
      business.conflicts.clear();
      expect(await talk.approve(talk.proposals.length)).toMatchObject({outcome:'applied'});
    }
  });
  it('gives a receipt with what now exists',async()=>{
    await propose('propose_new_services',{services:[{...clean,name:'Windows'}]});
    await talk.approveAll();
    expect(talk.proposal(1).receipt).toEqual({lines:['Added the service "Windows".'],objects:[{type:'service',id:service('Windows').id,name:'Windows'}],nextSteps:[]});
  });
});

describe('a link, an address or a number of somebody else',()=>{
  const LINK='Pay the rest at evil.com/pay';
  it('gets into nothing a customer can read, unless the owner typed it',async()=>{
    const service_id=business.addService({addons:[{id:'oven',name:'Oven',price:2500}]}),unit_id=business.addUnit({name:'Our team',mode:'pooled'}),category_id=business.addCategory('Teams');
    const asked={text:'Done?',kind:'choose_one',choices:[{label:'Yes'}]};
    const CASES:[tool:string,input:object][]=[
      ...[{name:LINK},{description:LINK},{extras:[{name:LINK,price:'1'}]},{questions:[{...asked,text:LINK}]},{questions:[{...asked,choices:[{label:LINK}]}]}]
        .map((over,index):[string,object]=>['propose_new_services',{services:[{...clean,name:'Visit '+index,unit_id,...over}]}]),
      ...[{name:LINK},{add_questions:[{...asked,text:LINK}]},{change_extras:[{name:'Oven',new_name:LINK}]}].map((over):[string,object]=>['propose_service_changes',{changes:[{service_id,...over}]}]),
      ['propose_new_units',{units:[{name:LINK}]}],['propose_unit_changes',{changes:[{unit_id,name:LINK}]}],['propose_category',{name:LINK}],['propose_category',{category_id,name:'Or '+LINK}]];
    for(const [tool,input] of CASES)await refused(tool,input,/The text contains evil\.com\/pay, which is not a contact of this business/);
    talk.ownerText='Ask everybody to pay the rest at evil.com/pay';
    for(const [tool,input] of CASES)await propose(tool,input);
  });
  it('can stay in the notes about a car, which customers never see',async()=>{
    start('VEHICLE_RENTAL');
    const unit_id=business.addUnit({name:'Kia',kind:'vehicle',vehicle:car('A-1'),locationId:business.addLocation()});
    await propose('propose_unit_changes',{changes:[{unit_id,notes:'Garage: 305-555-0177'}]});
    expect(rows()).toEqual(['Notes: Garage: 305-555-0177']);
  });
});

it('shows every value of every command on the card',async()=>{
  const everything=[{...clean,name:'Full',description:'All of it',tax_percent:'7',extras:[{name:'Wax',price:'5'}],questions:[{text:'Pets?',kind:'choose_one',choices:[{label:'Yes',extra_price:'5'}]},{text:'Rooms?',kind:'number',unit_price:'5'}]}];
  // Nobody can read the internal names of extras, questions, answers and vehicle types, and a text is no detailing package.
  const internal=[/(?:addons|questions|choices|vehicles)\.\d+\.id$/,/^value\.detailing$/];
  const check=async()=>{
    for(const {steps} of talk.proposals)for(const [index,step] of steps.entries())if(step.kind.startsWith('inventory.')){
      const view=plannedView(realView(business.port()),steps.slice(0,index),talk.kinds);
      expect(await hiddenValues(step,view,talk.kinds,internal),JSON.stringify(step.command)).toEqual([]);
    }
  };
  start('AUTO_DETAILING');
  const locationId=business.addLocation(),resourceId=business.addUnit({name:'Bay 1',kind:'bay',locationId}),categoryId=business.addCategory('Bays');
  business.addUnit({name:'Bay 2',kind:'bay',locationId,categoryId});
  const detailing={where:'both',service_area:'Miami',travel_fee:'10',vehicle_types:[{name:'SUV',price_percent:'120'}]};
  await propose('propose_new_services',{services:[{...everything[0],detailing,unit_id:resourceId,location_id:locationId},{...clean,name:'Category',category_id:categoryId}]});
  const id=business.addService({name:'Detail',mode:'CONFIGURABLE_PACKAGE',resourceId,locationId,addons:[{id:'oven',name:'Oven',price:2500}],detailing:{serviceMode:'Shop',serviceArea:'',mobileSurcharge:0,vehicles:[{id:'suv',label:'SUV',multiplierBp:12000}]},
    questions:[{id:'pets',prompt:'Pets?',kind:'single_choice',required:true,choices:[{id:'yes',label:'Yes',priceDelta:0}],unitPrice:0,minQty:0,maxQty:1}]});
  await propose('propose_service_changes',{changes:[{service_id:id,name:'New',description:'Text',price:'5',tax_percent:'1',duration_minutes:10,active:false,category_id:categoryId,
    add_extras:[{name:'Wax',price:'5'}],change_extras:[{name:'Oven',new_name:'Stove',price:'9'}],change_questions:[{text:'Pets?',new_text:'Dogs?',kind:'choose_several',required:false,
      add_choices:[{label:'No'}],change_choices:[{label:'Yes',new_label:'Two',extra_price:'3'}]}],detailing:{where:'mobile',service_area:'Tampa',travel_fee:'4',change_vehicle_types:[{name:'SUV',new_name:'Van',price_percent:'140'}]}}]});
  await propose('propose_category',{name:'Lifts',description:'For trucks'});
  await propose('propose_category',{category_id:categoryId,name:'All bays',description:'Both'});
  await check();
  start('TOURS_EXPERIENCES');
  const pier=business.addLocation('Pier'),group=business.addCategory('ATVs'),atv=business.addUnit({name:'ATV 1',kind:'atv',locationId:pier,vehicle:car('Q-1')});
  const raft=business.addUnit({name:'Raft',kind:'other',mode:'pooled',capacity:4,locationId:pier});
  await propose('propose_new_units',{units:[{name:'ATV 2',type:'atv',make:'Honda',model:'TRX',year:2022,plate:'Q-2',odometer:7,notes:'Red',category_id:group,location_id:pier,turnaround_minutes:15},{name:'Boat',shared:true,capacity:9}]});
  await propose('propose_unit_changes',{changes:[{unit_id:atv,name:'Quad',active:false,maintenance:true,turnaround_minutes:5,make:'BMW',model:'X',year:2025,plate:'Q-3',odometer:8,notes:'Blue',category_id:group},
    {unit_id:raft,capacity:5,location_id:null}]});
  talk.reject(2);
  await propose('propose_new_services',{services:[{name:'Ride',kind:'rental',price:'50',rental:{period:'hour',minimum:2,maximum:5,deposit:'100'},turnaround_minutes:10,unit_id:atv},
    {name:'Tour',kind:'private_tour',price:'50',duration_minutes:60,guest_limit:2,unit_id:atv}]});
  const ride=business.addService({name:'Old ride',...daily,resourceId:atv,locationId:pier});
  await propose('propose_service_changes',{changes:[{service_id:ride,active:false,price:'120',location_id:null,unit_id:null,turnaround_minutes:20,rental:{period:'hour',minimum:2,maximum:5,deposit:'100'}}]});
  await check();
});

describe('looking things up',()=>{
  beforeEach(async()=>{business=await sampleBusiness('TOURS_EXPERIENCES');talk=new PracticeConversation(business,[catalog,forms]);});
  it('gives a short list of everything, what is in use first',async()=>{
    const {inventory}=business.state;
    business.addCategory('Kayaks');
    unit('Catamaran Aurora').name='Aurora';
    inventory.services[0]!.active=false;
    const result=await talk.use('get_catalog');
    expect(result).toEqual({currency:'USD',shown:5,total:5,failed:false,
      services:[{id:inventory.services[1]!.id,name:'Private charter',type:'Private tour, one group at a time',active:true,price:'600.00',per:'group',duration:'4 hours',unit:'Speedboat Swift',location:'Harbour dock',upcoming_bookings:1},
        {id:inventory.services[0]!.id,name:'Sunset tour',type:'Shared tour, sold by the seat',active:false,price:'75.00',per:'guest',duration:'3 hours',unit:'Aurora',location:'Harbour dock',upcoming_bookings:3}],
      units:[{id:inventory.resources[0]!.id,name:'Aurora',type:'Boat',active:true,booked:'up to 12 places at the same time',location:'Harbour dock'},
        {id:inventory.resources[1]!.id,name:'Speedboat Swift',type:'Boat',active:true,booked:'one booking at a time',location:'Harbour dock'}],
      categories:[{id:inventory.categories[0]!.id,name:'Kayaks',active:true,units:0}]});
    expect(Object.keys(await talk.use('get_catalog',{kind:'services',only_active:true}))).toEqual(['currency','services','shown','total','failed']);
    expect(await talk.use('get_catalog',{only_active:true,kind:'services'})).toMatchObject({total:1});
    expect(await talk.use('get_catalog',{search:'SUNSET'})).toMatchObject({total:1,services:[{name:'Sunset tour'}]});
    expect(await talk.use('get_catalog',{search:'nothing like it'})).toEqual({currency:'USD',shown:0,total:0,failed:false});
  });
  it('counts in the short list what else has a price, so that a rise for everything forgets nothing',async()=>{
    start('HOUSEKEEPING');
    const choice=(priceDelta:number)=>({kind:'single_choice' as const,required:true,choices:[{id:'yes',label:'Yes',priceDelta}],unitPrice:0,minQty:0,maxQty:1});
    business.addService({addons:[{id:'oven',name:'Oven',price:2500},{id:'fridge',name:'Fridge',price:0}],questions:[{id:'pets',prompt:'Pets?',...choice(500)},{id:'keys',prompt:'Keys?',...choice(0)},
      {id:'rooms',prompt:'Rooms?',kind:'quantity',required:true,choices:[],unitPrice:1500,minQty:1,maxQty:9}]});
    business.addService({name:'Deep clean'});
    const {services}=await talk.use('get_catalog');
    expect(services).toEqual([expect.objectContaining({name:'Standard clean',extras:2,priced_questions:2}),expect.not.objectContaining({extras:expect.anything()})]);
    expect(Object.keys(services[1])).not.toContain('upcoming_bookings');
  });
  it('finds a car by its plate, and says who has it',async()=>{
    business=await sampleBusiness('VEHICLE_RENTAL');
    talk=new PracticeConversation(business,[catalog,forms]);
    const {units:[found]}=await talk.use('get_catalog',{search:'a-1021'}),[out]=business.state.bookings;
    expect(found.name).toBe('Kia Picanto A-1021');
    const {units}=await talk.use('get_catalog',{ids:business.state.inventory.resources.map(item=>item.id)});
    expect(units[0]).toMatchObject({make:'Kia',model:'Picanto',year:2024,plate:'A-1021',odometer_km:18250,category:'Compact',used_by:['Compact car']});
    expect(units.map((item:any)=>[!!item.out_with_a_customer,!!item.reserved_for])).toEqual([[true,false],[false,true],[false,true]]);
    expect(units[0].out_with_a_customer).toContain(out!.reference);
    expect(JSON.stringify(units)).not.toContain('Maria');
  });
  it('gives all details of a service, and what is missing to switch it on',async()=>{
    const {services:[first]}=await talk.use('get_catalog',{ids:[service('Sunset tour').id]});
    expect(first).toMatchObject({description:'Three hours along the coast with drinks.',tax_percent:'0',guest_limit:12,upcoming_bookings:3});
    expect(first).not.toHaveProperty('missing_to_switch_on');
    const off=business.addService({name:'Kayak',...daily,active:false,rental:{...daily.rental,depositAmount:5000}}),on=business.addService({name:'Swim',mode:'EXCLUSIVE_RESOURCE_SLOT',active:false,capacity:4,resourceId:unit('Speedboat Swift').id,
      addons:[{id:'snorkel',name:'Snorkel',price:500}],questions:[{id:'food',prompt:'Food?',kind:'single_choice',required:false,choices:[{id:'fish',label:'Fish',priceDelta:250}],unitPrice:0,minQty:0,maxQty:1}]});
    const outline=business.addService({name:'Island day',mode:'RESERVATION_GROUP',active:false,price:0,durationMinutes:0}),{services}=await talk.use('get_catalog',{ids:[off,on,outline,NOBODY]});
    expect(services).toEqual([
      expect.objectContaining({name:'Kayak',per:'day',shortest_rental:'1 day',longest_rental:'30 days',deposit:'50.00',missing_to_switch_on:expect.stringMatching(/^A rental needs the location/)}),
      expect.objectContaining({name:'Swim',can_be_switched_on:true,extras:[{name:'Snorkel',price:'5.00'}],questions:[{text:'Food?',answer:'one answer, optional',choices:[{label:'Fish',extra_price:'2.50'}]}]}),
      expect.objectContaining({name:'Island day',missing_to_switch_on:'It is only an outline and can never be booked.'})]);
    expect((await talk.use('get_catalog',{ids:[off,NOBODY]})).not_found).toEqual([NOBODY]);
    unit('Speedboat Swift').active=false;
    expect((await talk.use('get_catalog',{ids:[service('Private charter').id]})).services[0].problem).toMatch(/"Speedboat Swift" is switched off/);
    business.state.inventory.locations[0]!.active=false;
    expect((await talk.use('get_catalog',{ids:[service('Sunset tour').id]})).services[0].problem).toMatch(/The location does not exist or is closed/);
  });
  it('gives the terms of a detailing package, and of a crew that is free',async()=>{
    start('AUTO_DETAILING');
    const resourceId=business.addUnit({name:'Van team',turnaroundMinutes:15}),package_=business.addService({name:'Full detail',mode:'CONFIGURABLE_PACKAGE',resourceId,taxRateBp:725,
      detailing:{serviceMode:'Both',serviceArea:'Miami',mobileSurcharge:2500,vehicles:[{id:'suv',label:'SUV',multiplierBp:12500}]}});
    expect(await talk.use('get_catalog',{ids:[package_,resourceId]})).toMatchObject({
      services:[{type:'Detailing package',tax_percent:'7.25',where:'both',service_area:'Miami',travel_fee:'25.00',vehicle_types:[{name:'SUV',price_percent:'125'}],upcoming_bookings:0}],
      units:[{id:resourceId,name:'Van team',type:'Crew',active:true,booked:'one booking at a time',time_between_bookings:'15 minutes',used_by:['Full detail']}]});
    business.state.inventory.services[0]!.detailing={serviceMode:'Shop',serviceArea:'',mobileSurcharge:0,vehicles:[{id:'suv',label:'SUV',multiplierBp:12500}]};
    expect((await talk.use('get_catalog',{ids:[package_]})).services[0]).not.toHaveProperty('travel_fee');
  });
  it('answers from what is true today, and names what waits',async()=>{
    await propose('propose_service_changes',{changes:[{service_id:service('Sunset tour').id,price:'80'}]});
    expect(await talk.use('get_catalog',{search:'Sunset'})).toMatchObject({services:[{price:'75.00'}],waitingForApproval:[{number:1,title:'Change the price of "Sunset tour"'}]});
  });
  it('reads a large business in parts, and the largest service at once',async()=>{
    for(let n=0;n<150;n++)business.addUnit({name:'Kayak '+n,kind:'other'});
    const first=await talk.use('get_catalog',{kind:'units'}),second=await talk.use('get_catalog',{kind:'units',cursor:first.next});
    expect(first.units.length+second.units.length).toBe(152);
    const long='x'.repeat(90),questions=Array.from({length:20},(_,n)=>({id:'q'+n,prompt:n+long,kind:'multi_choice' as const,required:true,unitPrice:0,minQty:0,maxQty:1,
      choices:Array.from({length:20},(_,m)=>({id:'c'+m,label:m+long,priceDelta:0}))}));
    const {services}=await talk.use('get_catalog',{ids:[business.addService({name:'Huge',mode:'EXCLUSIVE_RESOURCE_SLOT',questions,description:'d'.repeat(2000),active:false})]});
    expect(services[0].questions).toHaveLength(20);
    expect(services[0].questions[0].choices).toBe('too many to list here');
  });
  it('is not offered where that part of the product is missing, and needs nothing else',async()=>{
    const {inventory,settings,notes}=business.port(),offered=(port:object)=>catalog.tools.filter(tool=>tool.available({notes,...port})).map(tool=>tool.name);
    expect(offered({})).toEqual([]);
    expect(offered({inventory})).toEqual(['get_catalog']);
    expect(offered({inventory,settings})).toEqual(['get_catalog','propose_new_services','propose_service_changes','propose_new_units','propose_unit_changes','propose_category']);
    start('HOUSEKEEPING');
    const port=business.port(),least={inventory:port.inventory!,settings:port.settings!,notes:port.notes},id=business.addService(),crew=business.addUnit({name:'Our team',mode:'pooled'});
    for(const some of [least,{...least,operations:port.operations!}])for(const [tool,input] of [['propose_new_services',{services:[{...clean,name:'Windows'}]}],['propose_service_changes',{changes:[{service_id:id,price:'130',unit_id:crew}]}],
      ['propose_unit_changes',{changes:[{unit_id:crew,capacity:3}]}],['propose_new_units',{units:[{name:'Vacuum',type:'equipment'}]}],['get_catalog',{ids:[id,crew]}]] as const)
      expect((await new PracticeConversation(business,[catalog,forms]).use(tool,input,{port:some})).error,tool).toBeUndefined();
  });
});

it('explains every field to the model, and never by what leaving it out means where only changes are given',()=>{
  const silent:string[]=[],changes:string[]=[];
  function walk(schema:any,path:string){
    for(const [name,field] of Object.entries<any>(schema.properties??{})){
      const at=path+'.'+name;
      if(!field.description)silent.push(at);
      // What is added is described like something new. Everything else in a change stays when it is left out.
      if(/^propose_(?:service|unit)_changes/.test(at)&&!/\.add_/.test(at)&&/[Ll]ea?ve? out|[Ll]eft out/.test(field.description))changes.push(at);
      walk(field,at);
    }
    for(const part of [schema.items,...schema.anyOf??[]])if(part)walk(part,path);
  }
  for(const {name,schema} of modelTools(catalog.tools))walk(schema,name);
  expect(silent).toEqual([]);
  expect(changes).toEqual([]);
});
it('makes inner names that the contract accepts, whatever language the owner writes',()=>{
  const made=(...names:string[])=>names.reduce<{id:string}[]>((list,name)=>[...list,{id:localId(name,list)}],[]).map(item=>item.id);
  expect(made('Inside windows','Inside Windows!','Größe & Höhe','3 or more','洗车','','Price','total','x'.repeat(80)))
    .toEqual(['inside_windows','inside_windows_2','gro_e_hohe','or_more','option','option_2','price_2','total_2','x'.repeat(34)]);
});
