import {z} from 'zod';
import {ASSISTANT_LIMITS,formatMoney,visibleText,type AssistantChange,type OperatingSettings,type OperationBooking,type OwnerOperations} from '@lumin/contracts';
import {defineKind} from '../kinds';
import type {BusinessView} from '../state';
import {asRead,contactsIn,digitsOf,hostOf} from '../text';
import {instantLabel} from '../time';
import {CannotPropose,type Json,type StepDraft,type ToolContext} from '../types';

/**
 * Emails and texts to customers. Everything that decides who gets which words
 * is here, in code: the model only writes the text and says whose booking it is
 * about. It never supplies an address, a name, a time or a price.
 */

export type Channel='email'|'sms';
const id=z.guid(),HOUR=3600000;
/** How long after the approval a message may still leave. "We are running late" is wrong the next day. */
const WINDOW:Record<Channel,number>={sms:2*HOUR,email:12*HOUR};

// ---- Fixed words around every message ---------------------------------------

/** The languages in which the fixed words exist. The model writes the rest in any of them. */
export const LANGUAGES=['en','es','pt','fr','de','nl','it'] as const;
export type Language=(typeof LANGUAGES)[number];
const PHRASES:Record<Language,{customer:string;call(phone:string):string;stop:string;booking(reference:string,business:string):string;lead(business:string):string}>={
  en:{customer:'Customer',call:phone=>'Questions? Call '+phone+'.',stop:'Reply STOP to opt out.',
    booking:(reference,business)=>'This message is about your booking '+reference+' with '+business+'. Questions? Just reply.',
    lead:business=>'This message is about your enquiry to '+business+'. Questions? Just reply.'},
  es:{customer:'Cliente',call:phone=>'¿Preguntas? Llame al '+phone+'.',stop:'Responda STOP para no recibir más mensajes.',
    booking:(reference,business)=>'Este mensaje es sobre su reserva '+reference+' con '+business+'. ¿Preguntas? Responda a este correo.',
    lead:business=>'Este mensaje es sobre su consulta a '+business+'. ¿Preguntas? Responda a este correo.'},
  pt:{customer:'Cliente',call:phone=>'Dúvidas? Ligue para '+phone+'.',stop:'Responda STOP para não receber mais mensagens.',
    booking:(reference,business)=>'Esta mensagem é sobre a sua reserva '+reference+' com '+business+'. Dúvidas? Responda a este e-mail.',
    lead:business=>'Esta mensagem é sobre o seu pedido a '+business+'. Dúvidas? Responda a este e-mail.'},
  fr:{customer:'Client',call:phone=>'Des questions ? Appelez le '+phone+'.',stop:'Répondez STOP pour ne plus recevoir de messages.',
    booking:(reference,business)=>'Ce message concerne votre réservation '+reference+' chez '+business+'. Des questions ? Répondez à cet e-mail.',
    lead:business=>'Ce message concerne votre demande auprès de '+business+'. Des questions ? Répondez à cet e-mail.'},
  de:{customer:'Kunde',call:phone=>'Fragen? Rufen Sie '+phone+' an.',stop:'Antworten Sie STOP, um keine Nachrichten mehr zu erhalten.',
    booking:(reference,business)=>'Diese Nachricht betrifft Ihre Buchung '+reference+' bei '+business+'. Fragen? Antworten Sie einfach auf diese E-Mail.',
    lead:business=>'Diese Nachricht betrifft Ihre Anfrage bei '+business+'. Fragen? Antworten Sie einfach auf diese E-Mail.'},
  nl:{customer:'Klant',call:phone=>'Vragen? Bel '+phone+'.',stop:'Antwoord STOP om geen berichten meer te ontvangen.',
    booking:(reference,business)=>'Dit bericht gaat over uw boeking '+reference+' bij '+business+'. Vragen? Beantwoord deze e-mail.',
    lead:business=>'Dit bericht gaat over uw aanvraag bij '+business+'. Vragen? Beantwoord deze e-mail.'},
  it:{customer:'Cliente',call:phone=>'Domande? Chiami il '+phone+'.',stop:'Risponda STOP per non ricevere altri messaggi.',
    booking:(reference,business)=>'Questo messaggio riguarda la sua prenotazione '+reference+' presso '+business+'. Domande? Risponda a questa e-mail.',
    lead:business=>'Questo messaggio riguarda la sua richiesta a '+business+'. Domande? Risponda a questa e-mail.'},
};
/** The closest of the fixed languages to a locale such as `es-MX`. */
export const languageOf=(locale:string):Language=>LANGUAGES.find(language=>locale.toLowerCase().split('-')[0]===language)??'en';

