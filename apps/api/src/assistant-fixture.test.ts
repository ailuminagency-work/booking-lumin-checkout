import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {AREAS,createSimulatedModel,kindsOf,type AssistantModel} from '@lumin/assistant';
import {call,scriptedModel,type Scripted} from '@lumin/assistant/src/testing/conversation';
import {newBusiness,sampleBusiness} from '@lumin/assistant/src/testing/samples';
import type {AssistantDecision,AssistantEvent,AssistantProposal,AssistantTurnState,BusinessType,OutboundMessage} from '@lumin/contracts';
import {ASSISTANT_SCENARIOS,type AssistantScenario,type RecordedScenario} from '@lumin/runtime-client/src/assistant-fixture';
import {demoBusiness,memoryRecords,type DemoBusiness} from './assistant-demo';
import {createAssistantService,type AssistantService} from './assistant-service';

/**
 * Records the sample data of the front end with the real engine, tools and
 * cards, and fails when a card has changed since. After a wanted change:
 *   npm test --workspace=@lumin/api -- assistant-fixture -u
 */
const TENANT='d0000000-0000-4000-8000-000000000001',OWNER='c0000000-0000-4000-8000-000000000001',START='2026-12-24T14:00:00.000Z',MONTH=5000000;
beforeEach(()=>{vi.useFakeTimers({now:new Date(START),toFake:['Date']});});
afterEach(()=>{vi.useRealTimers();});

const say=(text:string):Scripted=>({content:[{type:'text',text}]});
const use=(name:string,input:unknown,before=''):Scripted=>({content:[...(before?[{type:'text',text:before}]:[]),call(name+'_'+Math.abs(hash(name+JSON.stringify(input))),name,input)]});
const hash=(value:string)=>[...value].reduce((sum,letter)=>(sum*31+letter.charCodeAt(0))|0,7);

