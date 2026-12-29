import {beforeEach,describe,expect,it} from 'vitest';
import {
  NotificationPlannerReceipt,StrictNotificationPlannerConfig,type BusinessType,type OperatingSettings,type OperationBooking,type OutboundMessage,
} from '@lumin/contracts';
import {automaticMessage,DueMessage} from '../automatic';
import {plannedView,realView} from '../state';
import {PracticeBusiness} from '../testing/business';
import {hiddenValues} from '../testing/cards';
import {PracticeConversation} from '../testing/conversation';
import {business as details} from './business';
import {messages,readyWords} from './messages';
import {finishedText,LANGUAGES,totalWords} from './messages-core';

let business:PracticeBusiness,talk:PracticeConversation,service:string;
function open(over:Partial<OperatingSettings>={}){
  business=new PracticeBusiness('HOUSEKEEPING','2026-12-24T14:00:00.000Z',over);
  talk=new PracticeConversation(business,[messages,details]);
  service=business.addService();
}
beforeEach(()=>open());
/** Another kind of business, with what its owner answered at sign-up. */
function openAs(type:BusinessType,answers:Record<string,string>={paymentPolicy:'Full payment',ageRule:'No'}){
  business=new PracticeBusiness(type);
  business.answers=answers;
  talk=new PracticeConversation(business,[messages]);
}
/** Whoever writes words also says in which language. Here that is English, unless a test says something else. */
const inEnglish=(input:any,words:RegExp)=>Object.keys(input).some(field=>words.test(field))?{language:'en',...input}:input;
const automatic=(input:unknown)=>talk.use('propose_automatic_messages',inEnglish(input,/_(?:text|subject)$/)),send=(input:unknown)=>talk.use('propose_message',inEnglish(input,/^text$/));
const card=(n=talk.proposals.length)=>talk.proposal(n).card;
/** The rows of the card as `field: [before, after]`. */
const rows=(n?:number)=>Object.fromEntries(card(n).steps[0]!.changes.map(change=>[change.field,[change.before,change.after]]));
const config=()=>business.state.planner!.config;
const wordsOf=(trigger:string,channel:string)=>config().templates.find(item=>item.trigger===trigger&&item.channel===channel);
const refused=async(result:Promise<any>,reason:RegExp)=>expect(await result).toMatchObject({failed:true,error:expect.stringMatching(reason)});

const REFERENCE='LMN-W0123456789AB';
/** What a customer gets from the saved settings on Christmas at ten, made by the code that really sends it. */
function leaves(automaticRule:string,channel:'email'|'sms'){
  const {settings}=business.state,port=business.port().messages!,money=(amount:number)=>({amount,currency:settings.currency});
  return automaticMessage(DueMessage.parse({
    tenantId:settings.tenantId,business:settings,config:config(),automatic:automaticRule,channel,bookingId:service,reference:REFERENCE,state:'confirmed',
    start:'2026-12-25T15:00:00+00:00',end:'2026-12-25T17:00:00+00:00',serviceName:'Standard clean',
    pricing:{lines:[],subtotal:money(12000),tax:money(0),deposit:money(0),total:money(12000)},
    customer:{name:'Maria Lopez',email:'maria@guest.example',phone:'+1 305 555 0111'},
  }),{sender:port.sender(),smsAllowed:port.smsAllowed});
}
/** Settings as the Portal leaves them: another event, senders, and a reminder with a name of its own. */
const fromPortal=():StrictNotificationPlannerConfig=>({
  tenantId:business.state.settings.tenantId,locale:'en-US',timezone:'America/New_York',
  sender:{emailFrom:'owner@sunny.example',emailFromName:'Sunny',smsFrom:'+13055550100'},
  events:[{event:'booking.cancelled',channels:['email']},{event:'booking.confirmed',channels:['email']}],
  reminders:[{id:'before',offsetMinutes:60,channels:['email']}],
  templates:[{trigger:'booking.cancelled',channel:'email',locale:'en-US',body:'Cancelled {{bookingReference}}'},
    {trigger:'booking.confirmed',channel:'email',locale:'en-US',subject:'Confirmed',body:'We expect you on {{slotDate}}.'},
    {trigger:'reminder',channel:'email',locale:'en-US',body:'See you at {{slotTime}}.'}],
});
function save(value:StrictNotificationPlannerConfig,revision=1){
  business.state.planner=NotificationPlannerReceipt.parse({schemaVersion:1,tenantId:value.tenantId,revision,config:value});
}
const confirmedAt=(at:string)=>({history:[{at,action:'confirmed',note:null}]});
/** An entry in the record of messages. */
const recorded=(over:Partial<OutboundMessage>):OutboundMessage=>({
  id:service,proposalId:null,bookingId:null,leadId:null,automatic:null,channel:'sms',recipient:{name:'Maria Lopez',addressHint:'+1•••••••111'},subject:null,body:'Text',
  status:'sent',problem:null,sentAt:null,createdAt:'2026-12-24T13:00:00.000Z',sendBefore:'2026-12-25T15:00:00.000Z',...over});
const guest=(n:number,over:Partial<OperationBooking['customer']>={})=>
  ({customer:{name:'Guest '+n,email:'g'+n+'@guest.example',phone:'+1305555'+String(2000+n),...over}});

