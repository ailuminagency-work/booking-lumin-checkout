import {z} from 'zod';
import {ASSISTANT_LIMITS,formatMoney,visibleText,type AssistantChange,type Money,type PriceBreakdown,type OperatingSettings,type OperationBooking,type OwnerInventory,type OwnerOperations} from '@lumin/contracts';
import {defineKind} from '../kinds';
import type {BusinessView} from '../state';
import {contactsIn,cut,digitsOf} from '../text';
import {instantLabel} from '../time';
import {CannotPropose,type Json,type StepDraft,type ToolContext} from '../types';
import {ownContactsOnly} from './contacts';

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
/**
 * `call`, `stop` and `deposit` go into text messages. They only have letters of the short alphabet of texts, because a single `á`
 * more than halves what fits into one of the parts that are paid for.
 */
const PHRASES:Record<Language,{customer:string;call(phone:string):string;stop:string;reply:string;deposit(amount:string):string;booking(reference:string,business:string):string;lead(business:string):string}>={
  en:{customer:'Customer',call:phone=>'Questions? Call '+phone+'.',stop:'Reply STOP to opt out.',reply:'Questions? Just reply.',deposit:amount=>amount+' deposit',
    booking:(reference,business)=>'This message is about your booking '+reference+' with '+business+'.',
    lead:business=>'This message is about your enquiry to '+business+'.'},
  es:{customer:'Cliente',call:phone=>'¿Preguntas? Llame al '+phone+'.',stop:'Responda STOP para dejar de recibir mensajes.',reply:'¿Preguntas? Responda a este correo.',deposit:amount=>amount+' de fianza',
    booking:(reference,business)=>'Este mensaje es sobre su reserva '+reference+' con '+business+'.',
    lead:business=>'Este mensaje es sobre su consulta a '+business+'.'},
  pt:{customer:'Cliente',call:phone=>'Perguntas? Ligue para '+phone+'.',stop:'Responda STOP para deixar de receber mensagens.',reply:'Dúvidas? Responda a este e-mail.',deposit:amount=>amount+' de garantia',
    booking:(reference,business)=>'Esta mensagem é sobre a sua reserva '+reference+' com '+business+'.',
    lead:business=>'Esta mensagem é sobre o seu pedido a '+business+'.'},
  fr:{customer:'Client',call:phone=>'Des questions ? Appelez le '+phone+'.',stop:'Répondez STOP pour ne plus recevoir de messages.',reply:'Des questions ? Répondez à cet e-mail.',deposit:amount=>amount+' de caution',
    booking:(reference,business)=>'Ce message concerne votre réservation '+reference+' chez '+business+'.',
    lead:business=>'Ce message concerne votre demande auprès de '+business+'.'},
  de:{customer:'Kunde',call:phone=>'Fragen? Rufen Sie '+phone+' an.',stop:'Antworten Sie STOP, um keine Nachrichten mehr zu erhalten.',reply:'Fragen? Antworten Sie einfach auf diese E-Mail.',deposit:amount=>amount+' Kaution',
    booking:(reference,business)=>'Diese Nachricht betrifft Ihre Buchung '+reference+' bei '+business+'.',
    lead:business=>'Diese Nachricht betrifft Ihre Anfrage bei '+business+'.'},
  nl:{customer:'Klant',call:phone=>'Vragen? Bel '+phone+'.',stop:'Antwoord STOP om geen berichten meer te ontvangen.',reply:'Vragen? Beantwoord deze e-mail.',deposit:amount=>amount+' borg',
    booking:(reference,business)=>'Dit bericht gaat over uw boeking '+reference+' bij '+business+'.',
    lead:business=>'Dit bericht gaat over uw aanvraag bij '+business+'.'},
  it:{customer:'Cliente',call:phone=>'Domande? Chiami il '+phone+'.',stop:'Risponda STOP per non ricevere altri messaggi.',reply:'Domande? Risponda a questa e-mail.',deposit:amount=>amount+' di cauzione',
    booking:(reference,business)=>'Questo messaggio riguarda la sua prenotazione '+reference+' presso '+business+'.',
    lead:business=>'Questo messaggio riguarda la sua richiesta a '+business+'.'},
};
/** The closest of the fixed languages to a locale such as `es-MX`. */
export const languageOf=(locale:string):Language=>LANGUAGES.find(language=>locale.toLowerCase().split('-')[0]===language)??'en';

