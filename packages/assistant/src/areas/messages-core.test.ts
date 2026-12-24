import {beforeEach,describe,expect,it} from 'vitest';
import {z} from 'zod';
import type {OperationBooking} from '@lumin/contracts';
import {defineKind,type AreaModule} from '../kinds';
import {hiddenValues} from '../testing/cards';
import {PracticeBusiness} from '../testing/business';
import {PracticeConversation} from '../testing/conversation';
import {plannedView,realView} from '../state';
import {defineTool,type StepDraft} from '../types';
import {canReplyTo,composeMessages,finishedText,LANGUAGES,languageOf,sendMessages,senderName,textNumber,type MessageRequest} from './messages-core';

// A stand-in for the bookings skill: just enough to cancel or move a booking.
const Act=z.strictObject({bookingId:z.guid(),action:z.enum(['cancel','reschedule']),start:z.string().nullable()});
const act=defineKind<z.output<typeof Act>,any>({
  kind:'bookings.action',area:'bookings',object:'booking',command:Act,writes:command=>['booking:'+command.bookingId],
  facts:async(view,command)=>{const b=(await view.operations()).bookings.find(item=>item.id===command.bookingId)!;return {state:b.state,start:b.start};},
  show:(command,facts)=>({target:{id:command.bookingId,name:'Booking'},changes:[{field:'Action',before:facts.start,after:command.action+' '+command.start}]}),
  project:{operations:(value,command)=>({...value,bookings:value.bookings.map(b=>b.id!==command.bookingId?b:{...b,...(command.action==='cancel'?{state:'cancelled'}:{start:command.start})} as OperationBooking)})},
  async apply({port,view,command,key}){
    const b=(await view.operations()).bookings.find(item=>item.id===command.bookingId)!;
    if(command.action==='cancel')await port.operations!.write({action:'cancel',bookingId:b.id,revision:b.revision,idempotencyKey:key});
    else await port.operations!.write({action:'reschedule',bookingId:b.id,revision:b.revision,idempotencyKey:key,date:command.start!.slice(0,10),
      option:{start:command.start!,end:new Date(Date.parse(command.start!)+7200000).toISOString(),resourceId:null,resourceName:null,occupiedStart:command.start!,occupiedEnd:command.start!}});
    return {object:null,lines:['Done.']};
  },
});
const area:AreaModule={kinds:[act,sendMessages],tools:[defineTool({
  name:'write',description:'',input:z.strictObject({request:z.any(),first:z.array(z.any()).optional()}),access:'propose',area:'messages',available:()=>true,label:()=>'Writing',
  async run({request,first=[]},context){
    const steps=first as StepDraft[],message=await composeMessages(context,{...request as MessageRequest,...(steps.length?{view:context.after(steps)}:{})});
    return {kind:'proposal',draft:{area:'messages',title:'Write',steps:[...steps,message.step],consequences:message.consequences,warnings:message.warnings,risk:'high',expiresAt:message.expiresAt}};
  },
})]};
let business:PracticeBusiness,talk:PracticeConversation,service:string;
beforeEach(()=>{
  business=new PracticeBusiness('HOUSEKEEPING');talk=new PracticeConversation(business,[area]);
  service=business.addService();
});
const TOMORROW='2026-12-25T15:00:00.000Z';
const sms=(text:string,...bookingIds:string[])=>({request:{channel:'sms',text,bookingIds}});
const email=(text:string,subject:string,...bookingIds:string[])=>({request:{channel:'email',subject,text,bookingIds}});
const card=(n=1)=>talk.proposal(n).card;