describe('automatic messages',()=>{
  it('need no more than one word of the owner the first time',async()=>{
    await automatic({confirmation_email:'on'});
    expect(rows()).toEqual({Language:[null,'American English'],'Confirmation by email':['off','on'],'Confirmation email':[null,
      'Subject: Your booking {{bookingReference}} is confirmed\n\nHello {{customerName}},\n\nThank you for your booking. It is confirmed.\n\n'+
      'Date: {{slotDate}}\nTime: {{slotTime}}\nBooking number: {{bookingReference}}\nTotal: {{total}}\n\nSee you soon!\n\n--\nSunny Side\n+13055550100\n'+
      'This message is about your booking {{bookingReference}} with Sunny Side. Questions? Just reply.']});
    expect(card()).toMatchObject({title:'Switch on the confirmation by email',risk:'medium',warnings:[],
      steps:[{target:{id:null,name:'Automatic messages'}}]});
    expect(card().consequences).toEqual([
      'Everybody who books on your website gets a confirmation by email right away, without your approval each time.',
      'The first one goes out with the next booking. The bookings you have now are not confirmed afterwards.',
      'The words in double brackets are filled in for each customer, for example {{customerName}}.']);
    expect(business.state.planner).toBeNull();
    expect(await talk.approve(1)).toEqual({outcome:'applied',message:'Goes out by itself now: confirmation by email.'});
    const {tenantId}=business.state.settings;
    expect(business.state.planner).toEqual({schemaVersion:1,revision:1,tenantId,config:{
      tenantId,locale:'en-US',timezone:'America/New_York',sender:{},events:[{event:'booking.confirmed',channels:['email']}],reminders:[],
      templates:[{trigger:'booking.confirmed',channel:'email',locale:'en-US',...readyWords('en',{rule:'confirmation',channel:'email'})}]}});
    expect(StrictNotificationPlannerConfig.safeParse(config()).success).toBe(true);
    expect(leaves('confirmation','email')).toMatchObject({problem:null,message:{subject:'Your booking '+REFERENCE+' is confirmed',
      body:expect.stringMatching(
        /^Hello Maria Lopez,\n\nThank you.*\n\nDate: Dec 25, 2026\nTime: 10:00 AM\nBooking number: LMN-W0123456789AB\nTotal: .*120\.00\n/s)}});
  });
  it('speak the language of the business in its own time and money, or the language that was asked for',async()=>{
    open({locale:'es-MX',timezone:'America/Mexico_City',currency:'MXN'});
    await automatic({confirmation_sms:'on'});
    expect(rows().Language).toEqual([null,'Mexican Spanish']);
    await talk.approveAll();
    expect(config()).toMatchObject({locale:'es-MX',timezone:'America/Mexico_City'});
    expect(leaves('confirmation','sms').message.body).toMatch(new RegExp('^Sunny Side: Hola, Maria Lopez\\. Su reserva queda confirmada\\.\n'+
      '25 dic 2026, 09:00 a\\.m\\.\nReserva: LMN-W0123456789AB\nTotal: .*120\\.00\\. ¿Preguntas\\? Llame al'));
    open();
    await automatic({reminders:[{before:'1 day',email:'on'}],language:'nl'});
    await talk.approveAll();
    expect([config().locale,leaves('reminder:before_1440','email').message.subject]).toEqual(['nl','Herinnering: uw boeking op 25 dec 2026']);
    // Settings without an entry for the confirmation count as broken, so it is there even when only reminders were wanted.
    expect(config().events).toEqual([{event:'booking.confirmed',channels:[]}]);
  });
  it('can be sent in every language as soon as they are saved',async()=>{
    for(const language of LANGUAGES){
      open();
      await automatic({confirmation_email:'on',confirmation_sms:'on',reminders:[{before:'2 hours',email:'on',sms:'on'}],language});
      expect(card().warnings,language).toEqual([]);
      await talk.approveAll();
      for(const rule of ['confirmation','reminder:before_120'])for(const channel of ['email','sms'] as const){
        const {message,problem}=leaves(rule,channel),all=(message.subject??'')+'\n'+message.body,name=language+' '+rule+' '+channel;
        expect([problem,/[{}]|undefined/.test(all),message.body.length<400],name+': '+all).toEqual([null,false,true]);
        const date=new Intl.DateTimeFormat(language,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date('2026-12-25T15:00:00Z'));
        for(const part of ['Maria Lopez',REFERENCE,date,'10:00'])expect(all,name).toContain(part);
      }
    }
  });
  it('are written for texts with letters that do not make them more expensive',()=>{
    // The alphabet of text messages. One other letter, such as "á", and a text has to be paid for in parts of 70 letters instead of 160.
    const short=/^[@£$¥èéùìòÇ\nØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-.\/0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà{}]*$/;
    for(const language of LANGUAGES)for(const rule of ['confirmation','reminder'] as const){
      const {body}=readyWords(language,{rule,channel:'sms',name:'',body:'reminder_sms_text',subject:null} as never,{service:true,place:true});
      expect(finishedText({channel:'sms',business:{name:'Sunny Side',phone:'+13055550100',email:''},language,text:body!,reference:'LMN-1',canReply:true}),language).toMatch(short);
    }
    const usd=(amount:number)=>({amount,currency:'USD'});
    for(const language of LANGUAGES){
      const total=totalWords({lines:[],subtotal:usd(10000),tax:usd(730),deposit:usd(20000),total:usd(10730)},language,({amount})=>'USD '+(amount/100).toFixed(2));
      expect(total,language).toMatch(/^USD 107\.30 \+ .*USD 200\.00/);
      expect(total,language).toMatch(short);
    }
  });

  it('change one text and nothing else',async()=>{
    await automatic({confirmation_email:'on',confirmation_sms:'on',reminders:[{before:'1 day',email:'on'}]});
    await talk.approveAll();
    const before=structuredClone(config());
    await automatic({confirmation_sms_text:'Hi {{ customerName }}, booked for {{slotDate}}. Bring the keys.'});
    expect(rows()).toEqual({'Confirmation text message':[expect.stringMatching(/^Sunny Side: Hi \{\{customerName\}\}, your booking is confirmed\./),
      'Sunny Side: Hi {{customerName}}, booked for {{slotDate}}. Bring the keys. Questions? Call +13055550100. Reply STOP to opt out.']});
    expect(card().title).toBe('New words for the confirmation text message');
    expect(card().consequences[0]).toBe('The new words are used from the next message on. Messages that have left stay as they are.');
    await talk.approveAll();
    const others=(from:StrictNotificationPlannerConfig)=>
      ({...from,templates:from.templates.filter(item=>item.trigger!=='booking.confirmed'||item.channel!=='sms')});
    expect(others(config())).toEqual(others(before));
    expect(wordsOf('booking.confirmed','sms')!.body).toBe('Hi {{customerName}}, booked for {{slotDate}}. Bring the keys.');
    await automatic({confirmation_email_subject:'Welcome'});
    await talk.approveAll();
    expect(wordsOf('booking.confirmed','email')).toEqual({...before.templates[0],subject:'Welcome'});
  });
  it('leave alone whatever else the Portal has saved',async()=>{
    save(fromPortal(),7);
    await automatic({confirmation_sms:'on',reminders:[{before:'1 hour',sms:'on'},{before:'1 day',email:'on'}]});
    // The owner's words for reminders by email are in use already, so they are kept for the new time as well.
    expect(Object.keys(rows())).toEqual(['Confirmation by text','Reminder 1 day before by email','Reminder 1 hour before by text',
      'Confirmation text message','Reminder text message']);
    expect(card().consequences).toContain('All reminders have the same words, so the words have to fit every time.');
    expect(card().steps[0]!.target.id).toBe(business.state.settings.tenantId);
    await talk.approveAll();
    const old=fromPortal(),{sender,events,reminders,templates}=config();
    expect(NotificationPlannerReceipt.parse(business.state.planner).revision).toBe(8);
    expect(sender).toEqual(old.sender);
    expect(events).toEqual([old.events[0],{event:'booking.confirmed',channels:['email','sms']}]);
    expect(reminders).toEqual([{id:'before',offsetMinutes:60,channels:['email','sms']},{id:'before_1440',offsetMinutes:1440,channels:['email']}]);
    expect(templates.slice(0,3)).toEqual(old.templates);
    expect(leaves('reminder:before','email').message).toMatchObject({subject:'Sunny Side',body:expect.stringMatching(/^See you at 10:00 AM\./)});
  });
  it('are switched off without losing the entry or the words',async()=>{
    save(fromPortal());
    await automatic({confirmation_email:'off',reminders:[{before:'60 minutes',email:'off'}]});
    expect(rows()).toEqual({'Confirmation by email':['on','off'],'Reminder 1 hour before by email':['on','off']});
    expect(card()).toMatchObject({title:'Switch off confirmations and reminders',consequences:[
      'Customers no longer get this: confirmation by email and reminder 1 hour before by email. The words are kept in case you switch it on again.']});
    expect((await talk.approve(1)).message).toBe('Nothing goes out by itself any more.');
    expect(config()).toMatchObject({events:[{event:'booking.cancelled'},{event:'booking.confirmed',channels:[]}],reminders:[],templates:fromPortal().templates});
    await automatic({confirmation_email:'on'});
    expect(rows()).toEqual({'Confirmation by email':['off','on'],'Confirmation email':[null,expect.stringContaining('We expect you on {{slotDate}}.')]});
  });
  it('have reminders that are named by their time, so that the others stay',async()=>{
    const times=()=>config().reminders.map(item=>item.id+' '+item.channels).sort();
    await automatic({reminders:[{before:'1 day',email:'on',sms:'on'},{before:'2 hours',sms:'on'}]});
    await talk.approveAll();
    await automatic({reminders:[{before:'24 hours',sms:'off'},{before:'1 day 12 hours',email:'on'}]});
    expect(rows()).toEqual({'Reminder 1 day 12 hours before by email':['off','on'],'Reminder 1 day before by text':['on','off']});
    await talk.approveAll();
    expect(times()).toEqual(['before_120 sms','before_1440 email','before_2160 email']);
    await automatic({reminders:[{before:'1 day',email:'off'}]});
    await talk.approveAll();
    await automatic({reminders:[{before:'1 day',email:'on'}]});
    await talk.approveAll();
    // The same name again, because the record of what was already sent goes by it.
    expect(times()).toEqual(['before_120 sms','before_1440 email','before_2160 email']);
    save({...config(),reminders:[{id:'before_1440',offsetMinutes:2880,channels:['email']}]},9);
    await automatic({reminders:[{before:'1 day',email:'on'}]});
    await talk.approveAll();
    expect(times()).toEqual(['before_1440 email','before_1440_ email']);
  });
  it('change their language with the ready words, and ask for the owner\'s own words in the new one',async()=>{
    await automatic({confirmation_email:'on',reminders:[{before:'1 day',sms:'on'}]});
    await talk.approveAll();
    await automatic({reminders:[{before:'1 day',sms:'off'}]});
    await talk.approveAll();
    await automatic({language:'es'});
    expect(rows()).toEqual({Language:['American English','Spanish'],
      'Confirmation email':[expect.stringContaining('is confirmed'),expect.stringContaining('está confirmada')]});
    await talk.approveAll();
    expect(new Set([config().locale,...config().templates.map(item=>item.locale)])).toEqual(new Set(['es']));
    // Ready words that were switched off in the meantime come back in the new language.
    await automatic({reminders:[{before:'1 day',sms:'on'}],confirmation_email_text:'Hola {{customerName}}, le esperamos.',language:'es'});
    expect(rows()['Reminder text message']![1]).toMatch(/Le recordamos su reserva.*¿Preguntas\?/s);
    await talk.approveAll();
    await refused(automatic({language:'de'}),/^Write confirmation_email_text in German as well\. The saved words are the owner's own/);
    await automatic({language:'de',confirmation_email_text:'Hallo {{customerName}}, wir freuen uns auf Sie.'});
    expect(rows()['Confirmation email']![1]).toMatch(/^Subject: Ihre Buchung.*Hallo \{\{customerName\}\}.*Diese Nachricht betrifft Ihre Buchung/s);
  });
  it('ask for words in a language that has no ready ones',async()=>{
    save({...fromPortal(),locale:'da',templates:fromPortal().templates.map(item=>({...item,locale:'da'}))});
    await refused(automatic({confirmation_sms:'on'}),/^Write confirmation_sms_text in Danish as well\. There are no ready words in this language\.$/);
    // There is no name for Danish among the languages, so it cannot be asked for either.
    await automatic({confirmation_sms:'on',confirmation_sms_text:'Tak, {{customerName}}.',language:undefined});
    expect(rows()).toEqual({'Confirmation by text':['off','on'],
      'Confirmation text message':[null,'Sunny Side: Tak, {{customerName}}. Questions? Call +13055550100. Reply STOP to opt out.']});
    expect(card().warnings).toEqual([expect.stringMatching(/^Dates in these messages appear in English.*Danish yet/)]);
  });

  it('say what leaves at once, what comes next, and for whom it is too late, by the rule of the database',async()=>{
    const says=async(input:unknown)=>{
      talk=new PracticeConversation(business,[messages]);
      await automatic(input);
      return [card().risk,card().consequences.join(' ')];
    };
    const confirmation={confirmation_email:'on'},reminder={reminders:[{before:'1 day',email:'on'}]};
    expect(await says(reminder)).toEqual(['medium',expect.stringMatching(/before it starts\. Whoever .*None of the bookings you have now gets one, so the first/)]);
    // Confirmed four hours ago is recent enough for a confirmation, seven hours is not.
    const fresh=business.addBooking(service,'2026-12-26T15:00:00.000Z',{...guest(1),...confirmedAt('2026-12-24T10:00:00.000Z')});
    business.addBooking(service,'2026-12-27T15:00:00.000Z',confirmedAt('2026-12-24T07:00:00.000Z'));
    expect(await says(confirmation)).toEqual(['high',expect.stringContaining('Bookings from the last six hours get it as soon as you approve, older ones do not. '+
      'At the moment that is 1 message, for '+fresh.reference+' of Guest 1 (Sat, Dec 26, 2026, 10:00 AM). Nobody gets the same one twice.')]);
    expect(await says(reminder)).toEqual(['medium',expect.stringContaining('also those who have booked already. Whoever books too late for one does not get it. '+
      'The first reminder is due Fri, Dec 25, 2026, 10:00 AM, for the booking of Guest 1 on Sat, Dec 26, 2026, 10:00 AM ('+fresh.reference+').')]);
    // Three hours late is too late, and whoever booked after the reminder was due gets none. One hour late is still fine.
    const late=business.addBooking(service,'2026-12-25T11:00:00.000Z',confirmedAt('2026-12-20T07:00:00.000Z'));
    const hasty=business.addBooking(service,'2026-12-25T13:30:00.000Z',confirmedAt('2026-12-24T13:45:00.000Z'));
    const missed='Too late for any reminder: '+late.reference+' of Maria Lopez (Fri, Dec 25, 2026, 6:00 AM), '+hasty.reference+' of Maria Lopez (Fri, Dec 25, 2026, 8:30 AM).',[risk,words]=await says(reminder);
    expect([risk,words]).toEqual(['medium',expect.stringMatching(/before it starts\. Whoever .*\(LMN-\d+\)\. Too late for any reminder/)]);
    expect(words).toContain(missed);
    const due=business.addBooking(service,'2026-12-25T13:00:00.000Z',{...guest(2),...confirmedAt('2026-12-20T07:00:00.000Z')});
    expect(await says(reminder)).toEqual(['high',expect.stringContaining('What is due goes out as soon as you approve. At the moment that is 1 message, for '+
      due.reference+' of Guest 2 (Fri, Dec 25, 2026, 8:00 AM). Nobody gets the same one twice. '+missed)]);
  });
  it('do not say that somebody gets no reminder while another one still reaches them',async()=>{
    const soon=business.addBooking(service,'2026-12-26T15:00:00.000Z',confirmedAt('2026-12-20T07:00:00.000Z')),named=soon.reference+' of Maria Lopez (Sat, Dec 26, 2026, 10:00 AM).';
    await automatic({reminders:[{before:'1 day',email:'on'}]});
    await talk.approveAll();
    const missed=async(input:unknown)=>{
      talk=new PracticeConversation(business,[messages]);
      await automatic(input);
      return card().consequences.filter(line=>line.startsWith('Too late'));
    };
    expect(await missed({reminders:[{before:'3 days',email:'on'}]})).toEqual(['Too late for the reminder 3 days before: '+named]);
    expect(await missed({reminders:[{before:'1 day',email:'off'},{before:'3 days',email:'on'}]})).toEqual(['Too late for any reminder: '+named]);
    expect(await missed({reminders:[{before:'3 days',email:'on'},{before:'2 hours',email:'on'}]})).toEqual(['Too late for the reminder 3 days before: '+named]);
    expect(card().consequences[0]).toMatch(/^Everybody with a website booking gets reminders 3 days before and 2 hours before it starts\./);
  });
  it('do not count anybody the database writes to only once: whoever has had it, and whoever could not get it, until the booking is moved',async()=>{
    const start='2026-12-26T15:00:00.000Z',place=(at:string)=>({start:at,end:at,resource:null});
    const booking=business.addBooking(service,start,confirmedAt('2026-12-24T13:00:00.000Z')),[made]=booking.history,moved=(from:string)=>({at:'2026-12-24T13:30:00.000Z',action:'reschedule',note:null,previous:place(from),next:place(start)});
    const counts=async(had:Partial<OutboundMessage>,history:OperationBooking['history'],input:unknown)=>{
      business.state.sent=[recorded({bookingId:booking.id,automatic:'confirmation',channel:'email',...had})];
      booking.history=[made!,...history];
      talk=new PracticeConversation(business,[messages]);
      await automatic(input);
      return [card().risk,card().consequences.join(' ').includes('At the moment that is 1 message, for '+booking.reference)];
    };
    const later=[moved('2026-12-27T15:00:00.000Z')],unit=[moved(start)];
    for(const [had,history,again] of [[{status:'sent'},[],false],[{status:'queued'},[],false],[{status:'failed'},[],false],[{status:'cancelled'},[],false],[{status:'sent'},later,false],
      [{status:'failed'},later,true],[{status:'failed'},unit,false],[{status:'sent',channel:'sms'},[],true],[{status:'sent',automatic:'reminder'},[],true]] as [Partial<OutboundMessage>,OperationBooking['history'],boolean][])
      expect(await counts(had,history,{confirmation_email:'on'}),JSON.stringify([had,history])).toEqual([again?'high':'medium',again]);
    // A reminder that was switched off for a moment. One that came before this one was due is another one.
    business.now='2026-12-25T16:00:00.000Z';
    for(const [createdAt,again] of [['2026-12-25T15:01:00.000Z',false],['2026-12-25T14:59:00.000Z',true]] as const)
      expect(await counts({automatic:'reminder',createdAt},[],{reminders:[{before:'1 day',email:'on'}]}),createdAt).toEqual([again?'high':'medium',again]);
  });
  it('count and name only customers who really get one, and no more than a few of them',async()=>{
    const said=async(...bookings:[start:string,who:ReturnType<typeof guest>][])=>{
      business.state.bookings=[];
      for(const [start,who] of bookings)business.addBooking(service,start,{...who,...confirmedAt('2026-12-20T07:00:00.000Z')});
      talk=new PracticeConversation(business,[messages]);
      await automatic({reminders:[{before:'1 day',sms:'on'}]});
      return card().consequences.join(' ');
    };
    const quiet=guest(2),far=guest(3,{phone:'+447700900123'}),silent=guest(4,{phone:null}),due=(minute:number)=>'2026-12-25T13:0'+minute+':00.000Z';
    business.suppressed.add(quiet.customer.phone!);
    expect(await said([due(1),guest(1)],[due(2),quiet],[due(3),far],[due(4),silent])).toMatch(/At the moment that is 1 message, for LMN-\d+ of Guest 1 \(Fri, Dec 25, 2026, 8:01 AM\)\. Nobody/);
    // The same for the first one that is still to come.
    expect(await said(['2026-12-26T15:00:00.000Z',silent],['2026-12-27T15:00:00.000Z',quiet],['2026-12-28T15:00:00.000Z',far],['2026-12-29T15:00:00.000Z',guest(1)]))
      .toContain('The first reminder is due Mon, Dec 28, 2026, 10:00 AM, for the booking of Guest 1 on Tue');
    expect(await said(['2026-12-26T15:00:00.000Z',silent])).toMatch(/1 day before it starts\. Whoever .*None of the bookings you have now gets one/);
    expect(await said(...[1,2,3,4,5,6,7].map(n=>[due(n),guest(n)] as [string,ReturnType<typeof guest>]))).toMatch(/that is 6 messages, for LMN-\d+ of Guest 1 \([^)]*\), .* of Guest 6 \([^)]*\) and 1 more\./);
  });
  it('promise nothing to a business that nobody can ever book on a website',async()=>{
    for(const [type,answers] of [['EQUIPMENT_RENTAL',{ageRule:'Yes'}],['EVENT_RENTAL',{minimumAge:'20'}],['VEHICLE_RENTAL',{}],['TOURS_EXPERIENCES',{paymentPolicy:'Deposit'}]] as const){
      openAs(type,answers);
      const nobody=[expect.stringMatching(/^Nobody gets these messages for now.*only go out for bookings made on your website/)];
      await automatic({confirmation_email:'on',reminders:[{before:'1 day',email:'on'}]});
      expect(card().consequences,type).toEqual(nobody);
      await talk.approveAll();
      expect(await talk.use('get_automatic_messages'),type).toMatchObject({goesOutNow:[],problems:[expect.any(String)],confirmation:{email:{on:true}}});
      await automatic({confirmation_email:'off',reminder_email_text:'Hello.'});
      expect(card().consequences,type).toEqual(nobody);
    }
  });
  it('say that the place is missing where customers come to the business, unless the owner chose the words',async()=>{
    const detailing=(serviceMode:'Mobile'|'Shop')=>()=>business.addService({mode:'CONFIGURABLE_PACKAGE',
      detailing:{serviceMode,serviceArea:serviceMode==='Mobile'?'Miami':'',mobileSurcharge:0,vehicles:[{id:'suv',label:'SUV',multiplierBp:10000}]}});
    for(const [type,visited,offer] of [['TOURS_EXPERIENCES',true],['VEHICLE_RENTAL',true],['AUTO_DETAILING',true,detailing('Shop')],
      ['AUTO_DETAILING',false,detailing('Mobile')],['HOUSEKEEPING',false],['JUNK_REMOVAL',false]] as [BusinessType,boolean,(()=>string)?][]){
      openAs(type);
      offer?.();
      const missing=()=>card().consequences.some(line=>line.includes('do not say where to go'));
      await automatic({confirmation_email:'on'});
      expect(missing(),type).toBe(visited);
      await automatic({confirmation_email:'on',confirmation_email_text:'We meet at pier 5.'});
      expect(missing(),type).toBe(false);
    }
  });
  it('do not promise more than the connection can do',async()=>{
    business.connections={sms:'simulated'};
    await automatic({confirmation_sms:'on'});
    expect(card().consequences).toEqual(expect.arrayContaining([
      expect.stringMatching(/only reaches customers who gave a phone number with its country code/),expect.stringMatching(/^This is a test connection/)]));
    expect((await talk.approve(1)).message).toMatch(/nothing really leaves/);
    // Without a connection nothing can be switched on, but words can be changed and everything can be switched off.
    business.connections={sms:'not_connected'};
    await refused(automatic({reminders:[{before:'1 day',sms:'on'}]}),/^Texts cannot be sent from Booking Lumin yet/);
    await automatic({confirmation_sms_text:'You are booked.'});
    expect(card().warnings).toEqual([expect.stringMatching(/^Texts cannot be sent/)]);
    expect((await automatic({confirmation_sms:'off'})).failed).toBe(false);
  });
  it('warn while the time zone can still change, because the settings could not be opened afterwards',async()=>{
    business.state.settings.timezoneLocked=false;
    await automatic({confirmation_email:'on'});
    expect(card().warnings).toEqual([expect.stringMatching(/^Check the time zone.*America\/New_York/)]);
    await talk.approveAll();
    business.state.settings.timezone='America/Chicago';
    const locked=/cannot be opened, because the time zone of the business was changed.*still goes out/;
    await refused(talk.use('get_automatic_messages'),locked);
    await refused(automatic({confirmation_email:'off'}),locked);
  });
});