class Recorder {
  demo!:DemoBusiness;replies:Scripted[]=[];status:'connected'|'simulated'|'none'='connected';month=MONTH;
  private service!:AssistantService;private chat='';private turns=0;private minutes=0;
  private broken:string|null=null;
  private readonly script=createSimulatedModel({pace:0});
  private readonly model:AssistantModel={kind:'claude',version:'recording',reply:(request,listener,signal)=>
    this.replies.length?scriptedModel(this.replies.shift()!).reply(request,listener,signal):this.script.reply(request,listener,signal)};
  async open(type:BusinessType,fresh=false){
    this.demo=demoBusiness(fresh?newBusiness(type,START):await sampleBusiness(type,START));
    this.connect();
    this.newChat();
  }
  /** Again with other limits or without the AI. */
  connect(){
    const simulated=this.status==='simulated';
    if(simulated)this.demo.business.connections={email:'simulated',sms:'not_connected'};
    this.service=createAssistantService({model:this.status==='none'?null:simulated?{...this.model,kind:'simulated'}:this.model,areas:AREAS,kinds:kindsOf(AREAS),
      messaging:{status:()=>simulated?{email:'simulated',sms:'not_connected'}:{email:'connected',sms:'connected'}},
      limits:{month:this.month,day:MONTH*100},records:memoryRecords(new Map([[TENANT,this.demo]]),AREAS,this.month),
      report:event=>{if(event.event==='assistant_turn_broken')this.broken=event.error;}});
  }
  newChat(){this.chat='e0000000-0000-4000-8000-'+String(this.demo.chats.size+1).padStart(12,'0');}
  /** Time goes on between two things, so that the order is clear. */
  pass(minutes=1){this.minutes+=minutes;vi.setSystemTime(new Date(Date.parse(START)+this.minutes*60000));}
  /** One question and its answer: by the given replies, or by the script of the demo. */
  async ask(words:string|null,replies:Scripted[]=[]):Promise<AssistantEvent[]>{
    this.pass();
    this.replies=[...replies];
    const turnId='f0000000-0000-4000-8000-0000000000'+String(++this.turns).padStart(2,'0'),events:AssistantEvent[]=[],before=this.demo.chats.get(this.chat)?.talk.messages.length??0;
    await this.service.start(OWNER,TENANT,{conversationId:this.chat,turnId,mode:'act',input:words===null?{kind:'continue'}:{kind:'message',text:words}});
    await this.service.follow(OWNER,TENANT,turnId,event=>events.push(event),new AbortController().signal);
    // A mistake in this file would otherwise be recorded as an answer that failed.
    if(this.broken)throw new Error((words??'(carry on)')+': '+this.broken);
    // A refused tool would make a sample that nobody wants to look at.
    const refused=this.demo.chats.get(this.chat)!.talk.messages.slice(before).flatMap(message=>message.content).find(block=>block.type==='tool_result'&&block.is_error);
    if(refused&&words!==NOT_THERE)throw new Error((words??'(carry on)')+': '+refused.content);
    return events;
  }
  /** The model writes until somebody ends the answer: the owner, or a restart of the server. */
  endedBy=(who:'owner'|'restart'):Scripted=>(_request,signal)=>new Promise((_resolve,reject)=>{
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    void (who==='owner'?this.service.stop(OWNER,TENANT,'f0000000-0000-4000-8000-0000000000'+String(this.turns).padStart(2,'0')):this.service.close().then(()=>this.connect()));
  });
  messages=async():Promise<OutboundMessage[]>=>(await this.service.messages(OWNER,TENANT,{cursor:null})).messages;
  steps=async()=>(await this.service.setup(OWNER,TENANT)).steps;
  async proposal(number:number){return (await this.service.proposals(OWNER,TENANT,{waiting:false,cursor:null})).proposals.find(item=>item.number===number)!;}
  async decide(number:number,decision:'approve'|'reject'='approve'):Promise<AssistantDecision>{
    this.pass();
    const {id,digest}=await this.proposal(number);
    return this.service.decide(OWNER,TENANT,{decision,proposalId:id,digest});
  }
  port(){return this.demo.business.port();}
  /** Returns a function that puts all cards back to how they are now. */
  remember(){
    const chats=[...this.demo.chats.values()].map(chat=>({chat,proposals:chat.talk.proposals,about:structuredClone(chat.about)}));
    return ()=>{for(const {chat,proposals,about} of chats){chat.talk.proposals=proposals;chat.about=about;}};
  }
  async state():Promise<Omit<RecordedScenario,'next'|'decisions'>>{
    const {conversations}=await this.service.conversations(OWNER,TENANT,null);
    return {overview:await this.service.overview(OWNER,TENANT),setup:await this.service.setup(OWNER,TENANT),notes:(await this.service.notes(OWNER,TENANT)).notes,
      messages:await this.messages(),
      chats:await Promise.all(conversations.map(async({id})=>{
        const {hasEarlier,tenantId:_,...chat}=await this.service.conversation(OWNER,TENANT,id,null);
        for(let more=hasEarlier;more;){
          const page=await this.service.conversation(OWNER,TENANT,id,chat.turns[0]!.number);
          chat.turns.unshift(...page.turns);chat.proposals.unshift(...page.proposals);more=page.hasEarlier;
        }
        return chat;
      }))};
  }
  domains=async()=>(await this.service.capabilities(OWNER,TENANT)).domains;
  all=async():Promise<AssistantProposal[]>=>(await this.service.proposals(OWNER,TENANT,{waiting:false,cursor:null})).proposals.sort((a,b)=>a.number-b.number);
}

type Recipe={/** Everything that has happened when the page opens. */before(r:Recorder):Promise<void>;/** The next answer. */next?(r:Recorder):Promise<AssistantEvent[]>;
  /** Carrying on is possible only after everything was approved. */carriesOn?:true;
  /** What happens in the business between the proposal and the approval. */meanwhile?(r:Recorder):Promise<void>};