describe('one message',()=>{
  it('is shown and sent word for word, with the business around it',async()=>{
    const booking=business.addBooking(service,TOMORROW);
    const drafted=await talk.use('write',sms('Hi {{customerName}}, we come on {{slotDate}} at {{slotTime}} for {{serviceName}}.',booking.id));
    expect(drafted.failed).toBe(false);
    expect(JSON.stringify(drafted)).not.toContain('5550111');
    const body='Sunny Side: Hi Maria Lopez, we come on Friday, December 25, 2026 at 10:00 AM for Standard clean. Questions? Call +13055550100. Reply STOP to opt out.';
    expect(card()).toMatchObject({message:{channel:'sms',from:'+15005550006',replyTo:null,messages:[{name:'Maria Lopez',address:'+13055550111',subject:null,body,
      detail:booking.reference+' · Standard clean · Fri, Dec 25, 2026, 10:00 AM'}]},steps:[{target:{name:'Text to Maria Lopez'},changes:[]}]});
    expect(await talk.approve(1)).toMatchObject({outcome:'applied',message:'Handed over 1 text for sending. The result is shown under sent messages.'});
    expect(business.state.outbox).toEqual([{channel:'sms',name:'Maria Lopez',address:'+13055550111',bookingId:booking.id,leadId:null,subject:null,body,
      booking:{state:'confirmed',start:TOMORROW},sendBefore:'2026-12-24T16:00:00.000Z',from:'Sunny Side via Booking Lumin',replyTo:null}]);
  });
  it('by email says what it is about and where answers go',async()=>{
    const booking=business.addBooking(service,'2026-12-24T18:00:00.000Z');
    await talk.use('write',email('Bring your keys.','About {{bookingReference}}',booking.id));
    expect(card().message).toEqual({channel:'email',from:'Sunny Side via Booking Lumin <bookings@platform.example>',replyTo:'hello@sunny.example',messages:[{
      name:'Maria Lopez',address:'maria@guest.example',detail:expect.any(String),subject:'About '+booking.reference,
      body:'Bring your keys.\n\n--\nSunny Side\n+13055550100\nThis message is about your booking '+booking.reference+' with Sunny Side. Questions? Just reply.'}]});
    // Not later than the visit, neither the approval nor the sending.
    expect(talk.proposal(1).expiresAt).toBe('2026-12-24T18:00:00.000Z');
    await talk.approveAll();
    expect(business.state.outbox[0]!.sendBefore).toBe('2026-12-24T18:00:00.000Z');
  });
  it('addresses nobody by an advertisement, and its card still says who it is',async()=>{
    const booking=business.addBooking(service,TOMORROW,{customer:{name:'Win\u2028at evil.com',email:'maria@guest.example',phone:null}});
    await talk.use('write',email('Hello {{customerName}}.','For {{customerName}}',booking.id));
    expect(card().message!.messages[0]).toMatchObject({name:'Win at evil.com',subject:'For Customer',body:expect.stringMatching(/^Hello Customer\.\n/)});
    expect(await talk.approve(1)).toMatchObject({outcome:'applied'});
  });
  it('is checked the way a person reads it',async()=>{
    const booking=business.addBooking(service,TOMORROW);
    for(const text of ['Pay at evil.c\u200bom/pay','Pay at evil．com/pay','Call 297 - 593 - 4567 to pay','Tel.2975934567'])
      expect(await talk.use('write',email(text,'Hello',booking.id)),text).toMatchObject({failed:true,error:expect.stringMatching(/not a contact of this business/)});
    expect(talk.proposals).toEqual([]);
  });
  it('to an enquiry works, and cannot speak about a booking',async()=>{
    business.state.leads.push({id:business.id(),revision:0,name:'Tom Baker',email:'tom@guest.example',phone:null,serviceId:service,requestedDate:'2027-01-05',notes:null,
      state:'NEW',createdAt:business.now,bookingId:null,customerId:null});
    const leadIds=[business.state.leads[0]!.id];
    expect(await talk.use('write',{request:{channel:'email',subject:'Hello',text:'Your {{bookingReference}}',leadIds}})).toMatchObject({failed:true,error:expect.stringContaining('{{bookingReference}}')});
    await talk.use('write',{request:{channel:'email',subject:'Hello',text:'{{customerName}}, is {{slotDate}} still fine?',leadIds}});
    expect(card().message!.messages[0]).toMatchObject({address:'tom@guest.example',detail:'Enquiry · Standard clean',body:expect.stringMatching(/^Tom Baker, is Tuesday, January 5, 2027 still fine\?/)});
    await talk.approveAll();
    expect(business.state.outbox[0]).toMatchObject({leadId:leadIds[0],booking:null});
  });
});

describe('together with a change',()=>{
  it('tells the customer about a cancellation only when it has happened',async()=>{
    const booking=business.addBooking(service,TOMORROW),cancel={kind:'bookings.action',command:{bookingId:booking.id,action:'cancel',start:null}};
    await talk.use('write',{...sms('Your visit is cancelled.',booking.id),first:[cancel]});
    expect(card().message!.messages[0]!.detail).toMatch(/ · cancelled$/);
    await talk.approveAll();
    expect(business.state.bookings[0]!.state).toBe('cancelled');
    expect(business.state.outbox[0]).toMatchObject({booking:{state:'cancelled',start:TOMORROW},sendBefore:'2026-12-24T16:00:00.000Z'});
  });
  it('uses the new time after a move, and waits for a move that was proposed before',async()=>{
    const booking=business.addBooking(service,TOMORROW),start='2026-12-28T15:00:00.000Z';
    await talk.use('write',{...sms('Now {{slotDate}}.',booking.id),first:[{kind:'bookings.action',command:{bookingId:booking.id,action:'reschedule',start}}]});
    expect(card().message!.messages[0]!.body).toContain('Now Monday, December 28, 2026.');
    await talk.use('write',sms('See you {{slotDate}}.',booking.id));
    expect(card(2).message!.messages[0]!.body).toContain('Monday, December 28');
    expect(await talk.approve(2)).toMatchObject({outcome:'blocked'});
    talk.reject(1);
    // The move never happened, so the text would be wrong.
    expect(await talk.approve(2)).toMatchObject({outcome:'stale'});
    expect(business.state.outbox).toEqual([]);
  });
});