describe('a proposal for automatic messages',()=>{
  it('is outdated when somebody changed the same text, and keeps what somebody changed elsewhere',async()=>{
    save(fromPortal());
    await automatic({confirmation_email_text:'New words.'});
    await automatic({confirmation_email_text:'Newer words.'});
    await automatic({confirmation_email:'off'});
    const edit=(trigger:string,body:string)=>
      save({...config(),templates:config().templates.map(item=>item.trigger===trigger?{...item,body}:item)},business.state.planner!.revision+1);
    edit('reminder','Edited in the Portal.');
    expect(await talk.approve(1)).toMatchObject({outcome:'applied'});
    expect([wordsOf('booking.confirmed','email')!.body,wordsOf('reminder','email')!.body]).toEqual(['New words.','Edited in the Portal.']);
    edit('booking.confirmed','Edited in the Portal as well.');
    expect(await talk.approve(2)).toMatchObject({outcome:'stale',message:expect.stringMatching(/^The automatic messages/)});
    // Off is off, whatever the words say by now. They are kept.
    expect(await talk.approve(3)).toMatchObject({outcome:'applied'});
    expect([config().events[1]!.channels,wordsOf('booking.confirmed','email')!.body]).toEqual([[],'Edited in the Portal as well.']);
  });
  it('waits for an earlier one about them, and goes with it when that is rejected',async()=>{
    await automatic({confirmation_email:'on'});
    await automatic({reminders:[{before:'1 day',email:'on'}]});
    expect(Object.keys(rows())).toEqual(['Reminder 1 day before by email','Reminder email']);
    expect(await talk.approve(2)).toMatchObject({outcome:'blocked'});
    await talk.reject(1);
    expect(talk.proposal(2)).toMatchObject({status:'withdrawn',problem:expect.stringContaining('#1')});
    expect(business.state.planner).toBeNull();
  });
  it('can be corrected: a new version with the same name says everything itself',async()=>{
    const version=(input:object,ref='msgs')=>automatic({...input,ref});
    await version({confirmation_email:'on',confirmation_sms:'on'},'first');
    // "In Spanish, please", "without the text, please", "with other words, please": alone they would replace everything by nothing.
    for(const input of [{language:'es'},{confirmation_sms:'off'},{confirmation_email_text:'You are booked.'}])
      await refused(version(input,'first'),/in the same proposal/);
    await talk.reject(1);
    save({...fromPortal(),events:[]});
    await version({confirmation_email:'on',confirmation_email_text:'You are booked.'});
    // "By text as well, please." What only waited must not count as done.
    expect((await version({confirmation_email:'on',confirmation_sms:'on'})).replaces).toBe(2);
    expect(Object.keys(rows())).toEqual(['Confirmation by email','Confirmation by text','Confirmation email','Confirmation text message']);
    expect(card()).toMatchObject({title:'Switch on confirmations',
      consequences:expect.arrayContaining([expect.stringMatching(/a confirmation by email and text right away/)])});
    await version({language:'es',confirmation_email:'on',confirmation_email_subject:'Reserva',confirmation_email_text:'Hola',
      reminder_email_subject:'R',reminder_email_text:'Hola'});
    expect(rows()).toMatchObject({Language:['American English','Spanish'],'Confirmation by email':['off','on'],
      'Confirmation email':[null,expect.stringMatching(/^Subject: Reserva\n\nHola\n.*sobre su reserva/s)]});
    expect(card()).toMatchObject({title:'Switch on the confirmation by email'});
    await talk.approveAll();
    expect(talk.proposals.map(proposal=>proposal.status)).toEqual(['rejected','withdrawn','withdrawn','applied']);
    expect(config()).toMatchObject({locale:'es',events:[{event:'booking.confirmed',channels:['email']}],reminders:fromPortal().reminders});
    // Nor does a reminder count as gone because the first version switches it off.
    await version({reminders:[{before:'1 hour',email:'off'}]},'less');
    expect((await version({reminders:[{before:'1 hour',email:'off'}],confirmation_sms:'on'},'less')).replaces).toBe(5);
    expect(Object.keys(rows())).toEqual(['Confirmation by text','Reminder 1 hour before by email','Confirmation text message']);
    await version({reminders:[{before:'1 hour',email:'on'}],confirmation_sms:'on'},'less');
    expect([card().title,Object.keys(rows())]).toEqual(['Switch on the confirmation by text',['Confirmation by text','Confirmation text message']]);
  });
  it('can rely on business details that still wait, and waits for them',async()=>{
    business.state.settings.phone='';
    await refused(automatic({confirmation_sms:'on'}),/^The business has no phone number yet/);
    await talk.use('propose_business_details',{phone:'+13055550199'});
    await automatic({confirmation_sms:'on'});
    expect(rows()['Confirmation text message']![1]).toContain('Call +13055550199.');
    expect(await talk.approve(2)).toMatchObject({outcome:'blocked'});
    await talk.approveAll();
    expect(leaves('confirmation','sms').message.body).toContain('Call +13055550199.');
  });
  it('is not applied when the business can no longer do it',async()=>{
    await automatic({confirmation_email:'on'});
    business.connection='not_connected';
    expect(await talk.approve(1)).toMatchObject({outcome:'failed',message:expect.stringMatching(/not connected/)});
    business.connection='connected';
    business.conflicts.add('notifications');
    await automatic({confirmation_email:'on'});
    expect(await talk.approve(2)).toMatchObject({outcome:'failed'});
    expect(business.state.planner).toBeNull();
  });
  it('shows every value of its command',async()=>{
    save(fromPortal());
    await automatic({confirmation_email:'off',confirmation_sms:'on',confirmation_sms_text:'Ok {{slotDate}}',reminder_sms_text:'Hola',language:'es',
      reminders:[{before:'1 hour',email:'off',sms:'on'},{before:'3 days',email:'on'}],reminder_email_subject:'Hola',reminder_email_text:'Hola {{slotTime}}'});
    const step=talk.proposal(1).steps[0]!;
    expect(Object.keys(step.command as object).sort()).toEqual(['confirmation','locale','reminders','texts']);
    expect(await hiddenValues(step,plannedView(realView(business.port()),[],talk.kinds),talk.kinds)).toEqual([]);
  });
  it('knows all placeholders of the settings, and names them when another one is used',async()=>{
    const values={tenantName:'Sunny Side',customerName:'Maria Lopez',customerEmail:'maria@guest.example',bookingReference:REFERENCE,
      slotStart:'Dec 25, 2026, 10:00 AM',slotEnd:'Dec 25, 2026, 12:00 PM',slotDate:'Dec 25, 2026',slotTime:'10:00 AM',
      customerPhone:'+1 305 555 0111',total:'$120.00'};
    const names=Object.keys(values);
    await automatic({confirmation_email:'on',confirmation_email_text:names.map(name=>name+' {{'+name+'}}').join('\n')});
    await talk.approveAll();
    expect(leaves('confirmation','email').message.body.split('\n').slice(0,10)).toEqual(Object.entries(values).map(([name,value])=>name+' '+value));
    // The state of the booking would always be the English word "confirmed". Words from the Portal that have it still work.
    for(const other of ['serviceName','location','bookingState']){
      const {error}=await automatic({confirmation_email_text:'For {{'+other+'}}'});
      expect(error).toContain('contains {{'+other+'}}, which automatic messages do not know. They have no name of the service and no place.');
      for(const name of names)expect(error).toContain('{{'+name+'}}');
    }
    save({...fromPortal(),templates:fromPortal().templates.map(item=>({...item,body:'It is {{bookingState}}.'}))});
    expect(leaves('confirmation','email').message.body).toMatch(/^It is confirmed\./);
  });
  it('is refused with the reason and a way out',async()=>{
    const booking=business.addBooking(service,'2026-12-26T15:00:00.000Z');
    save({...fromPortal(),reminders:Array.from({length:10},(_,n)=>({id:'r'+n,offsetMinutes:n+1,channels:['email']}))});
    for(const [input,reason] of [
      [{},/already set exactly like this/],
      [{confirmation_email:'on'},/already set exactly like this/],
      [{confirmation_sms_text:'Hi'},/^Nobody gets the confirmation text message, because it is switched off/],
      [{confirmation_email_text:' '},/^confirmation_email_text is empty/],
      [{confirmation_email_text:'Le esperamos.',language:undefined},/^language is missing\. Give the one you wrote in/],
      [{confirmation_email_text:'Hi {customerName}'},/exactly like \{\{customerName\}\}/],
      [{confirmation_email_subject:'a\nb'},/line breaks/],
      [{confirmation_email_subject:'x'.repeat(201)},/longer than 200/],
      [{confirmation_email_text:'x'.repeat(4001)},/longer than 4000/],
      [{confirmation_sms:'on',confirmation_sms_text:'x'.repeat(600)},/^The words of the confirmation text message are \d+ characters too long, together with what/],
      [{confirmation_email_text:'Dear '+booking.customer.name},/^Every customer gets these words.*\{\{customerName\}\}/],
      [{confirmation_email_text:'About '+booking.reference},/^Every customer gets these words.*\{\{bookingReference\}\}/],
      [{confirmation_email_text:'Pay at evil.example/now or call +1 900 555 0199'},/contains evil\.example\/now, \+1 900 555 0199, which is not a contact of/],
      [{reminders:[{before:'5 hours'}]},/^Say whether the reminder 5 hours before goes out by email, by sms or both/],
      [{reminders:[{before:'5 hours',sms:'off'}]},/^There is no reminder 5 hours before\. These exist: 10 minutes, .* and 1 minute\.$/],
      [{reminders:[{before:'1 day',email:'on'},{before:'24 hours',sms:'on'}]},/named twice/],
      [{reminders:[{before:'366 days',email:'on'}]},/between 1 minute and 365 days/],
      [{reminders:[{before:'0 days',email:'on'}]},/between 1 minute and 365 days/],
      [{reminders:[{before:'tomorrow',email:'on'}]},/like 1 day, 2 hours/],
      [{reminders:[{before:'1 day',email:'on'}]},/at most 10 reminders/],
    ] as [unknown,RegExp][])await refused(automatic(input),reason);
    business.state.planner=null;
    await refused(automatic({confirmation_email:'off'}),/^Nothing goes out by itself yet/);
    await refused(automatic({reminders:[{before:'1 day',email:'off'}]}),/^There is no reminder 1 day before\. No reminder is switched on\.$/);
    // Whatever a command says, settings that the product would not take are never proposed.
    const {refusal}=talk.kinds.get('messages.automatic')!,texts=[{rule:'confirmation',channel:'email',body:''}];
    expect(await refusal!(realView(business.port()),{confirmation:{email:true},texts})).toMatch(/^These settings cannot be saved\. templates 0 body Too small/);
    business.state.settings.email='';
    await refused(automatic({confirmation_email:'on'}),/^The business has no email address yet/);
    business.connection='not_connected';
    await refused(automatic({confirmation_email:'on'}),/^Emails cannot be sent from Booking Lumin yet/);
    expect(talk.proposals).toEqual([]);
  });
  it('lets a contact pass that the owner typed, and says so',async()=>{
    business.state.settings.websiteUrl='https://www.sunny.example/';
    talk.ownerText='Put the map into the confirmation: maps.example/lot-7';
    await automatic({confirmation_email:'on',confirmation_email_text:'Map: https://maps.example/lot-7 or https://sunny.example/parking. Call 305 555 0100.'});
    expect(card().warnings).toEqual(['In the words, but not in your business details: https://maps.example/lot-7. You typed it yourself.']);
  });
  it('warns of the gap that customers without a phone number would read in an email, also in words that are switched on again',async()=>{
    const gap=[expect.stringMatching(/^Customers who gave no phone number see a gap .*\{\{customerPhone\}\}/)],body='We call you on {{customerPhone}}.';
    await automatic({confirmation_email:'on',confirmation_email_text:body});
    expect(card().warnings).toEqual(gap);
    save({...fromPortal(),events:[],templates:fromPortal().templates.map(item=>({...item,body}))});
    await automatic({confirmation_email:'on'});
    expect(card().warnings).toEqual(gap);
    // Without a number no text leaves, and these words are not about to go out.
    for(const input of [{confirmation_sms:'on',confirmation_sms_text:body},{confirmation_sms:'on'}]){
      await automatic(input);
      expect(card().warnings).toEqual([]);
    }
  });
  it('lets the name of the business and a signature of the owner pass, also when a customer has that name',async()=>{
    open({name:'Maria Lopez Cleaning'});
    business.addBooking(service,'2026-12-26T15:00:00.000Z');
    const write=(text:string)=>automatic({confirmation_email:'on',confirmation_email_text:text}),signed='Hello {{customerName}}, thank you for booking with Maria Lopez Cleaning!\n\nBest regards,\nMaria Lopez';
    await refused(write(signed),/^Every customer gets these words.* A signature that the owner typed has to stand alone in the last line\.$/);
    talk.ownerText='Sign it with Maria Lopez.';
    expect((await write(signed)).failed).toBe(false);
    await refused(write('Hello Maria Lopez, you are booked.\n\nBest regards,\nMaria Lopez'),/^Every customer gets these words/);
  });
  it('reminds the owner that money only goes back when they pay it',async()=>{
    await automatic({confirmation_email:'on',confirmation_email_text:'You are booked. If it rains, you get your money back.'});
    expect(card().warnings).toEqual([expect.stringMatching(/Booking Lumin pays nothing back.*at your payment provider/)]);
  });
});