/** What a customer has paid. The checkout shows the deposit as well, so the price alone would look like a mistake. */
export const totalWords=({total,deposit}:PriceBreakdown,language:Language,money:(amount:Money)=>string)=>
  (money(total)+(deposit.amount>0?' + '+PHRASES[language].deposit(money(deposit)):'')).replace(/[\u00a0\u202f]/g,' ');

/** Text on one line. A name or a subject cannot have a second one. */
export const oneLine=(value:string)=>visibleText(value).replace(/\s+/g,' ').trim();
/**
 * How a message addresses somebody. Anybody can type anything as a name when
 * they book, also with the address of somebody else, so an advertisement, a
 * link or a number never becomes the first line of an email from us.
 */
export function salutation(name:string,language:Language):string{
  // "J.Smith" is a name and not an address.
  const plain=oneLine(name).replace(/(?<![\p{L}\p{N}])(\p{Lu}\p{L}{0,3})\.(?=\p{Lu}\p{Ll})/gu,'$1. ');
  return !plain||plain.length>60||Object.values(contactsIn(plain)).some(list=>list.length)||/[!?:;/\\<>]/.test(plain)?PHRASES[language].customer:plain;
}
/**
 * The name customers see as the sender. It cannot look like an address or carry
 * a second one, and it always says who really sends it.
 */