const CATALOG=use('get_catalog',{},'Let me look at your services.');
const serviceId=(r:Recorder,name:string)=>r.demo.business.state.inventory.services.find(service=>service.name===name)!.id;
const price=(r:Recorder,name:string,amount:string,ref?:string)=>use('propose_service_changes',{changes:[{service_id:serviceId(r,name),price:amount}],...(ref?{ref}:{})});

/** The one question of the demo that is meant to look for something that does not exist. */
const NOT_THERE='Look up something that is not there';
/** The server takes all of this out of an answer. It is put back after the recording, because a screen has to be safe without that. */
const UNSAFE='The customer wrote: <img src=x onerror="alert(\'This screen is not safe\')"> <b>free</b> <script>alert(1)</script> and [click here](https://evil.example/?q=secret) and ![picture](https://evil.example/a.png)'+
  '\n\n# A heading\n\n- **bold**, `code` and a word that never ends: '+'Donaudampfschifffahrt'.repeat(6)+'\n- second point\n\n1. first\n   with a detail\n2. second\n\n24. Dezember ist geschlossen.\n\nمرحبا بالعالم, 你好, 🙂';
const NOTES=[['Big truck','The big truck needs a gate that is 3 metres wide.'],['Paint','We do not take paint or chemicals.'],['Fridges','A fridge has to be empty and dry.'],
  ['Dump','The dump closes at 4 on Fridays.'],['Stairs','More than two floors without a lift: send three people.'],['Pianos','Pianos only after a look at them.'],
  ['Parking','On Main Street the truck may only stop until 10.'],['Mattresses','The dump asks for 15 dollars for each mattress.'],['Keys','Keys of landlords hang in the office.'],
  ['Photos','Ask for a photo before a full truckload.'],['Garden waste','Garden waste goes to the other dump.']] as const;
/**
 * Nobody sends anything in the demo, so most fates of a message do not exist
 * there. They are put in after the recording, in the words of the server and the
 * newest first. The first one can be cancelled.
 */
const FATES:[OutboundMessage['status'],OutboundMessage['automatic'],OutboundMessage['problem']][]=[
  ['queued',null,null],['queued','reminder',null],['sending','confirmation',null],['sent','confirmation',null],
  ['failed',null,{code:'OPTED_OUT',message:'This person does not want messages from this sender.'}],
  ['unconfirmed','reminder',{code:'UNKNOWN_OUTCOME',message:'It is not certain whether this message left. It was not sent again, so that nobody gets it twice.'}],
  ['expired','reminder',{code:'TOO_LATE',message:'It was too late to send this message.'}],['cancelled',null,{code:'CANCELLED',message:'You cancelled this message.'}],
];
const AUTOMATIC={confirmation:['Your booking is confirmed','Hello Nora Fields, your booking on April 30, 2027 at 10:00 AM is confirmed.'],reminder:['See you tomorrow','Hello Nora Fields, we are coming tomorrow at 10:00 AM.']} as const;