describe('looking up automatic messages',()=>{
  const look=()=>talk.use('get_automatic_messages');
  it('shows that nothing goes out, and what customers would read',async()=>{
    const {body,subject}=readyWords('en',{rule:'reminder',channel:'email'});
    expect(await look()).toMatchObject({goesOutNow:[],note:'Nothing was ever set up.',language:'English',
      reminders:{times:[],email:{on:false,words:'ready words, used when it is switched on',subject,text:body}},
      email:{connection:'connected',from:'Sunny Side via Booking Lumin <bookings@platform.example>',answersGoTo:'hello@sunny.example'},sms:{from:'+15005550006'}});
  });
  it('counts only what is really sent, and names what was saved for nothing',async()=>{
    save(fromPortal());
    const result=await look();
    const both=['confirmation by email','reminder 1 hour before by email'];
    expect(result).toMatchObject({goesOutNow:both,savedButNeverSent:['booking cancelled by email'],
      confirmation:{email:{on:true,words:'the owner\'s own',subject:'Confirmed',text:'We expect you on {{slotDate}}.'},sms:{on:false}},
      reminders:{times:[{before:'1 hour',by:['email']}],email:{on:true,subject:'Sunny Side',text:'See you at {{slotTime}}.'}}});
    expect(result.rules.join(' ')).toMatch(/made on the website.*goes out once.*more than six hours before.*had booked by then.*After a move it goes out again/s);
    business.connections={email:'not_connected'};
    expect(await look()).toMatchObject({goesOutNow:[],email:{connection:'not connected: nothing can be sent'},
      problems:[expect.stringMatching(/^Emails cannot be/)]});
    business.connections={email:'simulated'};
    expect(await look()).toMatchObject({goesOutNow:both,email:{connection:expect.stringMatching(/test connection/)}});
  });
  it('shows the numbers in the owner\'s own words, so that they can be written again with one more sentence',async()=>{
    const words='Call skipper Bob: +1 305 555 0177. Map: maps.example/pier-3. The rest goes to DE89370400440532013000.';
    save({...fromPortal(),templates:fromPortal().templates.map(item=>item.trigger==='reminder'?{...item,body:words}:item)});
    const {text}=(await look()).reminders.email;
    expect(text).toBe(words);
    await automatic({reminder_email_text:text+' Bring a towel.'});
    // They were approved before, so there is nothing to say about them.
    expect(card().warnings).toEqual([]);
    await talk.approveAll();
    expect(wordsOf('reminder','email')!.body).toBe(words+' Bring a towel.');
    await refused(automatic({reminder_email_text:words+' Or +1 900 555 0199.'}),/contains \+1 900 555 0199, which is not a contact/);
  });
  it('says when a text from the Portal is too long to be sent, and what already waits',async()=>{
    save({...fromPortal(),events:[{event:'booking.confirmed',channels:['sms']}],
      templates:[...fromPortal().templates,{trigger:'booking.confirmed',channel:'sms',locale:'en-US',body:'x'.repeat(2000)}]});
    await automatic({confirmation_sms_text:'You are booked.'});
    expect(await look()).toMatchObject({confirmation:{sms:{on:true,problem:expect.stringMatching(/never sent/)}},
      waitingForApproval:[{number:1,title:'New words for the confirmation text message'}]});
    // The Portal takes any tag of the right shape as a language.
    save({...fromPortal(),locale:'en-12',events:[{event:'booking.confirmed',channels:['sms']}],
      templates:[...fromPortal().templates,{trigger:'booking.confirmed' as const,channel:'sms' as const,locale:'',body:'Total: {{total}}'}].map(item=>({...item,locale:'en-12'}))});
    expect(await look()).toMatchObject({language:'en-12',goesOutNow:['confirmation by text','reminder 1 hour before by email'],confirmation:{sms:{on:true,text:'Total: {{total}}'}}});
    expect(leaves('confirmation','sms')).toMatchObject({problem:null,message:{body:expect.stringContaining('Total: $120.00')}});
  });
});

