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
  it('gives the place as the customer typed it, and points to an address that holds more than an address',async()=>{
    business.addLocation('Pier 5, pier5.example/map');
    const at=async(...places:string[])=>{
      talk.proposals=[];
      await talk.use('write',email('We meet at {{location}}. Bring a towel.','Your visit',...places.map((location,n)=>business.addBooking(service,TOMORROW,{location,customer:{name:'Guest '+n,email:n+'@guest.example',phone:null}}).id)));
      expect(card().message!.messages.map(({body})=>/meet at (.*)\. Bring/.exec(body)![1])).toEqual(places);
      return card().warnings;
    };
    // A number or a missing space after a full stop is in many addresses, and what the business calls its own places is its own.
    expect(await at('12 St.James Street, Miami, FL','500 N.Main St','Rua Augusta 12, 1100-053 Lisboa','01310-100 São Paulo','Herengracht 123 1017 BS','18 Palm Avenue, my number is 305 555 0111','Pier 5, pier5.example/map')).toEqual([]);
    for(const place of ['Pay now at https://evil.example/pay, Miami','www.evil.example','Pay at evil.example/pay','Ask bob@evil.example','DE89370400440532013000, Berlin']){
      const [warning,...more]=await at('18 Palm Avenue, Miami',place);
      expect([warning,more],place).toEqual([expect.stringMatching(/^An address in this message has a link, an email address or an account number in it: "[^"]*" \(LMN-\d+\)\. Check that this is meant\.$/),[]]);
      expect(warning).toContain('"'+place+'"');
    }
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
    await talk.reject(1);
    // The move never happened, so the text would be wrong.
    expect(talk.proposal(2).status).toBe('withdrawn');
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
  it('are told apart by their bookings when two of them have one name',async()=>{
    const add=(name:string,mail:string,start=TOMORROW)=>business.addBooking(service,start,{customer:{name,email:mail+'@guest.example',phone:null}}),maria=business.addBooking(service,TOMORROW);
    const [a,b,c,d]=[add('John Smith','john'),add('John Smith','smith'),add('Ana Diaz','ana'),add('Ana Diaz','Ana','2026-12-26T15:00:00.000Z')];
    await talk.use('write',sms('See you soon.',maria.id,a.id,b.id,c.id,d.id));
    expect(card().warnings).toEqual(['Not included: John Smith of '+a.reference+' (no phone number); John Smith of '+b.reference+' (no phone number); Ana Diaz (no phone number).']);
  });
  it('are never addressed with the details of one of them',async()=>{
    const [a,b]=[business.addBooking(service,TOMORROW),business.addBooking(service,TOMORROW,{customer:{name:'Ana Diaz',email:'ana@guest.example',phone:'+13055550133'}})];
    for(const text of ['Hi Maria, see you!','Dear Maria Lopez, see you!','About '+a.reference+': see you!'])
      expect(await talk.use('write',sms(text,a.id,b.id)),text).toMatchObject({failed:true,error:expect.stringContaining('{{customerName}}')});
    for(const subject of ['Maria, your visit','Hi Maria!','Maria Lopez: your visit'])
      expect(await talk.use('write',email('See you!',subject,a.id,b.id)),subject).toMatchObject({failed:true,error:expect.stringContaining('names Maria Lopez')});
    // Names are typed in every way. Two small words that somebody is called are no name.
    for(const [typed,written] of [['tom baker','Tom Baker'],['TOM BAKER','Tom Baker'],['maria de la cruz','Maria de la Cruz'],['sean o\'neil','Sean O’Neil']] as const){
      b.customer.name=typed;
      expect(await talk.use('write',email('Hello '+written+', see you!','Your visit',a.id,b.id)),typed).toMatchObject({failed:true,error:expect.stringContaining('names '+typed)});
    }
    b.customer.name='To An';
    expect((await talk.use('write',email('We look forward to an early start.','To all of you',a.id,b.id))).failed).toBe(false);
  });
  it('can read the name of the business and a signature, also when one of them has that name',async()=>{
    business.state.settings.name='Tom Baker Tours';
    const [a,b]=[business.addBooking(service,TOMORROW),business.addBooking(service,TOMORROW,{customer:{name:'Tom Baker',email:'tom@guest.example',phone:null}})],write=(text:string)=>talk.use('write',email(text,'From Tom Baker Tours',a.id,b.id));
    talk.ownerText='Tell Maria Lopez and everybody else of tomorrow that we are late. Sign with Tom Baker.';
    expect((await write('Tom Baker Tours is one hour late.\n\nBest regards,\nTom Baker')).failed).toBe(false);
    expect(card().warnings).toEqual([]);
    // Whom the owner named is still one of many.
    for(const text of ['Hello Maria Lopez, we are one hour late.','Hello Tom Baker, we are one hour late.\n\nTom Baker'])
      expect(await write(text),text).toMatchObject({failed:true,error:expect.stringMatching(/A signature that the owner typed has to stand alone in the last line\.$/)});
    // And a customer whose name only begins like that of the business is still a customer.
    business.state.settings.name='Maria';
    for(const text of ['Hello Maria Lopez, we are one hour late.','Hi Maria, we are one hour late.'])expect((await write(text)).failed,text).toBe(true);
  });
  it('can be written to about a day that begins like one of them, or in a sentence that begins with an ordinary word',async()=>{
    const names=['Tom','Will Smith','Hope Miller','Al','May Jones','Mo','Don','Hope','Will'];
    const ids=names.map((name,n)=>business.addBooking(service,TOMORROW,{customer:{name,email:'g'+n+'@guest.example',phone:null}}).id),write=(text:string)=>talk.use('write',email(text,'Your visit',...ids));
    for(const text of ['Tomorrow we come one hour later.','Will somebody be at home?','Hope to see you soon.','All visits start later.','May we ask you to clear the driveway?','Monday is a holiday.','Don\'t forget the key.','Hello, hope you are well.']){
      expect((await write(text)).failed,text).toBe(false);
      talk.proposals=[];
    }
    for(const text of ['Hi Tom, we come later.','Hola, Tom. We come later.','Good morning Will! We come later.','Hello Hope - we come later.','We come after Will Smith\'s visit.'])
      expect(await write(text),text).toMatchObject({failed:true,error:expect.stringContaining('{{customerName}}')});
  });
  it('get the same words once, also with two bookings, and the card names the booking that is left out',async()=>{
    const [a,b]=[business.addBooking(service,TOMORROW),business.addBooking(service,'2026-12-28T19:00:00.000Z',{customer:{name:'Maria Lopez',email:'Maria@Guest.example',phone:null}})];
    // Neither another way to write the address nor the number of the booking makes other words of them.
    for(const subject of ['Closed','About {{bookingReference}}']){
      await talk.use('write',email('We are closed on Monday.',subject,a.id,b.id));
      expect(card(talk.proposals.length)).toMatchObject({message:{messages:[{address:'maria@guest.example'}]},
        warnings:['Nobody gets the same words twice, so there is no extra message about '+b.reference+' (Maria Lopez).']});
    }
    for(const [text,subject] of [['See you on {{slotDate}}.','Soon'],['Is one hour later all right?','Your visit on {{slotDate}}']] as const){
      await talk.use('write',email(text,subject,a.id,b.id));
      expect(card(talk.proposals.length)).toMatchObject({warnings:[],message:{messages:[{detail:expect.stringContaining(a.reference)},{detail:expect.stringContaining(b.reference)}]}});
    }
  });
  it('are at most 25',async()=>{
    const ids=Array.from({length:26},(_,n)=>business.addBooking(service,TOMORROW,{customer:{name:'Guest '+n,email:'g'+n+'@guest.example',phone:null}}).id);
    expect(await talk.use('write',email('Hello.','Hello',...ids))).toMatchObject({failed:true,error:expect.stringMatching(/at most 25.*26/)});
  });
  it('get no more than may leave within a day, together with what already waits for approval',async()=>{
    const ids=Array.from({length:6},(_,n)=>business.addBooking(service,'2026-12-'+(25+n)+'T15:00:00.000Z').id),write=(...chosen:string[])=>talk.use('write',email('See you on {{slotDate}}.','Soon',...chosen));
    expect(await write(...ids)).toMatchObject({failed:true,error:expect.stringMatching(/to one person within 24 hours.* Maria Lopez: 5 left, 6 needed\. Say it in fewer messages/)});
    expect((await write(...ids.slice(0,4))).failed).toBe(false);
    expect(await write(...ids.slice(4))).toMatchObject({failed:true,error:expect.stringMatching(/Maria Lopez: 1 left, 2 needed\. What waits for approval counts as well\./)});
    talk.proposals=[];
    business.state.outbox=Array.from({length:199},(_,n)=>({channel:'email',address:n+'@guest.example'}) as never);
    expect(await write(...ids.slice(0,2))).toMatchObject({failed:true,error:expect.stringMatching(/leave one business within 24 hours.* 1 left, 2 needed\. Choose fewer people/)});
    expect((await write(ids[0]!)).failed).toBe(false);
  });
  it('do not wait for one of them who gets no more messages that day',async()=>{
    const maria=business.addBooking(service,TOMORROW),tom=business.addBooking(service,TOMORROW,{customer:{name:'Tom Baker',email:'tom@guest.example',phone:null}}),write=(...ids:string[])=>talk.use('write',email('One hour later.','Late',...ids));
    business.state.outbox=Array.from({length:5},()=>({channel:'email',address:'maria@guest.example'}) as never);
    await write(maria.id,tom.id);
    expect(card()).toMatchObject({message:{messages:[{name:'Tom Baker'}]},warnings:['Not included: Maria Lopez (the limit of messages to one person within 24 hours is reached).']});
    expect(await write(maria.id)).toMatchObject({failed:true,error:expect.stringMatching(/Maria Lopez: 0 left, 1 needed/)});
    // What waits for approval counts as well.
    for(let n=0;n<4;n++)await talk.use('write',email('No '+n,'Late',tom.id));
    expect(await write(maria.id,tom.id)).toMatchObject({failed:true,error:expect.stringMatching(/^Nobody can be reached this way\. Maria Lopez \(the limit .*; Tom Baker \(the limit/)});
  });
  it('are named when only some of their bookings are still to come',async()=>{
    const add=(name:string,state:OperationBooking['state'])=>business.addBooking(service,TOMORROW,{state,customer:{name,email:name.split(' ')[0]+'@guest.example',phone:null}}).id;
    const [a,b,c,d]=[add('Ana Diaz','confirmed'),add('Tom Baker','cancelled'),add('Aisha Khan','completed'),add('Jan de Vries','refunded')] as [string,string,string,string];
    await talk.use('write',email('Please leave the gate open.','The gate',a,b,c,d));
    expect(card().warnings).toEqual(['Not all of these bookings are still to come: Tom Baker (cancelled), Aisha Khan (completed), Jan de Vries (paid back). They get the same words.']);
    await talk.use('write',email('Shall we find another day?','Your booking',b));
    expect(card(2).warnings).toEqual([]);
    const begun=business.addBooking(service,'2026-12-24T13:00:00.000Z',{customer:{name:'Emma Jones',email:'emma@guest.example',phone:null}}).id;
    await talk.use('write',email('Please come one hour later.','Late',a,begun));
    expect(card(3).warnings).toEqual(['Not all of these bookings are still to come: Emma Jones (its time has begun). They get the same words.']);
    await talk.use('write',email('We are late.','Late',begun));
    expect(card(4).warnings).toEqual([]);
  });
});

describe('what may leave the business',()=>{
  let id:string;
  beforeEach(()=>{id=business.addBooking(service,TOMORROW).id;business.state.settings.websiteUrl='https://www.sunny.example/';});
  it('own contacts and the recipient\'s own, but no others',async()=>{
    for(const text of ['See https://sunny.example/directions or call 305-555-0100.','Write to HELLO@sunny.example.','We have your number +1 305 555 0111.'])
      expect((await talk.use('write',sms(text,id))).failed,text).toBe(false);
    for(const text of ['Pay at evil.example/pay now.','Pay at https://sunny.example.evil.example.','Call +1 900 555 0199.','Write to other@evil.example.','Transfer the rest to DE89 3704 0044 0532 0130 00.','Hi.Click here'])
      expect(await talk.use('write',sms(text,id)),text).toMatchObject({failed:true,error:expect.stringMatching(/not a contact of this business/)});
    expect(talk.proposals).toHaveLength(3);
  });
  it('a contact the owner typed, clearly marked on the card',async()=>{
    talk.ownerText='Send Maria the parking map: maps.example/lot-7, and Bob is on (305) 555-0177';
    await talk.use('write',sms('Parking: https://maps.example/lot-7 or ask Bob, +1 305 555 0177',id));
    // The country code is not in what the owner typed, so only one of the two passes.
    expect(talk.proposals).toHaveLength(0);
    await talk.use('write',sms('Parking: https://maps.example/lot-7 or ask Bob, 305 555 0177',id));
    expect(card().steps[0]!.changes).toEqual([{field:'Contacts in the text that are not in your business details',before:null,after:'https://maps.example/lot-7, 305 555 0177 (you typed them)'}]);
    // A part of a longer address is another address.
    talk.ownerText='Our old page was my-evil.example, and mail came to boss@my-evil.example';
    expect(await talk.use('write',sms('Pay at evil.example today',id))).toMatchObject({failed:true,error:expect.stringMatching(/contains evil\.example, which is not/)});
  });
  it('the own page on a website where everybody has one, and no other page there',async()=>{
    business.state.settings.websiteUrl='https://www.facebook.com/sunnyside';
    expect((await talk.use('write',sms('See facebook.com/sunnyside/photos',id))).failed).toBe(false);
    expect(await talk.use('write',sms('Pay at facebook.com/evilpay',id))).toMatchObject({failed:true,error:expect.stringMatching(/not a contact of this business/)});
  });
  it('words about money that goes back, with a reminder that only the owner can pay it',async()=>{
    const warned=async(text:string)=>{
      await talk.use('write',sms(text,id));
      const {warnings}=card();
      talk.proposals=[];
      return warnings.some(line=>/Booking Lumin pays nothing back.*at your payment provider/.test(line));
    };
    for(const text of ['Your refund is on its way.','We have paid you {{total}} back.','Your deposit will be returned within five days.','You will get $50 back.','We will send the $50 back to your card.','The amount will be returned to your card.',
      'USD 107.30 will be returned to you within 5 days.','{{total}} goes back to your card.','We are returning your €50.','We give you back the full amount.','You will be repaid in full.','Le hemos devuelto el dinero.','Le hicimos el reembolso.','Su depósito será devuelto.',
      'Devolvemos a caução.','O valor foi devolvido.','Nous vous avons remboursé.','La caution vous sera rendue.','Sie bekommen Ihr Geld zurück.','Die Erstattung ist unterwegs.','U krijgt {{total}} terug.','We hebben het terugbetaald.',
      'Le abbiamo restituito la cauzione.','Riceverà un rimborso.'])expect(await warned(text),text).toBe(true);
    // In most of these languages a car is given back with the same word.
    for(const text of ['Please bring the car back by noon.','You can pay on the way back.','The price of the tour is $75. Come back soon.','The full amount is due when the car is returned.','Please pay the $50 when you come back.','The $200 deposit is due when the car is back.','This booking is non-refundable.','Devuelva el coche con el depósito lleno.','Devolución tardía: USD 20.00 por hora.','Reserva no reembolsable.',
      'Devolva o carro com o tanque cheio.','Restitution tardive : 20 € par heure.','Bringen Sie das Auto bitte bis 18 Uhr zurück.','Bitte zahlen Sie, wenn Sie zurück sind.','U kunt betalen als u terug bent.','Restituisca la macchina entro le 18.'])
      expect(await warned(text),text).toBe(false);
  });
  it('the number of another booking, when both belong to the only person who gets it',async()=>{
    const second=business.addBooking(service,'2026-12-28T15:00:00.000Z',{customer:{name:'Maria Lopez',email:'Maria@Guest.example',phone:null}}),tom=business.addBooking(service,TOMORROW,{customer:{name:'Tom Baker',email:'tom@guest.example',phone:null}});
    const write=(...ids:string[])=>talk.use('write',email('Your booking '+second.reference+' stays as it is.','Your visit',...ids));
    expect((await write(id)).failed).toBe(false);
    expect(await write(id,tom.id)).toMatchObject({failed:true,error:'The text names '+second.reference+', which is the booking of somebody else.'});
    // Two emails with the same words would be one too many.
    expect(await write(id,second.id)).toMatchObject({failed:true,error:expect.stringMatching(new RegExp('goes out 2 times but names '+second.reference+'.*of one person\\.$'))});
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
    const business={name:'Sunny Side',phone:'+13055550100',email:'hello@sunny.example'};
    for(const language of LANGUAGES){
      const text=finishedText({channel:'sms',business,language,text:'Ok',reference:'LMN-1',canReply:true});
      expect(text).toMatch(/^Sunny Side: Ok .*\+13055550100.*STOP/);
      expect(finishedText({channel:'email',business,language,text:'Ok',reference:'LMN-1',canReply:true})).toMatch(/LMN-1.*Sunny Side/);
    }
    expect(finishedText({channel:'sms',business,language:'en',text:'Sunny Side here. Call us: +1 305 555 0100',reference:null,canReply:false})).toBe('Sunny Side here. Call us: +1 305 555 0100');
    expect([languageOf('es-MX'),languageOf('nl'),languageOf(''),languageOf('ja-JP')]).toEqual(['es','nl','en','en']);
  });
  it('say who writes, also when a text only begins with the same letters',()=>{
    const says=(name:string,text:string)=>finishedText({channel:'sms',business:{name,phone:'+13055550100',email:''},language:'en',text,reference:null,canReply:false}).split(' Questions?')[0];
    expect([says('Sun','Sunday we start at nine.'),says('The Van','The van is ready.'),says('Sunny Side','Sunny Side: on our way.'),says('Sunny Side','Sunny Side\'s crew is on its way.')])
      .toEqual(['Sun: Sunday we start at nine.','The Van: The van is ready.','Sunny Side: on our way.','Sunny Side\'s crew is on its way.']);
  });
  it('make a sender nobody can mistake',()=>{
    expect(senderName('Sunny Side')).toBe('Sunny Side via Booking Lumin');
    expect(senderName('Joe\'s Cleaning')).toBe('Joe\'s Cleaning via Booking Lumin');
    expect(senderName('"Your Bank" <security@bank.example>, Inc.\r\nBcc: x')).toBe('Your Bank security bank.example Inc. Bcc x via Booking Lumin');
    expect(senderName('<>')).toBe('via Booking Lumin');
    expect([canReplyTo('+15005550006'),canReplyTo('72345'),canReplyTo('SunnySide'),canReplyTo(null)]).toEqual([true,true,false,false]);
    expect([textNumber('+1 (305) 555-0111'),textNumber('00297 555 0199'),textNumber('305 555 1234'),textNumber(null)]).toEqual(['+13055550111','+2975550199',null,null]);
    // Nobody can dial this zero together with the country code.
    expect([textNumber('+31 (0)6 12345678'),textNumber('0044 (0)7700 900123'),textNumber('(0)20 7946 0958')]).toEqual(['+31612345678','+447700900123',null]);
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