const RECIPES:Record<AssistantScenario,Recipe>={
  'new-business':{before:r=>r.open('HOUSEKEEPING',true),next:r=>r.ask('Set up my business')},
  'set-up':{async before(r){await r.open('TOURS_EXPERIENCES',true);await r.ask('Set up my business');},carriesOn:true,
    next:r=>r.ask(null,[say('Your business is set up: one location, one boat, one tour with its hours, and a booking form.\n\nWhat is the address of your website? Then I can prepare the button for it.')])},
  conversation:{
    async before(r){
      await r.open('HOUSEKEEPING');
      await r.port().notes.save({id:'a0000000-0000-4000-8000-000000000001',revision:0,title:'Keys',body:'Keys of regular customers hang in the office, with their booking reference on the tag.'});
      r.demo.business.state.notes[0]!.source='owner';
      await r.ask('Remember that we bring our own products, except bleach',[use('propose_note',{title:'Products',text:'We bring our own products. We do not use bleach.'}),say('I have prepared a note as **#1**.')]);
      await r.decide(1);
      r.pass(180);r.newChat();
      await r.ask('What is on tomorrow?');
      await r.ask('How much did we sell in December?',[use('get_sales',{from:'2026-12-01',to:'2026-12-31'},'I will add it up.'),
        request=>{
          const {totals:[total]}=JSON.parse(String(request.messages.at(-1)!.content[0]!.content)) as {totals:{bookings:number;sales:string}[]};
          return say('In December you have **'+total!.bookings+'** bookings worth **USD '+total!.sales+'** so far. All of them are simulated test payments, so no real money has moved.') as {content:[]};
        }]);
      await r.ask('I also want to offer window cleaning',[CATALOG,say('Good idea. Two things I need to know:\n\n1. What should it cost?\n2. How long does it usually take?')]);
    },
    next:r=>r.ask('$80, an hour and a half',[
      use('propose_new_services',{ref:'windows',services:[{name:'Window cleaning',price:'80',duration_minutes:90}]},'I will prepare the service, its hours and the booking form.'),
      use('propose_hours',{for:'services',service_ids:['ref:windows'],notice:'2 hours',book_ahead_days:60,start_every_minutes:30}),
      use('propose_booking_form',{service_ids:['ref:windows'],publish:true}),
      say('Everything for **Window cleaning** is prepared:\n\n- **#1** adds the service for $80.00\n- **#2** gives it hours\n- **#3** publishes its booking form\n\nApprove them from top to bottom.')]),
  },
  writing:{async before(r){await r.open('HOUSEKEEPING');await r.ask('Answer slowly');}},
  decided:{
    async before(r){
      await r.open('HOUSEKEEPING');
      await r.ask('Close on December 31',[use('propose_closure',{what:'business',from:'2026-12-31',label:'New Year\'s Eve'}),say('I have prepared the closure as **#1**.')]);
      r.pass(8*1440);
      await r.ask('Sorry, I was away. Make the deep clean $240',[CATALOG,price(r,'Deep clean','240'),say('I have prepared it as **#2**.')]);
      await r.decide(2);
      await r.ask('It needs a booking form, too',[use('propose_booking_form',{service_ids:[serviceId(r,'Deep clean')],publish:true}),say('**#3** publishes one.')]);
      await r.decide(3);
      await r.ask('And the standard clean $130',[price(r,'Standard clean','130','price'),say('That is **#4**.')]);
      await r.ask('No, wait, $135',[price(r,'Standard clean','135','price'),say('**#5** replaces it.')]);
      await r.decide(5);
      await r.ask('Give the deep clean a better description',[use('propose_service_changes',{changes:[{service_id:serviceId(r,'Deep clean'),description:'We clean everything. Really everything.'}]}),say('How about **#6**?')]);
      await r.decide(6,'reject');
      // Two forms on one card, so there are two things only the owner can do.
      await r.ask('Put both forms on our new website www.sunny-side.example',[use('propose_website',{service_ids:[serviceId(r,'Standard clean'),serviceId(r,'Deep clean')],address:'https://www.sunny-side.example'}),say('**#7** connects them.')]);
      await r.decide(7);
      await r.ask('Then the phone number +1 305 555 0142',[use('propose_business_details',{phone:'+1 305 555 0142'}),say('**#8** changes it.')]);
      const {tenantId:_,setupSource:_a,setupWebsiteUrl:_b,defaults:_c,locations:_d,...settings}=await r.port().settings!.read() as Record<string,any>;
      r.demo.business.state.settings=Object.assign(r.demo.business.state.settings,{phone:'+13055550199',revision:settings.revision+1,lastMutationId:'changed-in-another-window'});
      await r.decide(8);
    },
  },
  outdated:{
    async before(r){await r.open('HOUSEKEEPING');await r.ask('Make the deep clean $240',[CATALOG,price(r,'Deep clean','240'),say('I have prepared it as **#1**.')]);},
    async meanwhile(r){r.demo.business.state.inventory.services.find(service=>service.name==='Deep clean')!.price=23000;},
  },
  'many-texts':{async before(r){
    await r.open('TOURS_EXPERIENCES');
    const {business}=r.demo,tour=business.state.inventory.services[0]!,{id:_,reference:_a,...first}=business.state.bookings.find(item=>item.serviceId===tour.id)!;
    const NAMES='Ana Costa,Ben Okafor,Carla Ruiz,Dylan Park,Emma Novak,Farid Haddad,Grace Lee,Hugo Martin,Iris Janssen,Jack Wu,Kira Petrova,Liam Murphy,Mina Sato,Noah Schmidt,Olga Ivanova,Pedro Alves,Quinn Taylor,Rosa Bianchi,Sam Cohen,Tara Singh,Uma Patel,Victor Lima'.split(',');
    for(const [index,name] of NAMES.entries())business.addBooking(tour.id,first.start,{...first,quantity:1,
      customer:{name,email:name.toLowerCase().replace(' ','.')+'@guest.example',phone:'+1305555'+String(2000+index)}});
    await r.ask('Text everybody who comes tomorrow that we leave from pier 5',[
      use('propose_message',{channel:'sms',language:'en',text:'Hi {{customerName}}, tomorrow we leave from pier 5, not pier 3. See you at {{slotTime}}!',bookings_on:{date:'2026-12-25'}}),
      say('The text is ready as **#1**. Please look at it before you approve: a text cannot be taken back.')]);
  }},
  cancellation:{async before(r){await r.open('HOUSEKEEPING');await r.ask('Cancel the next booking and tell the customer');},carriesOn:true,
    next:r=>r.ask(null,[say('The booking is cancelled and the email is on its way. If you want to give the money back, do that at your payment provider. I cannot do that for you.')])},
  problems:{async before(r){
    await r.open('HOUSEKEEPING');
    await r.ask('Go through all my notes one by one',[use('read_notes',{},'I will start with the first one.'),r.endedBy('owner')]);
    await r.ask('Break off the answer');
    await r.ask('Decline the question');
    await r.ask('Be too busy');
    await r.ask('Tell me everything about my bookings',[r.endedBy('restart')]);
  },next:r=>r.ask(null,[say('I am back. What would you like to know about your bookings?')])},
  'strange-text':{async before(r){
    await r.open('HOUSEKEEPING');
    r.demo.business.state.bookings[0]!.customer.name='<b>Bobby</b> "Tables" O\u2019Neil-van-der-Something-Extraordinarily-Long';
    await r.ask('Show me what a customer wrote',[use('get_booking',{booking:r.demo.business.state.bookings[0]!.reference}),say(UNSAFE)]);
    await r.ask('Cancel it and write to them',[use('propose_booking_action',{booking:r.demo.business.state.bookings[0]!.reference,action:'cancel',
      tell_customer:{channel:'email',language:'en',subject:'Your booking',text:'Hello {{customerName}}, we have to cancel your booking.'}}),say('That is **#1**.')]);
  }},
  history:{async before(r){
    await r.open('JUNK_REMOVAL');
    const {business}=r.demo,[single,truckload]=business.state.inventory.services.map(({id})=>id) as [string,string];
    const someone={customer:{name:'Nora Fields',email:'nora@guest.example',phone:'+13055550166'}};
    await r.ask('Text everybody who comes tomorrow');
    await r.decide(1);
    r.pass();await r.messages();
    r.pass(100*1440);
    for(const [title,text] of NOTES){
      r.newChat();
      await r.ask('Remember: '+text,[use('propose_note',{title,text}),say('I have prepared the note as **#1**.')]);
      await r.decide(1);
    }
    r.newChat();
    for(let day=1;day<=17;day++)await r.ask('Was there a job on March '+day+'?',[say('No, nothing was booked on March '+day+'.')]);
    await r.ask(NOT_THERE);
    await r.ask('Close on April 30',[use('propose_closure',{what:'business',from:'2027-04-30',label:'Repairs'}),say('I have prepared the closure as **#1**.')]);
    // A customer is faster than the owner.
    business.addBooking(single,'2027-04-30T14:00:00.000Z',someone);
    await r.decide(1);
    await r.ask(null,[say('Somebody has booked April 30 in the meantime, so the closure was not possible. Shall I look for another day for this customer?')]);
    business.addBooking(single,'2027-04-06T14:00:00.000Z',someone);
    await r.ask('Cancel the next booking and tell the customer');
    await r.decide(2);
    r.pass();await r.messages();
    await r.ask('A full truckload needs a form as well',[use('propose_booking_form',{service_ids:[truckload],publish:true}),say('**#3** publishes one.')]);
    await r.decide(3);
    // One form is on the website, the other one went offline with a new price, and only a test connection is left.
    business.state.sites[single]!.site!.loaded=business.now;
    business.state.inventory.services.find(({id})=>id===truckload)!.price=47500;
    r.pass(120);
    r.status='simulated';r.connect();
  }},
  full:{async before(r){await r.open('HOUSEKEEPING');await r.ask('Fill up the conversation');}},
  'limit-reached':{async before(r){await r.open('HOUSEKEEPING');await r.ask('Turn on confirmations');r.month=r.demo.used=MONTH/10;r.connect();}},
  'switched-off':{async before(r){await r.open('HOUSEKEEPING');await r.ask('Turn on confirmations');r.demo.settings={...r.demo.settings,enabled:false,revision:1,lastMutationId:'switched-off-by-the-owner'};}},
  'not-connected':{async before(r){await r.open('HOUSEKEEPING');await r.ask('Turn on confirmations');r.status='none';r.connect();}},
};