describe('a message',()=>{
  let maria:OperationBooking;
  beforeEach(()=>{maria=business.addBooking(service,'2026-12-25T15:00:00.000Z');});
  const receivers=(n?:number)=>card(n).message!.messages.map(message=>message.name);
  it('to one customer shows the finished words, and cannot be undone',async()=>{
    await send({channel:'email',subject:'Your booking',text:'Dear {{customerName}}, see you {{slotDate}}.',booking_ids:[maria.id]});
    expect(card()).toMatchObject({title:'Email to Maria Lopez about '+maria.reference,risk:'high',evidence:{items:['1 person gets it']},
      message:{replyTo:'hello@sunny.example',messages:[{body:expect.stringMatching(/^Dear Maria Lopez, see you Friday, December 25, 2026\./)}]},
      consequences:[expect.stringMatching(/cannot be called back/),'Answers go to hello@sunny.example, not into Booking Lumin.']});
    await send({channel:'sms',text:'Ya vamos.',language:'es',booking_ids:[maria.id]});
    expect(card()).toMatchObject({title:'Text to Maria Lopez about '+maria.reference,message:{messages:[{body:expect.stringMatching(/¿Preguntas\?/)}]},
      consequences:[expect.anything(),'Nobody reads answers to a text, so it asks people to call +13055550100.']});
  });
  it('names whoever really gets it',async()=>{
    maria.customer.phone=null;
    const other=business.addBooking(service,'2026-12-25T17:00:00.000Z',guest(1));
    await send({channel:'sms',text:'On our way.',booking_ids:[maria.id,other.id]});
    await send({channel:'sms',confirmation_for:[maria.id,other.id]});
    expect([card(1).title,card(2).title]).toEqual(['Text to Guest 1 about '+other.reference,'Send the confirmation of '+other.reference+' again by text']);
    expect(card(2).warnings).toEqual(['Not included: Maria Lopez (no phone number).']);
    // By email she can be reached, but not more often than one person may be within a day.
    business.state.outbox=Array.from({length:5},()=>({channel:'email',address:maria.customer.email}) as never);
    await send({channel:'email',subject:'Late',text:'On our way.',booking_ids:[maria.id,other.id]});
    expect([card().title,receivers(),card().warnings]).toEqual(['Email to Guest 1 about '+other.reference,['Guest 1'],['Not included: Maria Lopez (the limit of messages to one person within 24 hours is reached).']]);
  });
  it('counts people and not messages in its title',async()=>{
    const second=business.addBooking(service,'2026-12-28T15:00:00.000Z',{customer:{...maria.customer,email:'Maria@Guest.example'}}),other=business.addBooking(service,'2026-12-25T17:00:00.000Z',guest(1));
    const about=async(...booking_ids:string[])=>{
      await send({channel:'email',subject:'Your visit',text:'We come on {{slotDate}}.',booking_ids});
      return [card().title,card().evidence.items,receivers().length];
    };
    expect(await about(maria.id,second.id)).toEqual(['2 emails to Maria Lopez about their bookings',['1 person gets it'],2]);
    expect(await about(maria.id,second.id,other.id)).toEqual(['Email to 2 people about their bookings',['2 people get it'],3]);
  });
  it('ends with business details that still wait, and waits for them',async()=>{
    await talk.use('propose_business_details',{phone:'+13055550199'});
    await send({channel:'sms',text:'On our way.',booking_ids:[maria.id]});
    expect(card(2).message!.messages[0]!.body).toContain('Call +13055550199.');
    expect(await talk.approve(2)).toMatchObject({outcome:'blocked'});
    await talk.approveAll();
    expect(business.state.outbox).toMatchObject([{body:expect.stringContaining('Call +13055550199.')}]);
  });
  it('does not wait for a new location, which says nothing about it',async()=>{
    await talk.use('propose_location',{name:'Office',address:'1 Main Street, Miami',type:'office'});
    await send({channel:'sms',text:'On our way.',booking_ids:[maria.id]});
    expect(await talk.approve(2)).toMatchObject({outcome:'applied'});
  });
  it('that names a place is outdated once the place is called something else, and the card with the new name says so',async()=>{
    const id=business.addLocation('Sunny Side'),rename=(name:string)=>talk.use('propose_location',{location_id:id,name});
    // Every message has the name of the business in it, and here the place is called like the business.
    maria.location='Sunny Side';
    await send({channel:'sms',text:'On our way.',booking_ids:[maria.id]});
    await rename('Main shop');
    expect(card().warnings).toEqual([]);
    expect(await talk.approve(2)).toMatchObject({outcome:'applied'});
    // The server reads the place of a booking from the settings of the moment.
    maria.location='Main shop';
    for(const text of ['We meet at {{location}}.','Come to Main shop.'])await send({channel:'sms',text,booking_ids:[maria.id]});
    await rename('Harbour garage');
    expect(card().warnings).toEqual(['What #3 and #4 would tell the customer is no longer true after this. Reject them, or have them written again.']);
    // Written with the old name, although the new one already waits.
    await send({channel:'sms',text:'See you soon at {{location}}.',booking_ids:[maria.id]});
    expect(await talk.approve(5)).toMatchObject({outcome:'applied'});
    maria.location='Harbour garage';
    expect(await talk.approve(3)).toMatchObject({outcome:'stale'});
    // The others say the same and go with it.
    expect([4,6].map(n=>talk.proposal(n).status)).toEqual(['withdrawn','withdrawn']);
    expect(await talk.approve(1)).toMatchObject({outcome:'applied'});
    expect(business.state.outbox.map(({body})=>body)).toEqual([expect.stringContaining('On our way.')]);
  });
  it('waits for the new name of a place, and says the new one, but leaves other places and what customers typed alone',async()=>{
    const id=business.addLocation('Main shop'),other=business.addLocation('Airport office'),rename=(name:string)=>talk.use('propose_location',{location_id:id,name});
    const said=async(over:Partial<OperationBooking>)=>{
      Object.assign(maria,over);
      await send({channel:'sms',text:'We meet at {{location}}.',booking_ids:[maria.id]});
      return card().message!.messages[0]!.body.split('.')[0]!.replace('Sunny Side: ','');
    };
    Object.assign(business.state.inventory.services.find(item=>item.id===maria.serviceId)!,{locationId:id});
    await rename('Harbour garage');
    expect(await said({location:'Main shop'})).toBe('We meet at Harbour garage');
    expect(await talk.approve(2)).toMatchObject({outcome:'blocked'});
    await talk.approve(1);
    maria.location='Harbour garage';
    expect(await talk.approve(2)).toMatchObject({outcome:'applied'});
    // Booked there before the service moved to another place.
    expect(await said({location:'Airport office'})).toBe('We meet at Airport office');
    expect(business.state.settings.locations.some(item=>item.id===other)).toBe(true);
    expect(await said({location:'18 Palm Avenue',answers:[{label:'Where?',value:'18 Palm Avenue'}]})).toBe('We meet at 18 Palm Avenue');
  });
  it('to an enquiry reminds the assistant that it is still open',async()=>{
    const lead={id:business.id(),revision:0,name:'Tom Baker',email:'tom@guest.example',phone:null,serviceId:service,requestedDate:null,notes:null,
      state:'NEW' as const,createdAt:business.now,bookingId:null,customerId:null};
    business.state.leads.push(lead);
    const result=await send({channel:'email',subject:'Hello',text:'Yes, we can.',enquiry_ids:[lead.id]});
    expect([card().title,result.next]).toEqual(['Email to Tom Baker about an enquiry',expect.stringContaining('propose_enquiry_action')]);
  });
  it('to everybody of a day goes by the clock of the business, and says who is left out',async()=>{
    const other=business.addService({name:'Deep clean'});
    business.addBooking(service,'2026-12-26T04:30:00.000Z',guest(1));// still Friday in New York
    business.addBooking(service,'2026-12-26T05:00:00.000Z',guest(2));// already Saturday
    business.addBooking(other,'2026-12-25T18:00:00.000Z',guest(3));
    business.addBooking(service,'2026-12-25T16:00:00.000Z',{...guest(4),state:'cancelled'});
    business.addBooking(service,'2026-12-25T17:00:00.000Z',guest(5,{phone:null}));
    await send({channel:'sms',text:'We come at {{slotTime}}.',bookings_on:{date:'2026-12-25'}});
    expect(receivers()).toEqual(['Maria Lopez','Guest 3','Guest 1']);
    expect(card()).toMatchObject({title:'Text to 3 people with a booking on Fri, Dec 25, 2026',warnings:['Not included: Guest 5 (no phone number).'],
      evidence:{items:['4 confirmed bookings on Fri, Dec 25, 2026','3 people get it']}});
    await send({channel:'sms',text:'We come at {{slotTime}}.',bookings_on:{date:'2026-12-25',service_id:other}});
    expect([receivers(),card().title]).toEqual([['Guest 3'],'Text to 1 person with "Deep clean" on Fri, Dec 25, 2026']);
    await refused(send({channel:'sms',text:'Hi',bookings_on:{date:'2026-12-27'}}),/^No confirmed booking starts on Sun, Dec 27, 2026\.$/);
    await refused(send({channel:'sms',text:'Hi',bookings_on:{date:'2026-12-25',service_id:maria.id}}),/^There is no service with this id/);
  });
  it('about today leaves out bookings that are over, unless the whole day is',async()=>{
    business.addBooking(service,'2026-12-24T11:00:00.000Z',guest(1));// over at eight, and it is nine o'clock
    business.addBooking(service,'2026-12-24T13:00:00.000Z',guest(2));
    business.addBooking(service,'2026-12-24T19:00:00.000Z',guest(3));
    await send({channel:'sms',text:'We are running late.',bookings_on:{date:'2026-12-24'}});
    // It is right for a visit that has begun, but whoever reads the card should know.
    expect([receivers(),card().warnings]).toEqual([['Guest 2','Guest 3'],['Not included, because they are already over: 1 booking.',
      'Not all of these bookings are still to come: Guest 2 (its time has begun). They get the same words.']]);
    business.addBooking(service,'2026-12-23T15:00:00.000Z',guest(4));
    await send({channel:'sms',text:'Did you leave an umbrella?',bookings_on:{date:'2026-12-23'}});
    expect([receivers(),card().warnings]).toEqual([['Guest 4'],[]]);
    business.addBooking(service,'2026-12-22T15:00:00.000Z',{...guest(5),state:'completed'});
    await refused(send({channel:'sms',text:'Thank you.',bookings_on:{date:'2026-12-22'}}),/Completed or cancelled ones of that day: 1\..*booking_ids/);
  });
  it('to more than 25 people comes in groups that keep their order and never overlap',async()=>{
    const all=(group?:number)=>send({channel:'sms',text:'We start 15 minutes later.',bookings_on:{date:'2026-12-28'},...(group?{group}:{})});
    const names=Array.from({length:60},(_,n)=>'Guest '+n);
    // Added in the wrong order on purpose. The 60th cannot be reached.
    for(const n of names.keys()){
      const place=59-n;
      business.addBooking(service,new Date(Date.parse('2026-12-28T13:00:00.000Z')+place*600000).toISOString(),guest(place,place===59?{phone:'305 555 1234'}:{}));
    }
    expect((await all()).next).toBe('The 60 bookings of this day make 3 groups of up to 25, in the order of their start. This is group 1. '+
      'Every other group needs its own proposal: the same once more with group 2 and 3.');
    expect(card()).toMatchObject({title:'Text to 25 people with a booking on Mon, Dec 28, 2026, group 1 of 3',
      consequences:expect.arrayContaining(['This reaches only group 1 of 3. Every group needs its own approval.']),
      evidence:{items:['60 confirmed bookings on Mon, Dec 28, 2026','Group 1: from Mon, Dec 28, 2026, 8:00 AM to Mon, Dec 28, 2026, 12:00 PM',
        '25 people get it']}});
    await all(3);
    await all(2);
    expect([...receivers(1),...receivers(3),...receivers(2)]).toEqual(names.slice(0,59));
    expect(card(2)).toMatchObject({title:'Text to 9 people with a booking on Mon, Dec 28, 2026, group 3 of 3',
      warnings:['Not included: Guest 59 (phone number without a country code).']});
    await refused(all(4),/^There is no group 4\. 60 bookings of that day make 3 groups\./);
    // In the afternoon the first group is done. The second one still holds the same people.
    business.now='2026-12-28T19:05:00.000Z';
    await refused(all(1),/^All bookings of group 1 are over already\. Go on with the next group\./);
    talk=new PracticeConversation(business,[messages]);
    await all();
    expect([card().title,receivers()]).toEqual([expect.stringMatching(/group 2 of 3$/),names.slice(25,50)]);
  });
  it('reaches somebody with several bookings in one group only, as far as it holds them',async()=>{
    const write=(group:number)=>send({channel:'email',subject:'The pier',text:'We meet at pier 4.',bookings_on:{date:'2026-12-28'},group});
    const add=(count:number,desk:(n:number)=>boolean)=>{for(let n=0;n<count;n++)business.addBooking(service,new Date(Date.parse('2026-12-28T13:00:00.000Z')+n*60000).toISOString(),
      desk(n)?{customer:{name:'Holiday Desk',email:n%2?'Desk@Agency.example':'desk@agency.example',phone:null}}:guest(n));};
    add(30,n=>n===0||n===29);
    await write(1);
    await write(2);
    expect([receivers(1),receivers(2)].map(names=>names.filter(name=>name==='Holiday Desk').length)).toEqual([1,0]);
    expect([...receivers(1),...receivers(2)]).toHaveLength(29);
    business.state.bookings=[];
    talk=new PracticeConversation(business,[messages]);
    add(28,n=>n<27);
    await write(1);
    await write(2);
    expect([card(1).warnings,card(2).warnings]).toEqual([[expect.stringMatching(/^Nobody gets the same words twice/)],
      ['Holiday Desk also gets a message with an earlier group, because one group holds only 25 bookings.',expect.stringMatching(/^Nobody gets the same words twice/)]]);
  });
  it('is refused when it is not clear who gets it or what it says',async()=>{
    const booking_ids=[maria.id],text='Hi',channel='sms';
    const cancelled=business.addBooking(service,'2026-12-25T15:00:00.000Z',{state:'cancelled'});
    for(const [input,reason] of [
      [{channel,text},/^Choose exactly one audience/],
      [{channel,text,booking_ids,bookings_on:{date:'2026-12-25'}},/^Choose exactly one audience/],
      [{channel,text,booking_ids,group:2},/^group belongs to bookings_on/],
      [{channel,text,bookings_on:{date:'2026-12-25'},group:2},/^There is no group 2\. 1 booking of that day make 1 group\./],
      [{channel,booking_ids},/^Write the text/],
      [{channel,text,booking_ids,language:undefined},/^language is missing\. Give the one you wrote in/],
      [{channel,text,bookings_on:{date:'2026-02-30'}},/bookings_on\.date/],
      [{channel,text,booking_ids:Array.from({length:26},()=>maria.id)},/booking_ids: .*<=25/],
      [{channel,text,confirmation_for:booking_ids},/^The server has the words of the confirmation/],
      [{channel,confirmation_for:[service]},/^There is no booking with the id/],
      [{channel,confirmation_for:[cancelled.id]},/is cancelled, so there is nothing to confirm/],
    ] as [unknown,RegExp][])await refused(send(input),reason);
  });

  describe('that confirms a booking again',()=>{
    it('has good words ready in the customers\' language, also when nothing was ever saved',async()=>{
      const booking=business.addBooking(service,'2026-12-26T15:00:00.000Z',{location:'Main shop'});
      const again=async(channel:string,language?:string)=>{
        talk=new PracticeConversation(business,[messages]);
        await send({channel,confirmation_for:[booking.id],...(language?{language}:{})});
        return card().message!.messages[0]!;
      };
      expect((await again('email')).body).toBe('Hello Maria Lopez,\n\nThank you for your booking. It is confirmed.\n\n'+
        'Standard clean\nDate: Saturday, December 26, 2026\nTime: 10:00 AM\nPlace: Main shop\nBooking number: '+booking.reference+
        '\nTotal: USD 120.00\n\nSee you soon!\n\n--\nSunny Side\n+13055550100\n'+
        'This message is about your booking '+booking.reference+' with Sunny Side. Questions? Just reply.');
      expect(card()).toMatchObject({title:'Send the confirmation of '+booking.reference+' again by email',risk:'high',
        evidence:{items:['The ready confirmation of Booking Lumin in English','1 person gets it']}});
      expect((await again('sms','es')).body).toBe('Sunny Side: Hola, Maria Lopez. Su reserva queda confirmada.\nStandard clean\n'+
        'sábado, 26 de diciembre de 2026, 10:00\nMain shop\nReserva: '+booking.reference+
        '\nTotal: 120,00 USD. ¿Preguntas? Llame al +13055550100. Responda STOP para dejar de recibir mensajes.');
      expect(await again('email','fr')).toMatchObject({subject:'Votre réservation '+booking.reference+' est confirmée',body:expect.stringMatching(
        /^Bonjour Maria Lopez,\n\nMerci.*\n\nStandard clean\nDate : samedi 26 décembre 2026\nHeure : 10:00\nLieu : Main shop\n/s)});
      for(const language of LANGUAGES)for(const channel of ['email','sms']){
        const {body}=await again(channel,language);
        for(const part of ['Maria Lopez','Standard clean','2026','10:00','Main shop',booking.reference,'120'])expect(body,language+' '+channel).toContain(part);
      }
      await talk.approve(1);
      expect(business.state.outbox).toMatchObject([{bookingId:booking.id,booking:{state:'confirmed'}}]);
    });
    it('names the deposit of a rental beside the price, as every other message does',async()=>{
      const usd=(amount:number)=>({amount,currency:'USD'}),pricing={lines:[],subtotal:usd(10000),tax:usd(730),deposit:usd(20000),total:usd(10730)},rental=business.addBooking(service,'2026-12-26T15:00:00.000Z',{pricing});
      await send({channel:'sms',confirmation_for:[rental.id]});
      await send({channel:'sms',text:'You have paid {{total}}.',booking_ids:[rental.id]});
      expect([card(1),card(2)].map(({message})=>/USD.*deposit/.exec(message!.messages[0]!.body)?.[0])).toEqual(Array(2).fill('USD 107.30 + USD 200.00 deposit'));
    });
    it('uses the words the owner has saved, in their language and with their links',async()=>{
      save({...fromPortal(),templates:fromPortal().templates.map(item=>item.trigger==='booking.confirmed'?{...item,
        body:'{{tenantName}}: {{slotStart}} to {{slotEnd}}, {{bookingState}}. {{customerEmail}} {{customerPhone}} Map: https://maps.example/lot-7'}:item)});
      await send({channel:'email',confirmation_for:[maria.id]});
      const [message]=card().message!.messages;
      expect(message!.subject).toBe('Confirmed');
      expect(message!.body.split('\n')[0]).toBe('Sunny Side: Friday, December 25, 2026, 10:00 AM to Friday, December 25, 2026, 12:00 PM, confirmed. '+
        'maria@guest.example +13055550111 Map: https://maps.example/lot-7');
      expect(card().evidence.items[0]).toBe('Your saved confirmation');
      // Another language, or a channel without saved words, gets the ready ones.
      await send({channel:'email',confirmation_for:[maria.id],language:'pt'});
      expect(card().message!.messages[0]!.subject).toMatch(/^A sua reserva/);
      await send({channel:'sms',confirmation_for:[maria.id]});
      expect(card().message!.messages[0]!.body).toMatch(/^Sunny Side: Hi Maria Lopez, your booking is confirmed\./);
      const second=business.addBooking(service,'2026-12-25T19:00:00.000Z',guest(2));
      await refused(send({channel:'email',confirmation_for:[maria.id,second.id]}),
        /contains \{\{slotEnd\}\}, \{\{customerEmail\}\}, \{\{customerPhone\}\}, which is different for every customer.*one booking at a time/);
    });
    it('goes to several people at once, and to those without a place separately',async()=>{
      const [a,b]=[4,5].map(n=>business.addBooking(service,'2026-12-25T1'+n+':30:00.000Z',{...guest(n),location:'Dock '+n}));
      const result=await send({channel:'email',confirmation_for:[maria.id,a!.id,b!.id]});
      expect(card().title).toBe('Send 2 confirmations again by email');
      expect(card().message!.messages.map(message=>/Place: .*/.exec(message.body)![0])).toEqual(['Place: Dock 4','Place: Dock 5']);
      expect(card().warnings).toEqual(['Not included: Maria Lopez ('+maria.reference+'). Without a place the confirmation reads differently, so it needs its own card.']);
      expect(result.next).toBe('Propose the confirmation separately for '+maria.id+'.');
    });
  });
});