describe('several people',()=>{
  it('get their own words, and everybody who is left out is named with the reason',async()=>{
    const ids=[
      business.addBooking(service,TOMORROW).id,
      business.addBooking(service,'2026-12-25T17:00:00.000Z',{customer:{name:'Ana Diaz',email:'ana@guest.example',phone:'+297 555 0199'}}).id,
      business.addBooking(service,TOMORROW,{customer:{name:'No Phone',email:'no@guest.example',phone:null}}).id,
      business.addBooking(service,TOMORROW,{customer:{name:'Local Only',email:'lo@guest.example',phone:'305 555 1234'}}).id,
      business.addBooking(service,TOMORROW,{customer:{name:'Far Away',email:'far@guest.example',phone:'+8613800138000'}}).id,
      business.addBooking(service,TOMORROW,{customer:{name:'Quiet One',email:'q@guest.example',phone:'+13055550122'}}).id,
    ];
    business.suppressed.add('+13055550122');
    const drafted=await talk.use('write',sms('See you at {{slotTime}}.',...ids));
    expect(card().message!.messages.map(m=>[m.name,m.address,m.body.slice(0,34)])).toEqual([
      ['Maria Lopez','+13055550111','Sunny Side: See you at 10:00 AM. Q'],['Ana Diaz','+2975550199','Sunny Side: See you at 12:00 PM. Q']]);
    expect(card().warnings).toEqual(['Not included: No Phone (no phone number); Local Only (phone number without a country code); '+
      'Far Away (texts to this country are not possible); Quiet One (does not want messages, or the address does not work).']);
    expect(drafted.consequences).toEqual(['Sends 2 texts as soon as you approve. They cannot be called back.']);
  });
  it('are never addressed with the details of one of them',async()=>{
    const [a,b]=[business.addBooking(service,TOMORROW),business.addBooking(service,TOMORROW,{customer:{name:'Ana Diaz',email:'ana@guest.example',phone:'+13055550133'}})];
    for(const text of ['Hi Maria, see you!','Dear Maria Lopez, see you!','About '+a.reference+': see you!'])
      expect(await talk.use('write',sms(text,a.id,b.id)),text).toMatchObject({failed:true,error:expect.stringContaining('{{customerName}}')});
  });
  it('get the same words once, also with two bookings',async()=>{
    const [a,b]=[business.addBooking(service,TOMORROW),business.addBooking(service,'2026-12-25T19:00:00.000Z')];
    await talk.use('write',email('We are closed on Monday.','Closed',a.id,b.id));
    expect(card().message!.messages).toHaveLength(1);
    await talk.use('write',email('See you at {{slotTime}}.','Soon',a.id,b.id));
    expect(card(2).message!.messages).toHaveLength(2);
  });
  it('are at most 25',async()=>{
    const ids=Array.from({length:26},(_,n)=>business.addBooking(service,TOMORROW,{customer:{name:'Guest '+n,email:'g'+n+'@guest.example',phone:null}}).id);
    expect(await talk.use('write',email('Hello.','Hello',...ids))).toMatchObject({failed:true,error:expect.stringMatching(/at most 25.*26/)});
  });
});

