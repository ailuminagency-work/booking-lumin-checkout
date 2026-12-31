import {existsSync,readdirSync,readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
import {ASSISTANT_LIMITS as LIMIT,AssistantCatalogSource,CalendarSchedule,InventoryService,ownerSetupQuestions,type BusinessType} from '@lumin/contracts';
import {JourneyDocument} from '@lumin/workflow';
import {CAPABILITIES,capabilitiesHere} from '../capabilities';
import {modelTools} from '../engine';
import {SYSTEM_PROMPT} from '../prompt';
import {PracticeBusiness} from '../testing/business';
import {PracticeConversation} from '../testing/conversation';
import {addDays} from '../time';
import {WAY_OUT} from './business';
import {AREAS} from './index';
import {GUIDE,guide,type GuideTopic} from './guide';
import {LANGUAGES} from './messages-core';

const names=Object.keys(GUIDE) as GuideTopic[],topics=names.map(topic=>({topic,...GUIDE[topic] as {title:string;portal:readonly string[];text:string}}));
const talk=(type:BusinessType='HOUSEKEEPING')=>new PracticeConversation(new PracticeBusiness(type),[guide]);
const TOOLS=AREAS.flatMap(area=>area.tools.map(tool=>tool.name));

// ---- The tool -----------------------------------------------------------------

it('lists the topics and opens each of them',async()=>{
  const conversation=talk(),{topics:list}=await conversation.use('how_to');
  expect(list).toEqual(topics.map(({topic,title})=>({topic,title})));
  expect(new Set(topics.map(item=>item.title)).size).toBe(names.length);
  for(const {topic,title,text} of topics)expect(await conversation.use('how_to',{topic})).toEqual({topic,title,text,failed:false});
});
it('tells the model in one line what every topic is about',()=>{
  const [tool]=modelTools(guide.tools),{enum:choices,description}=(tool!.schema.properties as {topic:{enum:string[];description:string}}).topic;
  expect(choices).toEqual(names);
  for(const {topic,title} of topics)expect(description.split('\n')).toContain(topic+': '+title);
});
it('works for explanations only, for every kind of business, and before anything is connected',async()=>{
  const business=new PracticeBusiness('EVENT_RENTAL'),{notes}=business.port();
  expect(guide.tools.every(tool=>tool.available({notes}))).toBe(true);
  const talk=new PracticeConversation(business,[guide]);
  expect(await talk.use('how_to',{topic:'rentals'},{mode:'explain',port:{notes}})).toMatchObject({topic:'rentals',failed:false});
});
it('says which topics there are when it is asked for another one',async()=>{
  const answer=await talk().use('how_to',{topic:'coupons'});
  expect(answer.failed).toBe(true);
  expect(JSON.stringify(answer)).toContain('discounts');
});

// ---- The texts ----------------------------------------------------------------

const JARGON=new RegExp('\\b(?:revisions?|idempoten\\w*|uuids?|APIs?|SQL|JSON|endpoints?|payloads?|webhooks?|tenants?|staging|backend|database|'+
  'minor units?|basis points?)\\b','i');
it.each(topics)('$topic is short and in plain words',({title,text})=>{
  expect(title.length).toBeLessThanOrEqual(110);
  expect(text.length).toBeLessThanOrEqual(1800);
  expect(title+' '+text).not.toMatch(JARGON);
  expect(text).not.toMatch(/undefined|\s\n/);
});
it.each(topics)('$topic names only tools and topics that exist',({text})=>{
  for(const [tool] of text.matchAll(/\b(?:how_to|(?:get|list|find|check|read|propose|withdraw)_[a-z_]+)/g))expect(TOOLS).toContain(tool);
  for(const [,list] of text.matchAll(/\btopics? ([a-z_]+(?:, [a-z_]+)*(?: and [a-z_]+)?)/g))
    for(const topic of list!.split(/, | and /))expect(names).toContain(topic);
});
it('has every topic that another tool sends the model to',()=>{
  const here=new URL('.',import.meta.url),files=readdirSync(here).filter(file=>file.endsWith('.ts')&&!file.endsWith('.test.ts'));
  const texts=files.map(file=>readFileSync(new URL(file,here),'utf8')).join('\n');
  for(const [,topic] of texts.matchAll(/how_to, topic ([a-z_]+)/g))expect(names).toContain(topic);
});
it('mentions every tool that can change something, so that the model knows what it can offer',()=>{
  const everything=topics.map(item=>item.text).join('\n');
  for(const tool of TOOLS.filter(name=>name.startsWith('propose_')))expect(everything).toContain(tool);
});

/** Everything the owner of a connected business can see. `&` is written differently in the source. */
const PORTAL=(()=>{
  const source=new URL('../../../../apps/portal/src/',import.meta.url);
  const files=readdirSync(new URL('connected/',source)).filter(file=>file.endsWith('.tsx')&&!file.includes('.test.')).map(file=>'connected/'+file);
  // The pages of the menu, the shell around them, and the media library, which the connected Portal shares with the demo.
  return [...files,'components/Layout.tsx','components/PortalRoutes.tsx','pages/MediaAssets.tsx'].map(file=>readFileSync(new URL(file,source),'utf8')).join('\n')
    .replaceAll('&amp;','&');
})();
/** As a whole label between quotes or tags, not as part of a sentence. A symbol such as ▷ or ✓ may stand in front of it. */
const isLabel=(name:string)=>new RegExp('[\'"`>]\\s*(?:[▷✓+]\\s+)?'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s*[\'"`<{]').test(PORTAL);
it.each(topics)('$topic quotes only names that the Portal really shows',({text,portal})=>{
  expect([...new Set([...text.matchAll(/"([^"\n]*)"/g)].map(match=>match[1]))].sort()).toEqual([...portal].sort());
  expect(portal.filter(name=>!isLabel(name))).toEqual([]);
  // These are in the menu of the demo, but not in that of a connected business.
  expect(portal.filter(name=>['Dashboard','Media','Workforce','Documents','Communications','Policies & Agreements'].includes(name))).toEqual([]);
});
it('sends the owner only to screens that the menu of a connected business has',()=>{
  const layout=readFileSync(new URL('../../../../apps/portal/src/components/Layout.tsx',import.meta.url),'utf8');
  const connected=readFileSync(new URL('../../../../apps/portal/src/connected/ConnectedPortal.tsx',import.meta.url),'utf8');
  const menu=[...layout.matchAll(/\{ to: "([^"]+)", label: "([^"]+)"/g)].map(([,path,label])=>({path:path!,label:label!}));
  // The demo has more screens. A line of the guide begins with the name of the screen it is about.
  const told=[...GUIDE.portal_screens.text.matchAll(/^- "([^"]+)":/gm)].map(([,name])=>name==='Home'?'Dashboard':name!);
  expect(menu.length).toBeGreaterThan(15);
  expect(told).toEqual(menu.map(item=>item.label).filter(label=>!['Workforce','Documents','Communications'].includes(label)));
  for(const path of ['/services/resources','/media','/calendar','/calendar/availability','/customers','/leads','/analytics','/integrations','/operator'])
    expect(connected).toMatch(new RegExp("\\['[^\\]]*"+path.replace(/\//g,'\\/')+"'"));
});
it('would notice a name that the Portal does not have',()=>{
  expect(isLabel('Booking Journey')&&isLabel('Website & installation')).toBe(true);
  expect(isLabel('Refund customer')||isLabel('Booking Journ')||isLabel('Delete service')).toBe(false);
});

// ---- Facts that must not go wrong -------------------------------------------------

it('never promises that money is paid back',()=>{
  const about=/refund|\b(?:pays?|paid|give|money)\b.*\bback\b/i,sentences=(text:string)=>text.replaceAll('payments_and_refunds','').split(/(?<=[.?])\s+|\n/);
  for(const {topic,text} of topics)for(const sentence of sentences(text).filter(part=>about.test(part)))
    expect(sentence,topic).toMatch(/\b(?:never|not|no|cannot)\b|payment provider/i);
  const {text}=GUIDE.payments_and_refunds;
  expect(text).toContain('Booking Lumin never refunds.');
  expect(text.indexOf('Cancel the booking here first')).toBeGreaterThan(0);
  expect(text.indexOf('Cancel the booking here first')).toBeLessThan(text.indexOf('the owner refunds the amount at the payment provider'));
  expect(text.split('\n')[0]).toMatch(/^Today no real card can be charged/);
  // Whoever asks for a refund today has to hear as well what holds for a real payment.
  expect(text).toContain('always say both: a test payment needs none, and a real one is paid back by the owner, in the account at the payment provider.');
  for(const topic of ['payments_and_refunds','discounts'] as const)expect(GUIDE[topic].text,topic).toContain('there is nothing to pay back, not even in part');
});
it('says in the same words everywhere what is left when customers can never book on a website',()=>{
  for(const topic of ['nobody_can_book','website','tours','rentals'] as const)expect(GUIDE[topic].text,topic).toContain(WAY_OUT);
});
const KINDS:Record<BusinessType,string>={AUTO_DETAILING:'Car detailing',HOUSEKEEPING:'House cleaning',JUNK_REMOVAL:'Junk removal',
  VEHICLE_RENTAL:'Vehicle rental',EQUIPMENT_RENTAL:'Equipment rental',EVENT_RENTAL:'event rental',TOURS_EXPERIENCES:'Tours and experiences'};
it.each(Object.entries(KINDS))('says what a business of the kind %s needs first',(_type,words)=>{
  expect(GUIDE.first_steps.text.split('\n').filter(line=>line.startsWith('- ')&&line.split(':')[0]!.includes(words))).toHaveLength(1);
});
it('tells how long things are kept',()=>{
  const lines=GUIDE.privacy.text.split('\n'),about=(words:string)=>lines.find(line=>line.includes(words));
  expect(about('What you looked up')).toContain('90 days');
  expect(about('Questions and answers')).toContain('12 months');
  expect(about('The text of an email')).toContain('90 days after sending');
  expect(about('approved or rejected')).toContain('stays on record');
});

it('names the screens on which the owner sees phone numbers and email addresses in full',()=>{
  for(const shown of ['{customer.email}{customer.phone','{lead.email}{lead.phone','{b.customer.email}'])expect(PORTAL).toContain(shown);
  const line=GUIDE.privacy.text.split('\n').find(item=>item.includes('in full'));
  for(const screen of ['Customers','Leads','Bookings'])expect(line).toContain('"'+screen+'"');
});

const id='b0000000-0000-4000-8000-000000000001',many=<T>(count:number,make:(n:number)=>T)=>Array.from({length:count},(_,n)=>make(n));
const extra=(n:number)=>({id:'e'+n,name:'Extra '+n,price:100});
const question=(n:number)=>({id:'q'+n,prompt:'Question '+n,kind:'quantity',required:false,choices:[],unitPrice:0,minQty:0,maxQty:9});
const answer=(priceDelta:number)=>({...question(1),kind:'single_choice',maxQty:1,choices:[{id:'a',label:'A',priceDelta}]});
const service=(over:object)=>InventoryService.safeParse({id,name:'Clean',description:'',mode:'TIME_SLOT_SERVICE',active:true,price:100,taxRateBp:0,
  durationMinutes:60,locationId:null,resourceId:null,categoryId:null,capacity:1,turnaroundMinutes:0,addons:[],questions:[],detailing:null,rental:null,
  ...over}).success;
const detailing=(types:number,extras:number)=>service({mode:'CONFIGURABLE_PACKAGE',addons:many(extras,extra),
  detailing:{serviceMode:'Shop',serviceArea:'',mobileSurcharge:0,vehicles:many(types,n=>({id:'v'+n,label:'Type '+n,multiplierBp:10000}))}});
const trip=(mode:'SCHEDULED_CAPACITY'|'EXCLUSIVE_RESOURCE_SLOT',durationMinutes:number)=>service({mode,durationMinutes,resourceId:id,capacity:8});
const hours=(horizonDays:number,...spans:[number,number][])=>CalendarSchedule.safeParse({scope:'service',targetId:id,special:[],
  windows:spans.map(([start,end])=>({weekday:1,startMinute:start*60,endMinute:end*60})),
  policy:{leadTimeMinutes:60,horizonDays,slotIntervalMinutes:30,capacity:1,prepMinutes:0,cleanupMinutes:0,travelMinutes:0}}).success;
const form=(own:number)=>JourneyDocument.safeParse({serviceId:id,steps:many(own,n=>
  ({id:'custom_'+String(n).padStart(12,'0'),kind:'question',label:'Question',required:false,condition:null}))}).success;
/** What a text says about a limit, what the product accepts, and what it refuses. If one of these fails, the product has changed and the text has to follow. */
const LIMITS:[GuideTopic,string,boolean[],boolean[]][]=[
  ['extras_and_questions','up to 20 extras and 20 questions',[service({addons:many(20,extra),questions:many(20,question)})],
    [service({addons:many(21,extra)}),service({questions:many(21,question)})]],
  ['extras_and_questions','No answer can make the booking cheaper',[service({questions:[answer(0)]})],[service({questions:[answer(-1)]})]],
  ['detailing','up to 5 vehicle types and up to 5 extras',[detailing(5,5)],[detailing(6,5),detailing(5,6)]],
  ['services_and_prices','from 5 minutes to 24 hours',[service({durationMinutes:5}),service({durationMinutes:1440})],
    [service({durationMinutes:4}),service({durationMinutes:1441})]],
  ['services_and_prices','for shared and private trips up to 7 days',[trip('SCHEDULED_CAPACITY',10080),trip('EXCLUSIVE_RESOURCE_SLOT',10080)],
    [trip('SCHEDULED_CAPACITY',10081),trip('EXCLUSIVE_RESOURCE_SLOT',10081)]],
  ['booking_limits','1 to 365 days',[hours(1),hours(365)],[hours(0),hours(366)]],
  ['hours_and_closures','one time span for each weekday',[hours(30,[8,17])],[hours(30,[8,12],[13,17])]],
  ['hours_and_closures','They end at midnight at the latest',[hours(30,[18,24])],[hours(30,[18,26])]],
  ['booking_form','up to 10 questions or notes',[form(10)],[form(11)]],
];
const file=(source:object)=>AssistantCatalogSource.safeParse(source).success,picture=(type:string)=>file({kind:'image',src:'data:image/'+type+';base64,'+'A'.repeat(400)});
LIMITS.push(['importing_data','up to '+LIMIT.message+' characters',[file({kind:'text',text:'Wash, 40'}),file({kind:'text',text:'x'.repeat(LIMIT.message)}),picture('webp'),picture('jpeg')],
  [file({kind:'text',text:'x'.repeat(LIMIT.message+1)}),file({kind:'pdf',src:'data:application/pdf;base64,AAAA'}),file({kind:'image',src:'https://example.com/flyer.webp'})]]);
it.each(LIMITS)('%s is right about: %s',(topic,words,accepted,refused)=>{
  expect(GUIDE[topic].text).toContain(words);
  expect(accepted).not.toContain(false);
  expect(refused).not.toContain(true);
});
it('knows the languages of messages, and which businesses are never asked for the driver age that a rental needs',()=>{
  expect(GUIDE.messages.text).toContain('Seven languages are possible: English, Spanish, Portuguese, French, German, Dutch and Italian.');
  expect(LANGUAGES.map(code=>new Intl.DisplayNames(['en'],{type:'language'}).of(code)))
    .toEqual(['English','Spanish','Portuguese','French','German','Dutch','Italian']);
  const asked=(type:BusinessType)=>ownerSetupQuestions(type,{schedule:'Mixed'}).some(item=>item.key==='ageRule');
  expect(GUIDE.nobody_can_book.text).toContain('Equipment rental and event rental are never asked for it.');
  expect([asked('EQUIPMENT_RENTAL'),asked('EVENT_RENTAL'),asked('VEHICLE_RENTAL'),asked('TOURS_EXPERIENCES')]).toEqual([false,false,true,true]);
});
it('says where the gate code of a customer belongs, in the instructions as well',()=>{
  for(const text of [SYSTEM_PROMPT,GUIDE.privacy.text])expect(text).toMatch(/(?:gate|door) code [^.]*belongs in a private note on the booking/);
  expect(GUIDE.discounts.text).toMatch(/already made: the owner agrees it directly with the customer\. Offer to keep it then as a private note/);
});
it('is right that new hours and closures leave bookings as they are, and are refused while one of them does not fit',async()=>{
  const business=new PracticeBusiness('HOUSEKEEPING'),day='2026-12-28';
  const service_id=business.addService();
  business.openWeekdays(service_id);
  // From ten to twelve in New York.
  business.addBooking(service_id,day+'T15:00:00.000Z');
  const possible=async(tool:string,input:object)=>!(await new PracticeConversation(business,AREAS).use(tool,input)).failed;
  expect(GUIDE.hours_and_closures.text).toContain('Existing bookings stay as they are, and while one of them does not fit, the change is refused.');
  for(const [monday,from,fits] of [['10:00-12:00','T12:00',true],['11:00-17:00','T11:00',false]] as const)
    expect([await possible('propose_hours',{for:'business',days:{monday}}),await possible('propose_closure',{what:'business',from:day+from,to:day+'T17:00'})]).toEqual([fits,fits]);
});
it('is right that a morning and an afternoon service with the same crew leave a break between them',async()=>{
  const business=new PracticeBusiness('HOUSEKEEPING'),category_id=business.addCategory('Crews'),conversation=new PracticeConversation(business,AREAS),WEEK=['monday','tuesday','wednesday','thursday','friday'];
  business.addUnit({categoryId:category_id});
  const morning=business.addService({categoryId:category_id}),hours=(service_id:string,span:string)=>
    conversation.use('propose_hours',{for:'services',service_ids:[service_id],days:Object.fromEntries(WEEK.map(day=>[day,span]))});
  business.openWeekdays(morning);
  expect(GUIDE.hours_and_closures.text).toContain('use two services with the same units, price and duration. The present one gets the morning as its own hours');
  await hours(morning,'09:00-12:00');
  await conversation.use('propose_new_services',{services:[{name:'Standard clean, afternoon',price:'120',duration_minutes:120,category_id}],ref:'afternoon'});
  await hours('ref:afternoon','13:00-17:00');
  await conversation.approveAll();
  const starts=async(service_id:string)=>(await conversation.use('check_availability',{service_id,date:'2026-12-28'})).days[0].starts;
  expect([await starts(morning),await starts(business.state.inventory.services[1]!.id)]).toEqual([['09:00','10:00'],['13:00','14:00','15:00']]);
});
it('is right that one card can close twenty lunch breaks',async()=>{
  const business=new PracticeBusiness('HOUSEKEEPING'),[first,...more_periods]=many(LIMIT.stepsPerProposal,n=>addDays('2027-01-04',n)).map(day=>({from:day+'T12:00',to:day+'T13:00'}));
  business.openWeekdays(business.addService());
  expect(GUIDE.hours_and_closures.text).toContain('20 on one card');
  expect((await new PracticeConversation(business,AREAS).use('propose_closure',{what:'business',...first,more_periods})).failed).toBe(false);
});
it('is right that a crew can join a category at any time, but not a shared crew that has bookings',async()=>{
  const business=new PracticeBusiness('HOUSEKEEPING'),shared=business.addUnit({mode:'pooled',capacity:2}),category_id=business.addCategory('Crews');
  const crew=business.addUnit({name:'Crew 2',categoryId:category_id}),start='2026-12-28T15:00:00.000Z';
  const service_id=business.addService({resourceId:shared}),other=business.addService({name:'Deep clean',categoryId:category_id});
  const possible=()=>Promise.all(([
    ['propose_unit_changes',{changes:[{unit_id:shared,capacity:3}]}],
    ['propose_service_changes',{changes:[{service_id,unit_id:null,category_id}]}],
    ['propose_new_units',{units:[{name:'Crew 3',type:'crew',category_id}]}],
  ] as const).map(async([tool,input])=>!(await new PracticeConversation(business,AREAS).use(tool,input)).failed));
  expect(await possible()).toEqual([true,true,true]);
  business.addBooking(service_id,start,{resourceId:shared});
  business.addBooking(other,start,{resourceId:crew});
  expect(await possible()).toEqual([false,false,true]);
  expect(GUIDE.crews.text).toContain('the number of jobs of a crew cannot change, and a service cannot change to another crew or to a category');
  expect(GUIDE.crews.text).toContain('add it to the category (propose_new_units), also while there are bookings');
});
it('is right that the first services share a crew in a category, and that a second crew joins it while there are bookings',async()=>{
  const business=new PracticeBusiness('HOUSEKEEPING'),conversation=new PracticeConversation(business,AREAS),clean=(name:string)=>({name,price:'120',duration_minutes:120});
  expect(GUIDE.crews.text).toContain('The services use a category with this crew in it, so more crews can join later.');
  await conversation.use('propose_new_services',{services:[clean('Standard clean'),clean('Deep clean')],jobs_at_the_same_time:1});
  await conversation.approveAll();
  const {services:[first],resources:[crew]}=business.state.inventory,category_id=first!.categoryId;
  business.addBooking(first!.id,'2026-12-28T15:00:00.000Z',{resourceId:crew!.id});
  await conversation.use('propose_new_units',{units:[{name:'Crew 2',type:'crew',category_id}]});
  await conversation.approveAll();
  const {services,resources}=business.state.inventory;
  expect([services.length,resources.length,category_id===null]).toEqual([2,2,false]);
  expect(new Set([...services,...resources].map(item=>item.categoryId))).toEqual(new Set([category_id]));
});

// ---- What the pages of the Portal really do ----------------------------------------

it('tells apart what changes the look, the steps and the website',()=>{
  // The editor says this itself when the owner saves a design.
  expect(PORTAL).toContain('Booking rules and existing published links stay unchanged.');
  expect(GUIDE.form_design.text).toContain('It changes no form that is published or on a website.');
  expect(GUIDE.booking_form.text).toContain('Saving, publishing and the website are three things.');
  // Nothing on a page of the owner takes part in a booking, however much it looks like it.
  expect(GUIDE.website.text).toContain('Only this form is connected. You cannot connect buttons, calendars, prices or cards that the page already has.');
  const everything=topics.map(item=>item.text).join('\n');
  // The page of this name used to be an old editor. Nobody may be sent away from it again.
  expect(everything).not.toMatch(/older editor(?! for confirmations)|not there, so always send/);
});
it('says the same everywhere about bookings on a website: a preview, or test bookings where support has allowed them',async()=>{
  const SITE='https://sunny.example',business=new PracticeBusiness('HOUSEKEEPING'),talk=new PracticeConversation(business,AREAS);
  business.answers={serviceArea:'Miami Beach',durationMinutes:'120',crewCapacity:'2'};
  const id=business.addService({name:'Standard clean'});
  business.openWeekdays(id);
  await talk.use('propose_booking_form',{service_ids:[id]});await talk.approveAll();
  await talk.use('propose_website',{service_ids:[id],address:SITE});await talk.approveAll();
  const site=business.state.sites[id]!.site!;
  site.loaded=business.now;business.enabledOrigins=[SITE];business.enabledSites=[site.id];
  expect(JSON.stringify(await talk.use('get_setup_checklist',{}))).toContain('Only test bookings with simulated payments work today, on '+SITE);
  // Whoever only reads one of them must not think that a test booking is impossible, or that a real one is possible.
  const said=[SYSTEM_PROMPT,...topics.map(({text})=>text),...capabilitiesHere(AREAS.flatMap(area=>area.tools),'connected').map(({note})=>note)].flatMap(text=>text.split('\n'));
  expect(said.filter(line=>/only (?:shows )?a preview|nobody can book with it|on a website it is a preview/i.test(line))).toEqual([]);
  const about=(line:RegExp)=>said.filter(text=>line.test(text));
  for(const line of [/The form there is a preview/,/Today the code shows a preview/,/^Today no real card/,/^A preview, or/])expect(about(line).filter(text=>!/test bookings/.test(text)&&!/test bookings/.test(said[said.indexOf(text)+1]??'')),String(line)).toEqual([]);
  expect(about(/test bookings/).length).toBeGreaterThan(5);
});
it('names the documents of a booking as its page has them',()=>{
  // The page of every booking that the assistant can see, with all it is made of.
  const folder=new URL('../../../../apps/portal/src/connected/',import.meta.url),read=(file:string,seen=new Map<string,string>()):string=>{
    if(!seen.has(file)&&existsSync(new URL(file+'.tsx',folder))){
      const source=readFileSync(new URL(file+'.tsx',folder),'utf8');
      seen.set(file,source);
      for(const [,next] of source.matchAll(/^import (?!type)[^;]* from ['"]\.\/([\w-]+)['"]/gm))read(next!,seen);
    }
    return [...seen.values()].join('\n');
  };
  const page=read('OperationBookings');
  expect(page).toContain('<summary>Receipts and confirmations</summary>');
  expect(page).toMatch(/summary\.payment\.simulated&&client\.readBookingTestReceipt&&[^<]*<ConnectedBookingTestReceiptDownload/);
  expect(page).toContain('>Download test receipt</button>');
  // A separate test-only document is available on the canonical record only
  // when its owner-scoped staging client is provided. It is not a real invoice.
  expect(page).toContain('{props.testInvoices&&<ConnectedBookingTestInvoice');
  const portal=readFileSync(new URL('ConnectedPortal.tsx',folder),'utf8');
  expect(portal).toMatch(/testInvoices=\{staging&&ownerBookingApi&&typeof client\.readBookingTestInvoice==='function'&&typeof client\.issueBookingTestInvoice==='function'\?client:undefined\}/);
  expect(read('ConnectedBookingTestInvoice')).toContain('STAGING / SIMULATED PAYMENT');
  expect(read('ConnectedBookingDetail')).toContain('Test invoice');
  const said=[...topics.map(({text})=>text),CAPABILITIES.documents.note,...CAPABILITIES.documents.cannot].join('\n');
  expect(said).toContain('a test receipt');
  expect(said).toContain('If the booking offers a separate test invoice');
  expect(said).toContain('For simulated payments only. It never collects money or sends an invoice');
  expect(said).toContain('There are no real invoices');
});
it('never denies the season price that tours can have',async()=>{
  const business=new PracticeBusiness('TOURS_EXPERIENCES'),talk=new PracticeConversation(business,AREAS),boat=business.addUnit({name:'Swift',kind:'vessel',mode:'pooled',capacity:12});
  const id=business.addService({name:'Sunset tour',mode:'SCHEDULED_CAPACITY',capacity:12,price:10000,resourceId:boat});
  business.openWeekdays(id);
  expect(await talk.use('propose_booking_form',{service_ids:[id],seasonal_price:{percent_off:'10',first_day:'2027-06-01',last_day:'2027-08-31'}})).toMatchObject({failed:false});
  for(const {text} of topics)for(const line of text.split('\n').filter(line=>/season/.test(line)))expect(line).not.toMatch(/Not possible: other prices for a season|no (?:price|discount)s? for a season/);
  expect(GUIDE.services_and_prices.text).toContain('For a season see the topic discounts.');
});
it('is right about the three places for pictures',()=>{
  const {text}=GUIDE.photos_and_logo;
  expect(PORTAL).toContain('item.bytes > 1_500_000');
  expect(text).toContain('up to 1.5 MB');
  expect(PORTAL).toContain('Up to four JPG, PNG or WebP files, 8 MB each.');
  expect(text).toContain('up to four for each service, up to 8 MB each');
  expect(PORTAL).toContain('They are not uploaded to a shared media library.');
  expect(text).toContain('They are kept only in the browser of that computer');
  expect(PORTAL).toContain('Changing a cover does not publish a booking form.');
  expect(text).toContain('Changing it changes no published form.');
  // The library calls them so as well, and neither the assistant nor its provider ever gets to see one.
  expect(PORTAL).toContain('item.altText ?? "Image " + item.id.slice(0, 8)');
  expect(text).toContain('never what a picture shows');
});
it('is right that a trip can last several days, and says so in plain words when it is too long',async()=>{
  const business=new PracticeBusiness('TOURS_EXPERIENCES'),unit_id=business.addUnit({kind:'vessel',mode:'exclusive'}),conversation=new PracticeConversation(business,AREAS);
  const days=(count:number)=>conversation.use('propose_new_services',{services:[{name:'Island trip '+count,kind:'private_tour',price:'1800',duration_minutes:count*1440,guest_limit:6,unit_id}]});
  expect(GUIDE.packages.text).toContain('a trip can last up to 7 days');
  expect(await days(5)).toMatchObject({failed:false});
  const refused=await days(8);
  expect(refused.failed).toBe(true);
  expect(JSON.stringify(refused)).toContain('between 5 minutes and 7 days');
});
it('never promises a package what the booking system cannot do',()=>{
  const [possible,impossible]=GUIDE.packages.text.split('Not possible:\n');
  for(const wish of ['Discounts for booking early, for a longer trip or for a bigger group','One booking that reserves several things together'])
    expect(impossible).toContain(wish);
  expect(possible).toContain('nobody can ever book it');
  // One season can be cheaper. Every other price needs a package of its own.
  expect(possible).toContain('For any other price in another season create a second package');
  expect(possible).toContain('its form can collect quote requests');
});