export function senderName(business:string):string{
  const plain=business.replace(/[<>"`@,;:\\()[\]\p{Cc}\p{Cf}]/gu,' ').replace(/\s+/g,' ').trim(),name=cut(plain,80).trim();
  return (name?name+' ':'')+'via Booking Lumin';
}
/**
 * The words exactly as they leave. A text starts with the business and ends with
 * its phone number, because nobody reads an answer to it. An email says what it is about.
 */
export function finishedText(input:{
  channel:Channel;business:{name:string;phone:string;email:string};language:Language;text:string;
  /** The booking it is about, or null for an enquiry. */
  reference:string|null;
  /** Whether an answer to a text reaches the platform, which then stops writing to that number. */
  canReply:boolean;
}):string{
  const {channel,business,language,reference}=input,words=PHRASES[language],text=input.text.trim();
  if(channel==='email'){
    // Without an address of the business nobody would read an answer.
    const ask=business.email?words.reply:business.phone?words.call(business.phone):'';
    return text+'\n\n--\n'+business.name+(business.phone?'\n'+business.phone:'')+'\n'+(reference?words.booking(reference,business.name):words.lead(business.name))+(ask&&' '+ask);
  }
  // "Sunday we start at nine" does not say that it comes from Sun, nor "The van is ready" from The Van.
  const named=text.startsWith(business.name)&&!/^[\p{L}\p{M}\p{N}]/u.test(text.slice(business.name.length));
  return (named?'':business.name+': ')+text+
    (digitsOf(text).includes(digitsOf(business.phone))?'':' '+words.call(business.phone))+(input.canReply?' '+words.stop:'');
}
/** A sender that is a name instead of a number cannot be answered. */
export const canReplyTo=(sender:string|null)=>/^\+?\d{5,15}$/.test(sender??'');

/** Words for money, and a gap without a sentence mark, except in an amount. A full "depósito" is the tank of a car. */
const MONEY='(?:(?<!\\p{L})(?:dinero|importe|pago|fianza|dep[oó]sito(?! (?:lleno|cheio|de ))|dinheiro|valor|pagamento|caução|garant[ií]a|argent|montant|caution|denaro|importo|cauzione|'+
  'kaution|betrag|borg|bedrag|(?:geld|usd|gbp|cad|aud|mxn|chf|eur|euros?)(?!\\p{L}))|\\p{Sc})',CLOSE='(?:(?![:;!?]|[.,]\\D).){0,30}';
/** The same in English, or an amount. It ends with a digit: "The tour is $75. Come back soon." gives nothing back. */
const SUM='(?:(?:\\p{Sc} ?|(?<!\\p{L})(?:usd|eur|gbp|cad|aud|mxn) )\\d(?:[\\d.,]*\\d)?|(?<!\\p{L})(?:amount|price|money|deposit|payment)(?!\\p{L}))';
/** Money that goes back to a customer, in all of these languages. In most of them a car goes back with the same word, so there the money has to be named. */
const PAID_BACK=new RegExp('(?<!\\p{L})(?:'+[
  '(?<!non-|not |no )refund|reimburs|repaid|(?:money|deposit|pa(?:y(?:ing)?|id)(?: (?:you|it|all|the|full|amount|[a-z]{3}(?= \\d)|[^\\s\\d]*\\d\\S*(?<![.,])))*) back(?!\\p{L})',
  '(?:back|return(?:ed|ing)?) (?:(?:you|the|your|full) ){0,3}'+SUM+'|'+SUM+'(?: (?:will|be|is|are|has|have|been|goes|going|sent|paid|on|its|way)){0,4} (?:back|returned)(?!\\p{L})',
  '(?:money|deposit|payment) (?:\\S+ ){0,3}returned',
  '(?:reembols|rembours|rimbors)(?![aá][bv])|reintegr|estorn[oa]',
  '(?:devol|devuel|restitu|rend(?:ons|re|u))'+CLOSE+MONEY+'|'+MONEY+CLOSE+'(?:devuelt|devolvid|restituit|restitué|rendu|se dev(?:uel|olv))',
  '(?:rück)?erstatt(?!ungsf|bar)|rückzahl|zurück(?:zahl|gezahlt|bezahlt|erstatt|überw)|terugbeta(?!alb)|terugstort|teruggestort',
  '(?:'+MONEY+'|(?:zahlen|überweisen|betalen|storten) (?:ihnen|dir|euch|es|u|je|het))'+CLOSE+' (?:zurück|terug)',
].join('|')+')','iu');
/** What the owner has to know when a text speaks of it. */
export const paidBackWarning=(text:string)=>PAID_BACK.test(text.normalize('NFC').replace(/\{\{\s*total\s*\}\}/g,'EUR 1'))
  ?['The text speaks of money that is paid back. Booking Lumin pays nothing back. You have to do that yourself at your payment provider.']:[];

// ---- Who gets it --------------------------------------------------------------

/** A number that can be texted, or null when it has no country code. The zero in "+31 (0)6" is only dialled at home. */
export function textNumber(phone:string|null):string|null{
  const plain=(phone??'').replace(/^(\s*(?:\+|00)[^(]*)\(0\)/,'$1').replace(/[ .()\/-]/g,'').replace(/^00/,'+');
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
  about:string;reference:string|null;place:string|null;values(language:Language):Values;
}
/** The business's own form of the language, e.g. es-MX, so that dates and amounts look familiar. */
export const localeFor=(language:Language,settings:OperatingSettings)=>
  settings.locale.toLowerCase().split('-')[0]===language?settings.locale:language==='en'?'en-US':language;
const format=(instant:string,zone:string,locale:string,options:Intl.DateTimeFormatOptions)=>
  new Intl.DateTimeFormat(locale,{timeZone:zone,...options}).format(new Date(instant)).replace(/[\u00a0\u202f]/g,' ');

/**
 * Whether an address that somebody typed holds more than an address. A missing space after a full stop and a long number
 * are nothing special in one: "12 St.James Street", "1100-053 Lisboa".
 */
function isOdd(place:string):boolean{
  const {links,emails,accounts}=contactsIn(place);
  return emails.length+accounts.length>0||links.some(link=>/^www\.|\//i.test(link));
}
/**
 * Where a booking takes place. While a new name of the place waits, the booking still has the old one, which no location
 * of this view has any more. An address that the customer typed stays as it is.
 */
function placeOf({location,mode,answers,serviceId}:OperationBooking,inventory:OwnerInventory|null):string{
  const places=inventory?.locations??[],isTyped=mode!=='DATE_RANGE_RESOURCE'&&answers.some(({value})=>value===location);
  if(!location||isTyped||places.some(({name})=>name===location))return location;
  const at=inventory?.services.find(({id})=>id===serviceId)?.locationId;
  return places.find(({id})=>id===at)?.name??location;
}
export function bookingPerson(booking:OperationBooking,settings:OperatingSettings,inventory:OwnerInventory|null):Person{
  const name=oneLine(booking.customer.name)||'Customer',place=oneLine(placeOf(booking,inventory))||null;
  return {
    bookingId:booking.id,leadId:null,name,email:booking.customer.email,phone:booking.customer.phone,
    booking:{state:booking.state,start:new Date(booking.start).toISOString()},about:booking.reference+' · '+booking.serviceName,reference:booking.reference,place,
    values(language){
      const locale=localeFor(language,settings);
      return {customerName:salutation(name,language),bookingReference:booking.reference,serviceName:booking.serviceName,
        slotDate:format(booking.start,settings.timezone,locale,{weekday:'long',year:'numeric',month:'long',day:'numeric'}),
        slotTime:format(booking.start,settings.timezone,locale,{hour:'numeric',minute:'2-digit'}),
        ...(place?{location:place}:{}),
        total:totalWords(booking.pricing,language,amount=>formatMoney(amount,locale,'code'))};
    },
  };
}
export function leadPerson(lead:OwnerOperations['leads'][number],operations:OwnerOperations,settings:OperatingSettings):Person{
  const service=operations.services.find(item=>item.id===lead.serviceId)?.name,name=oneLine(lead.name)||'Customer';
  return {
    bookingId:null,leadId:lead.id,name,email:lead.email,phone:lead.phone,booking:null,
    about:'Enquiry'+(service?' · '+service:''),reference:null,place:null,
    values:language=>({customerName:salutation(name,language),...(service?{serviceName:service}:{}),
      ...(lead.requestedDate?{slotDate:format(lead.requestedDate+'T12:00:00Z','UTC',localeFor(language,settings),
        {weekday:'long',year:'numeric',month:'long',day:'numeric'})}:{})}),
  };
}
export const addressOf=(person:Pick<Person,'email'|'phone'>,channel:Channel)=>channel==='email'
  ?z.email().max(254).safeParse(person.email.trim()).data??null:textNumber(person.phone);
export const placesIn=async(view:BusinessView)=>view.has('inventory')?view.inventory():null;
function personIn(operations:OwnerOperations,settings:OperatingSettings,inventory:OwnerInventory|null,target:{bookingId:string|null;leadId:string|null}):Person|null{
  const booking=operations.bookings.find(item=>item.id===target.bookingId),lead=operations.leads.find(item=>item.id===target.leadId);
  return booking?bookingPerson(booking,settings,inventory):lead?leadPerson(lead,operations,settings):null;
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
  /** Links, addresses, numbers and accounts in the text that the business details do not have. The owner typed them. */
  typed:z.array(z.string()).max(20),
});
type SendMessages=z.output<typeof SendMessages>;
type Facts={business:{name:string;email:string;phone:string};
  /** Names and addresses of the business's own locations that the words mention. A new name makes them wrong. */
  places:string[];sender:string|null;
  people:({name:string;address:string|null;about:string;state:string|null;start:string|null;place:string|null}|null)[]};
const counted=(count:number,channel:Channel)=>count+' '+(channel==='email'?'email':'text')+(count===1?'':'s');

/** Why this channel cannot be used at all, in words for the owner. */
export function channelProblem(view:BusinessView,settings:OperatingSettings,channel:Channel):string|null{
  if((view.messaging()?.status()[channel]??'not_connected')==='not_connected')
    return (channel==='email'?'Emails':'Texts')+' cannot be sent from Booking Lumin yet. The sending service is not connected.';
  if(channel==='email'&&!settings.email)return 'The business has no email address yet, so customers could not reply. Add it to the business details first.';
  if(channel==='sms'&&!settings.phone)return 'The business has no phone number yet. Every text ends with it, so add it to the business details first.';
  return null;
}

/** Whether the words name a place. One that is called like the business says nothing, because that name stands in every message. */
const names=(messages:SendMessages['messages'],business:string)=>(place:string)=>place!==business&&messages.some(({subject,body})=>subject?.includes(place)||body.includes(place));
async function peopleIn(view:BusinessView,command:SendMessages):Promise<Facts['people']>{
  const settings=await view.settings(),operations=await view.operations(),inventory=await placesIn(view);
  return command.messages.map(message=>{
    const person=personIn(operations,settings,inventory,message);
    return person&&{name:person.name,address:addressOf(person,command.channel),about:person.about,
      state:person.booking?.state??null,start:person.booking?.start??null,place:person.place&&names([message],settings.name)(person.place)?person.place:null};
  });
}
export const sendMessages=defineKind<SendMessages,Facts>({
  kind:'messages.send',area:'messages',object:'message',command:SendMessages,
  reads:command=>['contact','place',...command.messages.map(message=>message.bookingId?'booking:'+message.bookingId:'lead:'+message.leadId)],
  async facts(view,command){
    const {name,email,phone,locations}=await view.settings(),places=locations.flatMap(place=>[place.name,place.address]).filter(place=>place&&names(command.messages,name)(place));
    return {business:{name,email,phone},places,sender:view.messaging()?.sender()[command.channel]??null,people:await peopleIn(view,command)};
  },
  async show(command,facts,view){
    const zone=(await view.settings()).timezone,{channel}=command,count=command.messages.length,only=command.messages[0]!.name;
    const changes:AssistantChange[]=command.typed.length?[{field:'Contacts in the text that are not in your business details',before:null,after:command.typed.join(', ')+' (you typed them)'}]:[];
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
  step:StepDraft;
  /** Somebody with two bookings can get two messages, and is still one person. */
  count:number;people:number;first:Person;
  consequences:string[];
  /** Everybody who is left out is named here, with the reason. */
  warnings:string[];
  /** The proposal must not be approved after this. */
  expiresAt:string;
}
export const FILL=/\{\{\s*([A-Za-z]+)\s*\}\}/g;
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

/** One word after the other, whatever stands between them. "Maria Lopez's" names Maria Lopez, "Don't" does not name Don. */
const spoken=(value:string)=>' '+value.replace(/’/g,'\'').split(/[^\p{L}\p{M}\p{N}'-]+/u).map(word=>word.replace(/'s?$/,'')).filter(Boolean).join(' ')+' ';
/** Tells whether a text names somebody by the whole name, also one that was typed in small or in capital letters. "To an early start" does not name To An. */
function namesIn(words:string):(name:string)=>boolean{
  const said=spoken(words),small=said.toLowerCase(),all=said.trim().split(' '),isName=(word='a')=>!/^\p{Ll}/u.test(word);
  return name=>{
    const full=spoken(name),own=full.trim().toLowerCase().split(' ');
    return own.length>1&&small.includes(full.toLowerCase())&&(said.includes(full)||
      all.some((word,at)=>isName(word)&&isName(all[at+own.length-1])&&own.every((part,n)=>all[at+n]?.toLowerCase()===part)));
  };
}
/**
 * Tells whether words for several people name one of them. The business can be called the same, and so can an owner who has
 * tried the own form: a last line that is a name the owner typed is a signature.
 */
export function namesCustomer(texts:readonly string[],business:string,ownerText:string):(name:string)=>boolean{
  const typed=namesIn(ownerText),words=texts.map(value=>{
    const text=value.trim(),end=text.lastIndexOf('\n');
    return end>0&&typed(text.slice(end))?text.slice(0,end):text;
  }).join('\n').replace(FILL,' '),inText=namesIn(words),inBusiness=namesIn(business),besides=namesIn(words.replaceAll(business,' '));
  return name=>(inBusiness(name)?besides:inText)(name);
}
export const SIGNATURE='A signature that the owner typed has to stand alone in the last line.';
/** Will, Hope and May are also words, so a first name counts only at the end of a greeting: "Hi Will," or "Hola, Will." but not "Will somebody be at home?" */
function greets(text:string,name:string):boolean{
  const [first='',second='']=text.split(/[,:;!?.\n]|\s\p{Pd}\s/u);
  return [first,first+' '+second].some(opening=>{
    const said=spoken(opening).trim().toLowerCase().split(' ');
    return said.length<4&&said.at(-1)===name.toLowerCase().split(' ')[0];
  });
}

const countTo=(list:readonly {address:string}[],address:string)=>list.filter(other=>other.address.toLowerCase()===address.toLowerCase()).length;
/** How many more messages may leave within a day. Cards that wait for the owner count as well, because their messages can leave first. */
async function roomLeft(context:ToolContext,channel:Channel,addresses:readonly string[]):Promise<{business:number;people:number[];also:string}>{
  const waiting=context.waiting.flatMap(({steps})=>steps.flatMap(step=>step.kind==='messages.send'?[step.command as unknown as SendMessages]:[]));
  const prepared=waiting.flatMap(other=>other.channel===channel?other.messages:[]),room=await context.port.messages!.left(channel,addresses);
  return {people:addresses.map((address,index)=>Math.max(0,room.people[index]!-countTo(prepared,address))),
    business:Math.max(0,room.business-waiting.reduce((sum,other)=>sum+other.messages.length,0)),also:waiting.length?' What waits for approval counts as well.':''};
}
/** Refuses more than that. What is too much would wait for a few hours and then never be sent. */
async function checkRoom(context:ToolContext,channel:Channel,messages:SendMessages['messages']):Promise<void>{
  const people=messages.filter(({address},index)=>!countTo(messages.slice(0,index),address)),left=await roomLeft(context,channel,people.map(({address})=>address));
  const full=people.flatMap(({name,address},index)=>{
    const needed=countTo(messages,address);
    return needed>left.people[index]!?[name+': '+left.people[index]+' left, '+needed+' needed']:[];
  });
  if(full.length)throw new CannotPropose('Only so many messages can go to one person within 24 hours. At the moment this is too much for '+full.join('; ')+'.'+left.also+
    ' Say it in fewer messages, or send the rest a day later.');
  if(messages.length>left.business)throw new CannotPropose('Only so many messages can leave one business within 24 hours. At the moment this is too much: '+left.business+' left, '+messages.length+' needed.'+left.also+
    ' Choose fewer people, or send the rest a day later.');
}

/** Turns one text into a finished message per person. Leaves out people who cannot be reached and says so. */
export async function composeMessages(context:ToolContext,request:MessageRequest):Promise<ComposedMessage>{
  const {channel}=request,view=request.view??context.planned,settings=await view.settings(),port=context.port.messages;
  const problem=channelProblem(view,settings,channel);
  if(problem||!port)throw new CannotPropose(problem??'Messages are not switched on.');
  const language=request.language??languageOf(settings.locale),operations=await view.operations(),inventory=await placesIn(view),text=visibleText(request.text).trim(),subject=visibleText(request.subject??'').trim()||null;
  if(!text)throw new CannotPropose('Write the text of the message.');
  if(channel==='email'&&!subject)throw new CannotPropose('An email needs a subject.');
  if(channel==='sms'&&subject)throw new CannotPropose('A text message has no subject. Leave it out.');
  if(/[{}]/.test((text+(subject??'')).replace(FILL,'')))throw new CannotPropose('Write placeholders exactly like {{customerName}} and use no other curly brackets.');
  if(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(text+(subject??''))||/[\n\t]/.test(subject??''))throw new CannotPropose('Remove special characters, and line breaks from the subject.');

  const targets:{bookingId:string|null;leadId:string|null}[]=[
    ...[...new Set(request.bookingIds??[])].map(bookingId=>({bookingId,leadId:null})),
    ...[...new Set(request.leadIds??[])].map(leadId=>({bookingId:null,leadId})),
  ];
  const found=targets.map(target=>personIn(operations,settings,inventory,target)??(()=>{throw new CannotPropose('Not found: a booking or enquiry with the id '+(target.bookingId??target.leadId)+'. Look it up first.');})());
  if(!found.length)throw new CannotPropose('Nobody is chosen for this message.');

  // Who can be reached. Two people with one name are told apart by their bookings.
  const called=(person:Person)=>person.name+(found.some(({name,email})=>name===person.name&&email.toLowerCase()!==person.email.toLowerCase())?' of '+(person.reference??'an enquiry'):'');
  const left=new Map<string,string>(),leave=(person:Person,why:string)=>{left.set(person.email.toLowerCase()+why,called(person)+' ('+why+')');return false;};
  const reached:{person:Person;address:string}[]=[];
  for(const person of found){
    const address=addressOf(person,channel);
    if(!address)leave(person,channel==='email'?'no usable email address':person.phone?'phone number without a country code':'no phone number');
    else if(channel==='sms'&&!port.smsAllowed(address))leave(person,'texts to this country are not possible');
    else reached.push({person,address});
  }
  const stopped=new Set((reached.length?await port.suppressed(channel,[...new Set(reached.map(item=>item.address))]):[]).map(address=>address.toLowerCase()));
  let people=reached.filter(({person,address})=>!stopped.has(address.toLowerCase())||leave(person,'does not want messages, or the address does not work'));
  // One customer who gets no more messages today must not hold up the others.
  if(people.some(({address})=>address.toLowerCase()!==people[0]!.address.toLowerCase())){
    const room=(await roomLeft(context,channel,people.map(({address})=>address))).people;
    people=people.filter(({person},index)=>room[index]||leave(person,'the limit of messages to one person within 24 hours is reached'));
  }
  const unreached=[...left.values()].join('; ')+'.';
  if(!people.length)throw new CannotPropose('Nobody can be reached this way. '+unreached);

  const words=[subject,text].join('\n').replace(FILL,' '),to=new Set(people.map(({address})=>address.toLowerCase())),recipients=to.size,first=people[0]!.person;
  const typed=await ownContactsOnly(context,words,{view,person:recipients===1?first:null});
  // Words that belong to somebody else. One person may hear about another booking of their own.
  const mine=new Set(people.map(({person})=>person.reference)),foreign=operations.bookings.find(({reference,customer})=>
    words.includes(reference)&&!mine.has(reference)&&(recipients>1||!to.has(addressOf(customer,channel)?.toLowerCase()??'')));
  if(foreign)throw new CannotPropose('The text names '+foreign.reference+', which is the booking of somebody else.');
  const texts=[subject??'',text],isNamed=namesCustomer(texts,settings.name,context.ownerText);
  if(people.length>1){
    const [named]=people.flatMap(({person:{name,reference}})=>reference&&words.includes(reference)?[reference]:recipients>1&&(isNamed(name)||texts.some(part=>greets(part,name)))?[name]:[]);
    if(named)throw new CannotPropose('This text goes out '+people.length+' times but names '+named+'. Write {{customerName}}, {{bookingReference}}, {{slotDate}} and {{slotTime}} instead of the details of one person.'+
      (mine.has(named)?'':' '+SIGNATURE));
  }
  const others=[...new Set(operations.bookings.map(booking=>booking.customer.name))].filter(name=>isNamed(name)&&!people.some(({person})=>person.name===name));

  const sender=port.sender()[channel],from=senderName(settings.name),business={name:settings.name,phone:settings.phone,email:settings.email};
  const messages:SendMessages['messages']=[],seen=new Set<string>(),again=new Map<string,string[]>();
  for(const {person,address} of people){
    const values=person.values(language),heading=subject&&cut(fill(subject,values),200);
    const body=finishedText({channel,business,language,text:fill(text,values),reference:person.reference,canReply:canReplyTo(sender)});
    const limit=channel==='sms'?ASSISTANT_LIMITS.smsBody:ASSISTANT_LIMITS.emailBody;
    if(body.length>limit)throw new CannotPropose('The text is '+(body.length-limit)+' characters too long'+(channel==='sms'?', together with the name and the number of the business':'')+'. Shorten it.');
    // Somebody with two bookings gets the same words once. The number of the booking alone does not make other words of them.
    const plain=(words:string)=>channel==='email'&&person.reference?words.replace(person.reference,''):words,key=[address.toLowerCase(),plain(heading??''),plain(body)].join('\n');
    if(seen.has(key)){again.set(person.name,[...again.get(person.name)??[],person.reference??'an enquiry']);continue;}
    seen.add(key);
    messages.push({bookingId:person.bookingId,leadId:person.leadId,name:person.name,address,booking:person.booking,subject:heading,body});
  }
  if(messages.length>ASSISTANT_LIMITS.recipientsPerMessage)
    throw new CannotPropose('One proposal holds at most '+ASSISTANT_LIMITS.recipientsPerMessage+' messages, and these are '+messages.length+'. Split them.');
  await checkRoom(context,channel,messages);
  // Whoever writes about one cancelled booking knows it. Among others it would go unnoticed, and so would a rental or a tour that is under way.
  const now=context.now.getTime(),stand=({booking}:Person)=>!booking||booking.state==='confirmed'&&Date.parse(booking.start)>now?null
    :booking.state==='confirmed'?'its time has begun':booking.state==='refunded'?'paid back':booking.state;
  const over=new Set(people.map(({person})=>stand(person))).size<2?[]:[...new Set(people.flatMap(({person})=>stand(person)?[called(person)+' ('+stand(person)+')']:[]))];
  const odd=people.flatMap(({person:{place,reference}})=>place&&isOdd(place)&&names(messages,settings.name)(place)&&!settings.locations.some(({name})=>name===place)?['"'+place+'" ('+reference+')']:[]);
  // Words about a visit are wrong once it has begun, and words during a visit are only right for a moment.
  const last=Math.min(now+24*HOUR,...people.flatMap(({person:{booking}})=>
    booking?.state!=='confirmed'?[]:Date.parse(booking.start)>now?[Date.parse(booking.start)]:[now+2*HOUR]));
  const command:SendMessages={channel,from,replyTo:channel==='email'?settings.email:null,messages,typed};
  const simulated=port.status()[channel]==='simulated';
  return {
    step:{kind:'messages.send',command:command as unknown as Json},count:messages.length,people:recipients,first,
    consequences:[simulated?'This is a test connection: the '+(channel==='email'?'email':'text')+' is recorded, but nothing really leaves.'
      :'Sends '+counted(messages.length,channel)+' as soon as you approve. '+(messages.length===1?'It':'They')+' cannot be called back.'],
    warnings:[...(left.size?['Not included: '+unreached]:[]),
      ...(again.size?['Nobody gets the same words twice, so there is no extra message about '+[...again].map(([name,about])=>about.join(', ')+' ('+name+')').join('; ')+'.']:[]),
      ...(over.length?['Not all of these bookings are still to come: '+over.join(', ')+'. They get the same words.']:[]),
      ...(odd.length?['An address in this message has a link, an email address or an account number in it: '+odd.join(', ')+'. Check that this is meant.']:[]),
      ...paidBackWarning([subject,text].join('\n')),
      ...(others.length?['The text names '+others.join(', ')+', who is another customer. Check that this is meant.']:[])],
    expiresAt:new Date(last).toISOString(),
  };
}