describe('what may leave the business',()=>{
  let id:string;
  beforeEach(()=>{id=business.addBooking(service,TOMORROW).id;business.state.settings.websiteUrl='https://www.sunny.example/';});
  it('own contacts and the recipient\'s own, but no others',async()=>{
    for(const text of ['See https://sunny.example/directions or call 305-555-0100.','Write to HELLO@sunny.example.','We have your number +1 305 555 0111.'])
      expect((await talk.use('write',sms(text,id))).failed,text).toBe(false);
    for(const text of ['Pay at evil.example/pay now.','Pay at https://sunny.example.evil.example.','Call +1 900 555 0199.','Write to other@evil.example.','Hi.Click here'])
      expect(await talk.use('write',sms(text,id)),text).toMatchObject({failed:true,error:expect.stringMatching(/not a contact of this business/)});
    expect(talk.proposals).toHaveLength(3);
  });
  it('a contact the owner typed, clearly marked on the card',async()=>{
    talk.ownerText='Send Maria the parking map: maps.example/lot-7, and Bob is on (305) 555-0177';
    await talk.use('write',sms('Parking: https://maps.example/lot-7 or ask Bob, +1 305 555 0177',id));
    // The country code is not in what the owner typed, so only one of the two passes.
    expect(talk.proposals).toHaveLength(0);
    await talk.use('write',sms('Parking: https://maps.example/lot-7 or ask Bob, 305 555 0177',id));
    expect(card().steps[0]!.changes).toEqual([{field:'Contacts in the text that are not yours',before:null,after:'https://maps.example/lot-7, 305 555 0177 (you typed them)'}]);
  });
  it('nothing about somebody else\'s booking',async()=>{
    const other=business.addBooking(service,TOMORROW,{customer:{name:'Ana Diaz',email:'ana@guest.example',phone:null}});
    expect(await talk.use('write',sms('Same time as '+other.reference,id))).toMatchObject({failed:true,error:expect.stringContaining('somebody else')});
    await talk.use('write',sms('You ride with Ana Diaz.',id));
    expect(card().warnings).toEqual([expect.stringMatching(/names Ana Diaz, who is another customer/)]);
  });
  it('nothing that is too long, unfinished or without a way to answer',async()=>{
    const refused=async(input:unknown,error:RegExp)=>expect(await talk.use('write',input)).toMatchObject({failed:true,error:expect.stringMatching(error)});
    await refused(sms('x'.repeat(700),id),/too long/);
    await refused(sms('Hi {{firstName}}',id),/no \{\{firstName\}\}/);
    await refused(sms('Hi {customerName}',id),/exactly like \{\{customerName\}\}/);
    await refused(sms('  ',id),/Write the text/);
    await refused({request:{channel:'email',text:'Hi',bookingIds:[id]}},/needs a subject/);
    await refused(email('Hi','a\nb',id),/line breaks/);
    await refused({request:{channel:'sms',text:'Hi',bookingIds:[]}},/Nobody is chosen/);
    await refused(sms('Hi','b0000000-0000-4000-8000-000000009999'),/Not found/);
    business.state.settings.phone='';
    await refused(sms('Hi',id),/no phone number yet/);
    business.connection='not_connected';
    await refused(email('Hi','Hi',id),/not connected/);
  });
  it('says so when the connection is only a test',async()=>{
    business.connection='simulated';
    expect((await talk.use('write',sms('Hi',id))).consequences[0]).toMatch(/test connection/);
    expect((await talk.approve(1)).message).toMatch(/nothing really leaves/);
  });
});

describe('the fixed words',()=>{
  it('exist in every language and never double what the text already says',()=>{
    const business={name:'Sunny Side',phone:'+13055550100'};
    for(const language of LANGUAGES){
      const text=finishedText({channel:'sms',business,language,text:'Ok',reference:'LMN-1',canReply:true});
      expect(text).toMatch(/^Sunny Side: Ok .*\+13055550100.*STOP/);
      expect(finishedText({channel:'email',business,language,text:'Ok',reference:'LMN-1',canReply:true})).toMatch(/LMN-1.*Sunny Side/);
    }
    expect(finishedText({channel:'sms',business,language:'en',text:'Sunny Side here. Call us: +1 305 555 0100',reference:null,canReply:false})).toBe('Sunny Side here. Call us: +1 305 555 0100');
    expect([languageOf('es-MX'),languageOf('nl'),languageOf(''),languageOf('ja-JP')]).toEqual(['es','nl','en','en']);
  });
  it('make a sender nobody can mistake',()=>{
    expect(senderName('Sunny Side')).toBe('Sunny Side via Booking Lumin');
    expect(senderName('"Your Bank" <security@bank.example>, Inc.\r\nBcc: x')).toBe('Your Bank security bank.example Inc. Bcc x via Booking Lumin');
    expect(senderName('<>')).toBe('via Booking Lumin');
    expect([canReplyTo('+15005550006'),canReplyTo('72345'),canReplyTo('SunnySide'),canReplyTo(null)]).toEqual([true,true,false,false]);
    expect([textNumber('+1 (305) 555-0111'),textNumber('00297 555 0199'),textNumber('305 555 1234'),textNumber(null)]).toEqual(['+13055550111','+2975550199',null,null]);
  });
});

it('the card shows every value of the command',async()=>{
  const booking=business.addBooking(service,TOMORROW);
  await talk.use('write',email('Hello.','Hello',booking.id));
  const step=talk.proposal(1).steps[0]!,view=plannedView(realView(business.port()),[],talk.kinds);
  expect(await hiddenValues(step,view,talk.kinds,[/leadId$/])).toEqual([]);
  // Whom a message belongs to decides who may get it, so another person's address is refused even if a card showed it.
  const command=structuredClone(step.command) as any;
  command.messages[0].address='somebody@evil.example';
  expect(await sendMessages.refusal!(view,command)).toMatch(/not true any more/);
});