/** Text on one line. A name or a subject cannot have a second one. */
export const oneLine=(value:string)=>visibleText(value).replace(/\s+/g,' ').trim();
/**
 * How a message addresses somebody. Anybody can type anything as a name when
 * they book, also with the address of somebody else, so an advertisement, a
 * link or a number never becomes the first line of an email from us.
 */
export function salutation(name:string,language:Language):string{
  // "J.Smith" is a name and not an address.
  const plain=oneLine(name).replace(/(?<![\p{L}\p{N}])(\p{Lu}\p{L}{0,3})\.(?=\p{Lu}\p{Ll})/gu,'$1. '),{links,emails,phones}=contactsIn(plain);
  return !plain||plain.length>60||links.length||emails.length||phones.length||/[!?:;/\\<>]/.test(plain)?PHRASES[language].customer:plain;
}
/**
 * The name customers see as the sender. It cannot look like an address or carry
 * a second one, and it always says who really sends it.
 */
export function senderName(business:string):string{
  const plain=business.replace(/[<>"'`@,;:\\()[\]\p{Cc}\p{Cf}]/gu,' ').replace(/\s+/g,' ').trim().slice(0,80).trim();
  return (plain?plain+' ':'')+'via Booking Lumin';
}
/**
 * The words exactly as they leave. A text starts with the business and ends with
 * its phone number, because nobody reads an answer to it. An email says what it is about.
 */
export function finishedText(input:{
  channel:Channel;business:{name:string;phone:string};language:Language;text:string;
  /** The booking it is about, or null for an enquiry. */
  reference:string|null;
  /** Whether an answer to a text reaches the platform, which then stops writing to that number. */
  canReply:boolean;
}):string{
  const {channel,business,language,reference}=input,words=PHRASES[language],text=input.text.trim();
  if(channel==='email')return text+'\n\n--\n'+business.name+(business.phone?'\n'+business.phone:'')+'\n'+
    (reference?words.booking(reference,business.name):words.lead(business.name));
  return (text.toLowerCase().startsWith(business.name.toLowerCase())?'':business.name+': ')+text+
    (digitsOf(text).includes(digitsOf(business.phone))?'':' '+words.call(business.phone))+(input.canReply?' '+words.stop:'');
}
/** A sender that is a name instead of a number cannot be answered. */
export const canReplyTo=(sender:string|null)=>/^\+?\d{5,15}$/.test(sender??'');

// ---- Who gets it --------------------------------------------------------------

/** A number that can be texted, or null when it has no country code. */
export function textNumber(phone:string|null):string|null{
  const plain=(phone??'').replace(/[ .()\/-]/g,'').replace(/^00/,'+');
  return /^\+[1-9]\d{7,14}$/.test(plain)?plain:null;
}
/** What a text can say about one person's booking or enquiry. The model writes `{{customerName}}`, the server fills it in. */
export const PLACEHOLDERS=['customerName','bookingReference','serviceName','slotDate','slotTime','location','total'] as const;
type Values=Partial<Record<(typeof PLACEHOLDERS)[number],string>>;

export interface Person {
  bookingId:string|null;leadId:string|null;name:string;
  email:string;phone:string|null;
  booking:{state:OperationBooking['state'];start:string}|null;
  /** `LMN-000123 · Standard clean`, for the card. */
  about:string;reference:string|null;values(language:Language):Values;
}
/** The business's own form of the language, e.g. es-MX, so that dates and amounts look familiar. */
export const localeFor=(language:Language,settings:OperatingSettings)=>
  settings.locale.toLowerCase().split('-')[0]===language?settings.locale:language==='en'?'en-US':language;
const format=(instant:string,zone:string,locale:string,options:Intl.DateTimeFormatOptions)=>
  new Intl.DateTimeFormat(locale,{timeZone:zone,...options}).format(new Date(instant)).replace(/[\u00a0\u202f]/g,' ');

export function bookingPerson(booking:OperationBooking,settings:OperatingSettings):Person{
  const name=oneLine(booking.customer.name)||'Customer';
  return {
    bookingId:booking.id,leadId:null,name,email:booking.customer.email,phone:booking.customer.phone,
    booking:{state:booking.state,start:new Date(booking.start).toISOString()},about:booking.reference+' · '+booking.serviceName,reference:booking.reference,
    values(language){
      const locale=localeFor(language,settings);
      return {customerName:salutation(name,language),bookingReference:booking.reference,serviceName:booking.serviceName,
        slotDate:format(booking.start,settings.timezone,locale,{weekday:'long',year:'numeric',month:'long',day:'numeric'}),
        slotTime:format(booking.start,settings.timezone,locale,{hour:'numeric',minute:'2-digit'}),
        ...(booking.location?{location:booking.location}:{}),
        total:formatMoney(booking.pricing.total,locale,'code').replace(/\u00a0/g,' ')};
    },
  };
}
export function leadPerson(lead:OwnerOperations['leads'][number],operations:OwnerOperations,settings:OperatingSettings):Person{
  const service=operations.services.find(item=>item.id===lead.serviceId)?.name,name=oneLine(lead.name)||'Customer';
  return {
    bookingId:null,leadId:lead.id,name,email:lead.email,phone:lead.phone,booking:null,
    about:'Enquiry'+(service?' · '+service:''),reference:null,
    values:language=>({customerName:salutation(name,language),...(service?{serviceName:service}:{}),
      ...(lead.requestedDate?{slotDate:format(lead.requestedDate+'T12:00:00Z','UTC',localeFor(language,settings),
        {weekday:'long',year:'numeric',month:'long',day:'numeric'})}:{})}),
  };
}
const addressOf=(person:Pick<Person,'email'|'phone'>,channel:Channel)=>channel==='email'
  ?z.email().max(254).safeParse(person.email.trim()).data??null:textNumber(person.phone);
function personIn(operations:OwnerOperations,settings:OperatingSettings,target:{bookingId:string|null;leadId:string|null}):Person|null{
  const booking=operations.bookings.find(item=>item.id===target.bookingId),lead=operations.leads.find(item=>item.id===target.leadId);
  return booking?bookingPerson(booking,settings):lead?leadPerson(lead,operations,settings):null;
}

// ---- The command --------------------------------------------------------------

const SendMessages=z.strictObject({
  channel:z.enum(['email','sms']),from:z.string().min(1).max(200),replyTo:z.string().nullable(),
  messages:z.array(z.strictObject({
    bookingId:id.nullable(),leadId:id.nullable(),name:z.string().min(1).max(400),address:z.string().min(3).max(254),
    /** What the text says about the booking. It is not sent once this is no longer true. */
    booking:z.strictObject({state:z.enum(['confirmed','completed','cancelled','refunded']),start:z.iso.datetime()}).nullable(),
    subject:z.string().min(1).max(200).nullable(),body:z.string().min(1).max(ASSISTANT_LIMITS.emailBody+1000),
  }).refine(value=>(value.bookingId===null)!==(value.leadId===null)&&(value.bookingId===null)===(value.booking===null)))
    .min(1).max(ASSISTANT_LIMITS.recipientsPerMessage),
  /** Links, addresses and numbers in the text that are not the business's own. The owner typed them. */
  typed:z.array(z.string()).max(20),
});
type SendMessages=z.output<typeof SendMessages>;
type Facts={business:{name:string;email:string;phone:string};sender:string|null;people:({name:string;address:string|null;about:string;state:string|null;start:string|null}|null)[]};
const counted=(count:number,channel:Channel)=>count+' '+(channel==='email'?'email':'text')+(count===1?'':'s');

/** Why this channel cannot be used at all, in words for the owner. */
export function channelProblem(view:BusinessView,settings:OperatingSettings,channel:Channel):string|null{
  if((view.messaging()?.status()[channel]??'not_connected')==='not_connected')
    return (channel==='email'?'Emails':'Texts')+' cannot be sent from Booking Lumin yet. The sending service is not connected.';
  if(channel==='email'&&!settings.email)return 'The business has no email address yet, so customers could not reply. Add it to the business details first.';
  if(channel==='sms'&&!settings.phone)return 'The business has no phone number yet. Every text ends with it, so add it to the business details first.';
  return null;
}

async function peopleIn(view:BusinessView,command:SendMessages):Promise<Facts['people']>{
  const [settings,operations]=[await view.settings(),await view.operations()];
  return command.messages.map(message=>{
    const person=personIn(operations,settings,message);
    return person&&{name:person.name,address:addressOf(person,command.channel),about:person.about,
      state:person.booking?.state??null,start:person.booking?.start??null};
  });
}
export const sendMessages=defineKind<SendMessages,Facts>({
  kind:'messages.send',area:'messages',object:'message',command:SendMessages,
  reads:command=>command.messages.map(message=>message.bookingId?'booking:'+message.bookingId:'lead:'+message.leadId),
  async facts(view,command){
    const {name,email,phone}=await view.settings();
    return {business:{name,email,phone},sender:view.messaging()?.sender()[command.channel]??null,people:await peopleIn(view,command)};
  },
  async show(command,facts,view){
    const zone=(await view.settings()).timezone,{channel}=command,count=command.messages.length,only=command.messages[0]!.name;
    const changes:AssistantChange[]=command.typed.length?[{field:'Contacts in the text that are not yours',before:null,after:command.typed.join(', ')+' (you typed them)'}]:[];
    return {
      target:{id:null,name:count===1?(channel==='email'?'Email to ':'Text to ')+only:counted(count,channel)},changes,
      message:{channel,from:channel==='email'?command.from+(facts.sender?' <'+facts.sender+'>':''):facts.sender??command.from,replyTo:command.replyTo,
        messages:command.messages.map((message,index)=>({name:message.name,address:message.address,subject:message.subject,body:message.body,
          detail:(facts.people[index]?.about??'Unknown')+(message.booking?' · '+instantLabel(message.booking.start,zone)+
            (message.booking.state==='confirmed'?'':' · '+message.booking.state):'')}))},
    };
  },
  async refusal(view,command){
    const problem=channelProblem(view,await view.settings(),command.channel);
    if(problem)return problem;
    const people=await peopleIn(view,command);
    const wrong=command.messages.find((message,index)=>{
      const person=people[index];
      return !person||person.name!==message.name||person.address!==message.address||
        person.state!==(message.booking?.state??null)||person.start!==(message.booking?.start??null);
    });
    if(wrong)return 'What this message says about the booking or enquiry of '+wrong.name+' is not true any more.';
    if(command.messages.some(message=>(command.channel==='email')!==(message.subject!==null)))return 'An email needs a subject, and a text cannot have one.';
    return null;
  },
  async apply({port,view,command,key}){
    const {now}=await view.operations(),{channel}=command,last=Date.parse(now)+WINDOW[channel];
    await port.messages!.queue(command.messages.map(message=>({
      channel,name:message.name,address:message.address,bookingId:message.bookingId,leadId:message.leadId,booking:message.booking,
      subject:message.subject,body:message.body,
      sendBefore:new Date(message.booking?.state==='confirmed'&&message.booking.start>now?Math.min(last,Date.parse(message.booking.start)):last).toISOString(),
    })),command.from,command.replyTo);
    const what=counted(command.messages.length,channel);
    return {object:{type:'message',id:key,name:what},lines:[port.messages!.status()[channel]==='simulated'
      ?'Recorded '+what+'. This is a test connection, so nothing really leaves.':'Handed over '+what+' for sending. The result is shown under sent messages.']};
  },
});

// ---- Writing one ----------------------------------------------------------------

export interface MessageRequest {
  channel:Channel;language?:Language;subject?:string;
  /** Written once for everybody, with placeholders. */
  text:string;
  bookingIds?:readonly string[];leadIds?:readonly string[];
  /** The business after the steps that come before the message in the same proposal. Without it: with everything that waits. */
  view?:BusinessView;
}
export interface ComposedMessage {
  /** The last step of the proposal. */
  step:StepDraft;count:number;people:Person[];
  consequences:string[];
  /** Everybody who is left out is named here, with the reason. */
  warnings:string[];
  /** The proposal must not be approved after this. */
  expiresAt:string;
}
const FILL=/\{\{\s*([A-Za-z]+)\s*\}\}/g;
function fill(template:string,values:Values):string{
  const missing=new Set<string>(),text=template.replace(FILL,(_whole,key:string)=>{
    const value=values[key as keyof Values];
    if(value===undefined)missing.add(key);
    return value??'';
  });
  if(missing.size)throw new CannotPropose('There is no '+[...missing].map(name=>'{{'+name+'}}').join(', ')+' for this message. Use only '+
    Object.keys(values).map(name=>'{{'+name+'}}').join(', ')+'.');
  return text;
}
const plainLink=(link:string)=>link.toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//,'').replace(/^www\./,'').replace(/\/$/,'');

/**
 * Refuses links, email addresses and phone numbers that do not belong to the
 * business, because a customer's note could ask the model to pass one on.
 * Returns those that the owner typed. Placeholders are not part of the check:
 * they are filled with the recipient's own data, which a message to one person
 * may contain anyway.
 */
export async function checkContacts(context:ToolContext,view:BusinessView,words:string,person:Person|null=null):Promise<string[]>{
  const settings=await view.settings(),{forms}=context.port.snapshot?await view.snapshot():{forms:[]},contacts=contactsIn(words.replace(FILL,' '));
  const hosts=new Set([settings.websiteUrl,...forms.flatMap(form=>[form.origin,form.site?.origin])].flatMap(address=>address&&hostOf(address)||[]));
  const ownPhones=[settings.phone,person?.phone??''].map(digitsOf).filter(Boolean);
  const ownEmails=[settings.email,person?.email??''].filter(Boolean).map(value=>value.toLowerCase());
  const strange=[...new Set([
    ...contacts.links.filter(link=>!hosts.has(hostOf(link)??'')),
    ...contacts.emails.filter(email=>!ownEmails.includes(email.toLowerCase())),
    ...contacts.phones.filter(phone=>!ownPhones.some(own=>own.endsWith(digitsOf(phone).replace(/^0+/,'')))),
  ])];
  const owner=asRead(context.ownerText).toLowerCase(),ownerDigits=contactsIn(context.ownerText).phones.map(digitsOf);
  const refused=strange.filter(item=>!owner.includes(plainLink(item))&&!(ownerDigits.includes(digitsOf(item))&&digitsOf(item)!==''));
  if(refused.length)throw new CannotPropose('The text contains '+refused.join(', ')+', which is not a contact of this business. '+
    'Use only the contacts from the business details. If the owner wants this one, they have to type it themselves. If it is not meant as a link, put a space after the full stop.');
  return strange;
}

/** Turns one text into a finished message per person. Leaves out people who cannot be reached and says so. */
export async function composeMessages(context:ToolContext,request:MessageRequest):Promise<ComposedMessage>{
  const {channel}=request,view=request.view??context.planned,settings=await view.settings(),port=context.port.messages;
  const problem=channelProblem(view,settings,channel);
  if(problem||!port)throw new CannotPropose(problem??'Messages are not switched on.');
  const language=request.language??languageOf(settings.locale),operations=await view.operations(),text=visibleText(request.text).trim(),subject=visibleText(request.subject??'').trim()||null;
  if(!text)throw new CannotPropose('Write the text of the message.');
  if(channel==='email'&&!subject)throw new CannotPropose('An email needs a subject.');
  if(channel==='sms'&&subject)throw new CannotPropose('A text message has no subject. Leave it out.');
  if(/[{}]/.test((text+(subject??'')).replace(FILL,'')))throw new CannotPropose('Write placeholders exactly like {{customerName}} and use no other curly brackets.');
  if(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(text+(subject??''))||/[\n\t]/.test(subject??''))throw new CannotPropose('Remove special characters, and line breaks from the subject.');

  const targets:{bookingId:string|null;leadId:string|null}[]=[
    ...[...new Set(request.bookingIds??[])].map(bookingId=>({bookingId,leadId:null})),
    ...[...new Set(request.leadIds??[])].map(leadId=>({bookingId:null,leadId})),
  ];
  const found=targets.map(target=>personIn(operations,settings,target)??(()=>{throw new CannotPropose('Not found: a booking or enquiry with the id '+(target.bookingId??target.leadId)+'. Look it up first.');})());
  if(!found.length)throw new CannotPropose('Nobody is chosen for this message.');

  // Who can be reached.
  const left:string[]=[],reached:{person:Person;address:string}[]=[];
  for(const person of found){
    const address=addressOf(person,channel);
    if(!address)left.push(person.name+' ('+(channel==='email'?'no usable email address':person.phone?'phone number without a country code':'no phone number')+')');
    else if(channel==='sms'&&!port.smsAllowed(address))left.push(person.name+' (texts to this country are not possible)');
    else reached.push({person,address});
  }
  const stopped=new Set(reached.length?await port.suppressed(channel,[...new Set(reached.map(item=>item.address))]):[]);
  const people=reached.filter(({person,address})=>!stopped.has(address)||(left.push(person.name+' (does not want messages, or the address does not work)'),false));
  if(!people.length)throw new CannotPropose('Nobody can be reached this way. '+left.join('; ')+'.');
  if(people.length>ASSISTANT_LIMITS.recipientsPerMessage)
    throw new CannotPropose('One proposal reaches at most '+ASSISTANT_LIMITS.recipientsPerMessage+' people, and these are '+people.length+'. Split them.');

  const words=[subject,text].join('\n').replace(FILL,' '),single=people.length===1?people[0]!.person:null;
  const typed=await checkContacts(context,view,words,single);
  // Words that belong to somebody else.
  const mine=new Set(people.map(({person})=>person.reference)),foreign=operations.bookings.find(booking=>words.includes(booking.reference)&&!mine.has(booking.reference));
  if(foreign)throw new CannotPropose('The text names '+foreign.reference+', which is the booking of somebody else.');
  if(!single){
    const named=people.find(({person})=>words.includes(person.name)||person.reference&&words.includes(person.reference)||
      text.slice(0,40).split(/[^\p{L}\p{M}'-]+/u).slice(0,4).includes(person.name.split(' ')[0]!));
    if(named)throw new CannotPropose('This text goes to '+people.length+' people but names '+named.person.name+'. Write {{customerName}}, {{bookingReference}}, {{slotDate}} and {{slotTime}} instead of the details of one person.');
  }
  const others=[...new Set(operations.bookings.map(booking=>booking.customer.name))]
    .filter(name=>name.includes(' ')&&words.includes(name)&&!people.some(({person})=>person.name===name));

  const sender=port.sender()[channel],from=senderName(settings.name),business={name:settings.name,phone:settings.phone};
  const messages:SendMessages['messages']=[],seen=new Set<string>();
  for(const {person,address} of people){
    const values=person.values(language);
    const body=finishedText({channel,business,language,text:fill(text,values),reference:person.reference,canReply:canReplyTo(sender)});
    const limit=channel==='sms'?ASSISTANT_LIMITS.smsBody:ASSISTANT_LIMITS.emailBody;
    if(body.length>limit)throw new CannotPropose('The text is '+(body.length-limit)+' characters too long'+(channel==='sms'?', together with the name and the number of the business':'')+'. Shorten it.');
    // Somebody with two bookings gets the same words once.
    if(seen.has(address+'\n'+(channel==='email'&&person.reference?body.replace(person.reference,''):body)))continue;
    seen.add(address+'\n'+(channel==='email'&&person.reference?body.replace(person.reference,''):body));
    messages.push({bookingId:person.bookingId,leadId:person.leadId,name:person.name,address,
      booking:person.booking,
      subject:subject&&fill(subject,values).slice(0,200),body});
  }
  // Words about a visit are wrong once it has begun, and words during a visit are only right for a moment.
  const now=context.now.getTime(),last=Math.min(now+24*HOUR,...people.flatMap(({person:{booking}})=>
    booking?.state!=='confirmed'?[]:Date.parse(booking.start)>now?[Date.parse(booking.start)]:[now+2*HOUR]));
  const command:SendMessages={channel,from,replyTo:channel==='email'?settings.email:null,messages,typed};
  const simulated=port.status()[channel]==='simulated';
  return {
    step:{kind:'messages.send',command:command as unknown as Json},count:messages.length,people:people.map(({person})=>person),
    consequences:[simulated?'This is a test connection: the '+(channel==='email'?'email':'text')+' is recorded, but nothing really leaves.'
      :'Sends '+counted(messages.length,channel)+' as soon as you approve. '+(messages.length===1?'It':'They')+' cannot be called back.'],
    warnings:[...(left.length?['Not included: '+left.join('; ')+'.']:[]),
      ...(others.length?['The text names '+others.join(', ')+', who is another customer. Check that this is meant.']:[])],
    expiresAt:new Date(last).toISOString(),
  };
}