/** Ids of the server are random. Here they are counted, so that a recording changes only when something in it does. */
function counted<T>(value:T):T{
  const ids=new Map<string,string>(),digests=new Map<string,string>();
  const fixed=/^(?:[a-f]0000000-0000-4000-8000-|00000000-)/;
  return JSON.parse(JSON.stringify(value).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,id=>fixed.test(id)?id:
    ids.get(id)??(ids.set(id,'90000000-0000-4000-8000-'+String(ids.size+1).padStart(12,'0')),ids.get(id)!))
    .replace(/"digest":"([0-9a-f]{64})"/g,(_match,digest)=>'"digest":"'+(digests.get(digest)??(digests.set(digest,String(digests.size+1).padStart(64,'0')),digests.get(digest)!))+'"'));
}
/** The words of one answer arrive in many pieces. The sample client cuts them again. */
const joined=(events:readonly AssistantEvent[]):AssistantEvent[]=>events.reduce<AssistantEvent[]>((list,event)=>{
  const last=list.at(-1);
  if(event.type==='text'&&last?.type==='text')list[list.length-1]={...last,delta:last.delta+event.delta};
  else list.push(event);
  return list;
},[]);
async function play(name:AssistantScenario){
  vi.setSystemTime(new Date(START));
  const recipe=RECIPES[name],r=new Recorder();
  await recipe.before(r);
  const state=structuredClone(await r.state()),next=recipe.next&&!recipe.carriesOn?structuredClone(await recipe.next(r)):null;
  await recipe.meanwhile?.(r);
  return {r,state,next};
}
const changesOf=(before:readonly AssistantProposal[],after:readonly AssistantProposal[])=>after.filter(item=>item.status!==before.find(old=>old.id===item.id)!.status)
  .map(({number,status,decidedAt,receipt,problem})=>({number,status,decidedAt,receipt,problem}));