describe('the record of messages',()=>{
  const look=(input:unknown={})=>talk.use('list_messages',input);
  let maria:OperationBooking;
  beforeEach(()=>{
    maria=business.addBooking(service,'2026-12-25T15:00:00.000Z');
    const add=(minute:number,over:Partial<OutboundMessage>)=>recorded({bookingId:maria.id,body:'Text '+minute,createdAt:'2026-12-24T13:0'+minute+':00.000Z',...over});
    business.state.sent=[
      add(5,{status:'queued',body:'x'.repeat(500)}),
      add(4,{sentAt:'2026-12-24T13:04:30.000Z',automatic:'confirmation',channel:'email',subject:'Confirmed'}),
      add(3,{status:'failed',problem:{code:'OPTED_OUT',message:'This person does not want messages from this sender.'}}),
      add(2,{status:'unconfirmed',problem:{code:'UNKNOWN_OUTCOME',message:'It is not certain whether this message left.'}}),
      add(1,{sentAt:'2026-12-24T13:01:30.000Z',bookingId:null,leadId:service,body:null,recipient:{name:null,addressHint:'t•••@guest.example'}}),
    ];
  });
  it('says what was sent, what is on its way, and why something was not sent',async()=>{
    const to={to:'Maria Lopez',address:'+1•••••••111',by:'sms',about:maria.reference,kind:'approved by the owner'};
    expect(await look()).toEqual({failed:false,wordsOfOthers:expect.any(String),onItsWay:expect.stringMatching(/the owner can still cancel it under sent messages/),shown:5,total:5,messages:[
      {...to,status:'on_its_way',written:'2026-12-24T08:05',text:'x'.repeat(160)+' […]'},
      {...to,by:'email',kind:'automatic confirmation',status:'sent',written:'2026-12-24T08:04',sent:'2026-12-24T08:04',subject:'Confirmed',text:'Text 4'},
      {...to,status:'not_sent',why:'This person does not want messages from this sender.',written:'2026-12-24T08:03',text:'Text 3'},
      {...to,status:'unclear',why:'It is not certain whether this message left.',written:'2026-12-24T08:02',text:'Text 2'},
      {...to,to:null,address:'t•••@guest.example',about:'an enquiry',status:'sent',written:'2026-12-24T08:01',sent:'2026-12-24T08:01',text:'(no longer stored)'}]});
  });
  it('shows the owner\'s own words as they are, and hides only the contacts of customers in them',async()=>{
    Object.assign(business.state.settings,{phone:'+12125550123',websiteUrl:'https://www.sunny.example/'});
    business.state.sent=[recorded({bookingId:maria.id,body:'Map: https://www.sunny.example/map. Bob is on +1 305 555 0177, we are on +1 212 555 0123. You gave us (305) 555-0111 and Maria@guest.example.'})];
    const {messages:[message],onItsWay}=await look();
    expect(message.text).toBe('Map: https://www.sunny.example/map. Bob is on +1 305 555 0177, we are on +1 212 555 0123. You gave us •••••••111 and M•••@guest.example.');
    // Only what still waits can be cancelled.
    expect(onItsWay).toBeUndefined();
    expect((await talk.use('list_messages',{},{withholdGuestText:true})).messages[0]).toMatchObject({to:'(withheld)',text:'(withheld)'});
    // An address that is cut off could no longer be recognised as one.
    business.state.sent=[recorded({bookingId:maria.id,body:'x'.repeat(145)+' maria@guest.example'})];
    expect((await look()).messages[0].text).toBe('x'.repeat(145)+'  […]');
  });
  it('looks at every contact once, however many messages have it',async()=>{
    business.state.sent=Array.from({length:20},()=>recorded({bookingId:maria.id,body:'Bob is on +1 305 555 0177.\n\n--\nSunny Side\n+13055550100'}));
    const view=realView(business.port()),{readable}=await messages.tools[0]!.run({},{port:business.port(),business:view,guest:(words:string)=>words,waiting:[]} as never) as {readable:string[]};
    expect(readable).toEqual(['+1 305 555 0177','+13055550100']);
  });
  it('can be asked for one booking or one result, and says how far it looked',async()=>{
    for(const booking of [maria.id,maria.reference.toLowerCase()])expect((await look({booking})).total,booking).toBe(4);
    expect((await look({booking:maria.reference,status:'not_sent'})).messages.map((message:any)=>message.text)).toEqual(['Text 3']);
    await refused(look({booking:'LMN-UNKNOWN'}),/^There is no booking with this id or reference/);
    business.state.sent=Array.from({length:230},(_,n)=>({...business.state.sent[0]!,body:'No '+n}));
    business.connections={sms:'simulated'};
    const page=await look();
    expect(page).toMatchObject({shown:20,total:200,next:'20',note:'Only the latest 200 messages were looked at.',
      testConnection:expect.stringMatching(/Nothing really left/)});
    expect((await look({cursor:page.next})).messages[0].text).toBe('No 20');
  });
  it('shows what was just approved and what still waits',async()=>{
    business.state.sent=[];
    await send({channel:'sms',text:'On our way.',booking_ids:[maria.id]});
    expect(await look()).toMatchObject({total:0,waitingForApproval:[{number:1,title:'Text to Maria Lopez about '+maria.reference}]});
    await talk.approve(1);
    expect(await look()).toMatchObject({total:1,
      messages:[{status:'on_its_way',address:'+1•••••••111',text:expect.stringMatching(/^Sunny Side: On our way\./)}]});
  });
});

it('the tools are offered only where they can work',()=>{
  const names=['list_messages','propose_message','get_automatic_messages','propose_automatic_messages'],port=business.port();
  const offered=(missing:object)=>messages.tools.filter(tool=>tool.available({...port,...missing})).map(tool=>tool.name);
  expect(offered({})).toEqual(names);
  expect(offered({messages:undefined})).toEqual(names.slice(2));
  expect(offered({operations:undefined})).toEqual(names.slice(2));
  expect(offered({notifications:undefined})).toEqual(names.slice(0,2));
  // Nobody can opt out of an email, and what is right today can be wrong when the card is approved.
  const [,write,,automatically]=messages.tools as [never,any,never,any];
  for(const tool of [write,automatically])expect(tool.description).toContain('to texts how to opt out');
  expect(write.input.shape.text.description).toMatch(/Write \{\{slotDate\}\} instead of today or tomorrow.* It and \{\{slotTime\}\} are the start; write the end of a rental yourself/);
  // What is added is not written twice, and a new version of a card is a whole one.
  expect(write.description).toMatch(/adds name and phone number of the business and "Questions\?".* to emails also the booking number/);
  expect(automatically.description).toContain('A correction with the same ref has to name everything again');
});