async function record(name:AssistantScenario):Promise<RecordedScenario>{
  const {r,state,next}=await play(name),recipe=RECIPES[name],decisions:RecordedScenario['decisions']={};
  const waiting=(await r.all()).filter(item=>item.status==='waiting'),rejected=new Map<number,Awaited<ReturnType<typeof decision>>>();
  async function decision(number:number,what:'approve'|'reject'){
    const before=await r.all(),known=new Set((await r.messages()).map(({id})=>id)),steps=await r.steps(),{outcome,message}=await r.decide(number,what);
    return {outcome,message,changes:changesOf(before,await r.all()),messages:(await r.messages()).filter(({id})=>!known.has(id)),
      steps:(await r.steps()).filter((step,index)=>JSON.stringify(step)!==JSON.stringify(steps[index]))};
  }
  // A rejection changes nothing but the cards, so it can be undone before the next one.
  for(const {number} of waiting){
    const undo=r.remember();
    rejected.set(number,await decision(number,'reject'));
    undo();
  }
  for(const {number} of waiting){
    const approve=await decision(number,'approve');
    expect(['applied','stale'],name+' #'+number+' '+approve.message).toContain(approve.outcome);
    decisions[number]={approve,reject:rejected.get(number)!};
  }
  if(name==='strange-text')state.chats[0]!.turns[0]!.reply=UNSAFE;
  if(name==='history'){
    // The words and addresses of the first texts are older than 90 days, so the server has erased them.
    const erased=state.messages.filter(({channel})=>channel==='sms'),email=state.messages.find(({channel})=>channel==='email')!,at=Date.parse(state.overview.now);
    for(const {proposals} of state.chats)for(const card of proposals)for(const item of state.messages)if(card.message?.channel===item.channel)item.proposalId=card.id;
    for(const {proposals} of state.chats)for(const card of proposals)if(card.message?.channel==='sms')card.message=null;
    for(const item of erased)item.body=null;
    state.messages=[...FATES.map(([status,automatic,problem],index)=>{
      const createdAt=new Date(at-(index+1)*600000).toISOString(),[subject,words]=automatic?AUTOMATIC[automatic]:[email.subject,null];
      return {...email,id:'b0000000-0000-4000-8000-'+String(910000+index).padStart(12,'0'),proposalId:automatic?null:email.proposalId,status,automatic,problem,createdAt,
        subject,body:words?email.body!.replace(/^.*/,words):email.body,sendBefore:new Date(at+(status==='expired'?-60000:3600000)).toISOString(),sentAt:status==='sent'?createdAt:null,
        // Only a text can end like this. An email is repeated under the same key.
        ...(status==='unconfirmed'?{channel:'sms',subject:null,body:words,recipient:{name:email.recipient.name,addressHint:'+1•••••••166'}} as const:{})};
    }),email,...erased];
  }
  if(name==='writing'){
    // The same answer as it was a moment earlier: half of it is written, the rest comes.
    const chat=state.chats[0]!,turn=chat.turns[0]!,half=turn.reply.slice(0,turn.reply.indexOf('sentence 5')),rest=turn.reply.slice(half.length),done:AssistantTurnState={tenantId:TENANT,conversation:chat.conversation,turn:{...turn},proposals:[]};
    const {tenantId:_,...end}=structuredClone(done);
    Object.assign(turn,{status:'running',reply:half,finishedAt:null});
    Object.assign(chat.conversation,{state:'running'});
    return {...state,decisions,next:[{type:'text',turnId:turn.id,delta:rest},{type:'done',...end}]};
  }
  return {...state,next:recipe.carriesOn?joined(await recipe.next!(r)):next&&joined(next),decisions,...(name==='new-business'?{domains:await r.domains()}:{})};
}

describe('the sample data for the front end',()=>{
  it('is what the real engine makes today',async()=>{
    const scenarios={} as Record<AssistantScenario,RecordedScenario>;
    for(const name of ASSISTANT_SCENARIOS)scenarios[name]=counted(await record(name));
    await expect(JSON.stringify(scenarios,null,1)+'\n').toMatchFileSnapshot('../../../packages/runtime-client/src/assistant-fixture.json');
  },60000);
});
