import {z} from 'zod';
import {
  ASSISTANT_LIMITS,CalendarDate,inventoryModes,StrictNotificationPlannerConfig,visibleText,
  type AssistantChange,type NotificationContext,type OperatingSettings,type OperationBooking,type OutboundMessageStatus,
} from '@lumin/contracts';
import {resolveContextLocale} from '@lumin/notifications';
import {automaticMessage} from '../automatic';
import {describeChanges,same,type Description} from '../changes';
import {namedBookings,openBookings,whoseBooking} from '../impact';
import {defineKind,type AreaModule} from '../kinds';
import {CURSOR,pageOf,waitingFor} from '../results';
import type {BusinessView} from '../state';
import {contactsIn,cut,digitsOf} from '../text';
import {dateLabel,durationLabel,instantLabel,localDate,toLocal} from '../time';
import {CannotPropose,defineTool,type Json,type ToolContext,type ToolOutcome} from '../types';
import {neverOnWebsite} from './business';
import {ownContactsOnly} from './contacts';
import {
  addressOf,bookingPerson,canReplyTo,channelProblem,composeMessages,FILL,finishedText,LANGUAGES,languageOf,localeFor,namesCustomer,paidBackWarning,PLACEHOLDERS,placesIn,senderName,sendMessages,SIGNATURE,
  type Channel,type ComposedMessage,type Language,
} from './messages-core';

/**
 * Emails and texts to customers: writing one, looking up what became of them,
 * and the confirmations and reminders that go out by themselves. Those are the
 * same settings that the Portal edits, so whatever it saved stays as it is.
 */

const id=z.guid(),HOUR=3600000,CHANNELS=['email','sms'] as const;
const BY:Record<Channel,string>={email:'email',sms:'text'};
type Rule='confirmation'|'reminder';
type Text={rule:Rule;channel:Channel};
const isFor=({rule,channel}:Text)=>(item:Text)=>item.rule===rule&&item.channel===channel;
interface Words {subject?:string;body:string}
const list=(items:readonly string[])=>items.join(', ').replace(/, ([^,]*)$/,' and $1');
const byAll=(channels:readonly Channel[])=>'by '+list(channels.map(channel=>BY[channel]));
const braced=(names:readonly string[])=>names.map(name=>'{{'+name+'}}').join(', ');
const people=(count:number)=>count+(count===1?' person':' people'),counted=(count:number,what:string)=>count+' '+what+(count===1?'':'s');

// ---- Ready words, so that an owner only has to say yes ---------------------------

interface Phrases {
  /** French puts a space before it. */
  colon:string;hello:string;
  /** Subject and opening of the email, opening of the text message. */
  confirmation:readonly [string,string,string];reminder:readonly [string,string,string];
  date:string;time:string;place:string;number:string;total:string;change:string;bye:string;
  /** For the number in a text message, where `number` has a letter that makes texts more expensive. */
  booking?:string;
}
const PHRASES:Record<Language,Phrases>={
  en:{colon:': ',hello:'Hello {{customerName}},',
    confirmation:['Your booking {{bookingReference}} is confirmed','Thank you for your booking. It is confirmed.',
      'Hi {{customerName}}, your booking is confirmed.'],
    reminder:['Reminder: your booking on {{slotDate}}','This is a reminder of your booking.','Hi {{customerName}}, this is a reminder of your booking.'],
    date:'Date',time:'Time',place:'Place',number:'Booking number',total:'Total',
    change:'If something has come up, please tell us as early as you can.',bye:'See you soon!'},
  es:{colon:': ',hello:'Hola, {{customerName}}:',
    confirmation:['Su reserva {{bookingReference}} está confirmada','Gracias por su reserva. Está confirmada.',
      'Hola, {{customerName}}. Su reserva queda confirmada.'],
    reminder:['Recordatorio: su reserva del {{slotDate}}','Le recordamos su reserva.','Hola, {{customerName}}. Le recordamos su reserva.'],
    date:'Fecha',time:'Hora',place:'Lugar',number:'Número de reserva',booking:'Reserva',total:'Total',
    change:'Si surge algún imprevisto, avísenos lo antes posible.',bye:'¡Hasta pronto!'},
  pt:{colon:': ',hello:'Olá, {{customerName}}!',
    confirmation:['A sua reserva {{bookingReference}} está confirmada','Obrigado pela sua reserva. Está confirmada.',
      '{{customerName}}, a sua reserva foi confirmada.'],
    reminder:['Lembrete: a sua reserva de {{slotDate}}','Este é um lembrete da sua reserva.','{{customerName}}, este é um lembrete da sua reserva.'],
    date:'Data',time:'Hora',place:'Local',number:'Número da reserva',booking:'Reserva',total:'Total',
    change:'Se surgir algum imprevisto, avise-nos o quanto antes.',bye:'Até breve!'},
  fr:{colon:' : ',hello:'Bonjour {{customerName}},',
    confirmation:['Votre réservation {{bookingReference}} est confirmée','Merci pour votre réservation. Elle est confirmée.',
      'Bonjour {{customerName}}, votre réservation est confirmée.'],
    reminder:['Rappel : votre réservation du {{slotDate}}','Nous vous rappelons votre réservation.',
      'Bonjour {{customerName}}, nous vous rappelons votre réservation.'],
    date:'Date',time:'Heure',place:'Lieu',number:'Numéro de réservation',total:'Total',
    change:'En cas d\'imprévu, merci de nous prévenir au plus tôt.',bye:'À bientôt !'},
  de:{colon:': ',hello:'Guten Tag {{customerName}},',
    confirmation:['Ihre Buchung {{bookingReference}} ist bestätigt','vielen Dank für Ihre Buchung. Sie ist bestätigt.',
      'Guten Tag {{customerName}}, Ihre Buchung ist bestätigt.'],
    reminder:['Erinnerung: Ihre Buchung am {{slotDate}}','wir erinnern Sie an Ihre Buchung.','Guten Tag {{customerName}}, wir erinnern Sie an Ihre Buchung.'],
    date:'Datum',time:'Uhrzeit',place:'Ort',number:'Buchungsnummer',total:'Gesamtbetrag',
    change:'Falls etwas dazwischenkommt, sagen Sie uns bitte so früh wie möglich Bescheid.',bye:'Bis bald!'},
  nl:{colon:': ',hello:'Beste {{customerName}},',
    confirmation:['Uw boeking {{bookingReference}} is bevestigd','Hartelijk dank voor uw boeking. Deze is bevestigd.',
      'Beste {{customerName}}, uw boeking is bevestigd.'],
    reminder:['Herinnering: uw boeking op {{slotDate}}','Graag herinneren we u aan uw boeking.','Beste {{customerName}}, graag herinneren we u aan uw boeking.'],
    date:'Datum',time:'Tijd',place:'Plaats',number:'Boekingsnummer',total:'Totaal',
    change:'Is er iets tussengekomen? Laat het ons dan zo snel mogelijk weten.',bye:'Tot binnenkort!'},
  it:{colon:': ',hello:'Buongiorno {{customerName}},',
    confirmation:['La sua prenotazione {{bookingReference}} è confermata','grazie per la sua prenotazione. È confermata.',
      'Buongiorno {{customerName}}, la sua prenotazione è confermata.'],
    reminder:['Promemoria: la sua prenotazione del {{slotDate}}','le ricordiamo la sua prenotazione.',
      'Buongiorno {{customerName}}, le ricordiamo la sua prenotazione.'],
    date:'Data',time:'Ora',place:'Luogo',number:'Numero di prenotazione',total:'Totale',
    change:'In caso di imprevisti, la preghiamo di avvisarci il prima possibile.',bye:'A presto!'},
};
/**
 * The ready words of one language. Date and time stand alone, because "at 1:00"
 * and "at 2:00" need different words in some languages. The service and the
 * place are only known in a message about chosen bookings.
 */
export function readyWords(language:Language,{rule,channel}:Text,also:{service?:boolean;place?:boolean}={}):Words{
  const phrases=PHRASES[language],[subject,opening,short]=phrases[rule],sms=channel==='sms';
  const line=(label:string,value:string)=>label+phrases.colon+value;
  const details=[
    ...(also.service?['{{serviceName}}']:[]),
    ...(sms?['{{slotDate}}, {{slotTime}}']:[line(phrases.date,'{{slotDate}}'),line(phrases.time,'{{slotTime}}')]),
    ...(also.place?[sms?'{{location}}':line(phrases.place,'{{location}}')]:[]),
    line(sms&&phrases.booking||phrases.number,'{{bookingReference}}'),...(rule==='confirmation'?[line(phrases.total,'{{total}}')]:[]),
  ].join('\n');
  return sms?{body:short+'\n'+details+'.'}
    :{subject,body:[phrases.hello,opening,details,...(rule==='reminder'?[phrases.change]:[]),phrases.bye].join('\n\n')};
}

// ---- The saved settings ------------------------------------------------------------

type Config=StrictNotificationPlannerConfig;
/** The four texts there can be, with their fields in the tool. All reminders share one text per channel. */
const TEXTS=[
  {rule:'confirmation',channel:'email',name:'Confirmation email',body:'confirmation_email_text',subject:'confirmation_email_subject'},
  {rule:'confirmation',channel:'sms',name:'Confirmation text message',body:'confirmation_sms_text',subject:null},
  {rule:'reminder',channel:'email',name:'Reminder email',body:'reminder_email_text',subject:'reminder_email_subject'},
  {rule:'reminder',channel:'sms',name:'Reminder text message',body:'reminder_sms_text',subject:null},
] as const;
/** In the middle of a sentence. */
const the=(name:string)=>'the '+name[0]!.toLowerCase()+name.slice(1);
const TRIGGER={confirmation:'booking.confirmed',reminder:'reminder'} as const;
function savedWords(config:Config|null,{rule,channel}:Text):Words|null{
  const template=config?.templates.find(item=>item.trigger===TRIGGER[rule]&&item.channel===channel);
  return template?{...(template.subject===undefined?{}:{subject:template.subject}),body:template.body}:null;
}
const confirming=(config:Config|null):readonly Channel[]=>config?.events.find(item=>item.event==='booking.confirmed')?.channels??[];
/** Every reminder by its time, the earliest first. */
const remindersOf=(config:Config|null)=>[...new Set(config?.reminders.map(item=>item.offsetMinutes))].sort((a,b)=>b-a).map(minutes=>({minutes,
  channels:CHANNELS.filter(channel=>config!.reminders.some(item=>item.offsetMinutes===minutes&&item.channels.includes(channel)))}));
interface Active extends Text {minutes:number|null;name:string}
const confirmation=(channel:Channel):Active=>({rule:'confirmation',channel,minutes:null,name:'confirmation by '+BY[channel]});
const reminder=(channel:Channel,minutes:number):Active=>({rule:'reminder',channel,minutes,name:'reminder '+durationLabel(minutes)+' before by '+BY[channel]});
/** Everything that goes out by itself, one entry per channel. Whatever else can be saved is never executed. */
const switchedOn=(config:Config|null):Active[]=>[...CHANNELS.filter(channel=>confirming(config).includes(channel)).map(confirmation),
  ...remindersOf(config).flatMap(({minutes,channels})=>channels.map(channel=>reminder(channel,minutes)))];
const inUse=(config:Config|null,text:Text)=>switchedOn(config).some(isFor(text));
const codeOf=(locale:string)=>locale.toLowerCase().split('-')[0]!;
const readyIn=(locale:string)=>LANGUAGES.find(language=>language===codeOf(locale));
/** The Portal accepts tags that no language has. */
const languageName=(locale:string)=>{try{return new Intl.DisplayNames(['en'],{type:'language'}).of(locale)??locale;}catch{return locale;}};

const switches={email:z.boolean().optional(),sms:z.boolean().optional()};
const SetAutomatic=z.strictObject({
  /** Decides about dates, amounts and the words the server adds. */
  locale:z.string().optional(),
  confirmation:z.strictObject(switches).optional(),
  /** Each one by its time. The others stay as they are. */
  reminders:z.array(z.strictObject({minutes:z.number().int().min(1).max(525600),...switches})).optional(),
  texts:z.array(z.strictObject({
    rule:z.enum(['confirmation','reminder']),channel:z.enum(['email','sms']),subject:z.string().optional(),body:z.string().optional(),
  })).optional(),
});
type SetAutomatic=z.output<typeof SetAutomatic>;
const switched=(channels:readonly Channel[],change:{email?:boolean;sms?:boolean}={}):Channel[]=>
  [...channels.filter(channel=>change[channel]!==false),...CHANNELS.filter(channel=>change[channel]&&!channels.includes(channel))];

/**
 * The whole document with the changes of one command. What the command does not
 * name stays as it was saved, whoever saved it. A confirmation that is switched
 * off keeps its entry without a channel, because settings without that entry
 * count as broken, and its words, for the day it is switched on again. New words
 * for something that is off would not be on the card, so they are not saved.
 */
function merged(config:Config|null,command:SetAutomatic,business:{tenantId:string;timezone:string}):Config{
  const locale=command.locale??config?.locale??'en-US',events=config?.events??[],old=events.find(item=>item.event==='booking.confirmed');
  const confirmed={event:'booking.confirmed' as const,channels:switched(old?.channels??[],command.confirmation)};
  let reminders=config?.reminders??[];
  for(const {minutes,...change} of command.reminders??[]){
    const found=reminders.filter(item=>item.offsetMinutes===minutes),others=reminders.filter(item=>item.offsetMinutes!==minutes);
    const channels=switched([...new Set(found.flatMap(item=>item.channels))],change);
    // The name comes from the time, so a reminder that is switched off and on again does not reach a customer twice.
    let name=found[0]?.id??'before_'+minutes;
    while(others.some(item=>item.id===name))name+='_';
    reminders=[...others,...(channels.length?[{id:name,offsetMinutes:minutes,channels}]:[])];
  }
  const next:Config={tenantId:business.tenantId,locale,timezone:business.timezone,sender:config?.sender??{},
    events:old?events.map(item=>item===old?confirmed:item):[...events,confirmed],reminders,templates:(config?.templates??[]).map(item=>({...item,locale}))};
  for(const {rule,channel,...words} of command.texts??[])if(inUse(next,{rule,channel}))
    next.templates=[...next.templates.filter(item=>item.trigger!==TRIGGER[rule]||item.channel!==channel),
      {trigger:TRIGGER[rule],channel,locale,...savedWords(config,{rule,channel}),...words} as Config['templates'][number]];
  return next;
}

/**
 * What a card shows: everything that is switched on or off, and every text that
 * goes out from now on, the way it leaves. Only the placeholders are still open.
 * The words of what goes off are kept, so they are not among the changes.
 */
function changesOf(before:Config|null,after:Config,settings:OperatingSettings,view:BusinessView):AssistantChange[]{
  const {name,phone,email}=settings,canReply=canReplyTo(view.messaging()?.sender().sms??null),own=(value:string)=>value.replaceAll('{{tenantName}}',name);
  const switches=[...new Set([after,before].flatMap(config=>switchedOn(config).map(item=>item.name)))],texts=TEXTS.filter(text=>inUse(after,text));
  const rows=(config:Config|null):Description=>[
    ['Language',config&&languageName(config.locale)],
    ...switches.map(item=>[item[0]!.toUpperCase()+item.slice(1),switchedOn(config).some(active=>active.name===item)?'on':'off'] as const),
    ...texts.map(text=>{
      const words=inUse(config,text)?savedWords(config,text):null,{channel}=text;
      return [text.name,words&&(channel==='email'?'Subject: '+own(words.subject??name)+'\n\n':'')+finishedText({
        channel,business:{name,phone,email},language:languageOf(config!.locale),text:own(words.body),reference:'{{bookingReference}}',canReply})] as const;
    }),
  ];
  return describeChanges(rows(before),rows(after));
}
/** The finished message for a customer with a long name and a high price. */
function sampleOf(config:Config,{rule,channel}:Text,settings:OperatingSettings,view:BusinessView){
  const total={amount:1234567,currency:settings.currency},none={...total,amount:0},start='2030-09-25T15:30:00.000Z';
  return automaticMessage({
    tenantId:settings.tenantId,business:settings,config,automatic:rule==='confirmation'?rule:'reminder:sample',channel,bookingId:settings.tenantId,
    reference:'LMN-W0123456789AB',state:'confirmed',start,end:start,pricing:{lines:[],subtotal:total,tax:none,deposit:none,total},serviceName:'',
    customer:{name:'Alexandra Fernandez-Rodriguez',email:'alexandra.fernandez@example.com',phone:'+1 305 555 0100'},
  },{sender:view.messaging()?.sender()??{email:null,sms:null},smsAllowed:()=>true});
}
/** A projection does not know its business. Nobody reads these two from settings that exist only as a proposal. */
const UNKNOWN={tenantId:'00000000-0000-0000-0000-000000000000',timezone:'UTC'};

type Facts={language:string|null;changes:AssistantChange[]};
const setAutomatic=defineKind<SetAutomatic,Facts>({
  kind:'messages.automatic',area:'messages',object:'automatic_messages',command:SetAutomatic,
  writes:()=>['automatic_messages'],reads:()=>['contact'],
  // The rows of the card are exactly what it replaces. The language belongs to them, because the words were written for it.
  async facts(view,command){
    const settings=await view.settings(),config=(await view.notifications())?.config??null;
    return {language:config?.locale??null,changes:changesOf(config,merged(config,command,settings),settings,view)};
  },
  show:async(_command,facts,view)=>
    ({target:{id:facts.language&&(await view.settings()).tenantId,name:'Automatic messages'},changes:facts.changes}),
  async refusal(view,command){
    const settings=await view.settings(),before=(await view.notifications())?.config??null,after=merged(before,command,settings);
    const idle=TEXTS.find(text=>!inUse(after,text)&&command.texts?.some(isFor(text)));
    if(idle)return 'Nobody gets '+the(idle.name)+', because it is switched off. Switch it on in the same proposal to give it other words.';
    if(!before&&!switchedOn(after).length)
      return 'Nothing goes out by itself yet, so there is nothing to change. Switch on a confirmation or a reminder in the same proposal.';
    const had=switchedOn(before).map(item=>item.name);
    for(const {name,channel} of switchedOn(after)){
      const problem=had.includes(name)?null:channelProblem(view,settings,channel);
      if(problem)return problem;
    }
    if(after.reminders.length>10)return 'There can be at most 10 reminders. Switch one off first.';
    const problem=StrictNotificationPlannerConfig.safeParse(after).error?.issues[0];
    if(problem)return 'These settings cannot be saved. '+problem.path.concat(problem.message).join(' ')+'.';
    for(const text of TEXTS){
      if(text.channel!=='sms'||!inUse(after,text)||inUse(before,text)&&same(savedWords(before,text),savedWords(after,text)))continue;
      const over=sampleOf(after,text,settings,view).message.body.length-ASSISTANT_LIMITS.smsBody;
      if(over>0)return 'The words of '+the(text.name)+' are '+over+' characters too long, together with what is added to them. Shorten them.';
    }
    return changesOf(before,after,settings,view).length?null:'The automatic messages are already set exactly like this.';
  },
  project:{notifications:(value,command)=>({schemaVersion:1 as const,tenantId:value?.tenantId??UNKNOWN.tenantId,revision:(value?.revision??0)+1,
    config:merged(value?.config??null,command,value?.config??UNKNOWN)})},
  async apply({port,view,command}){
    const settings=await view.settings(),current=await view.notifications();
    const saved=await port.notifications!.save({expectedRevision:current?.revision??0,config:merged(current?.config??null,command,settings)});
    const active=switchedOn(saved.config),test=active.some(item=>view.messaging()?.status()[item.channel]==='simulated');
    return {object:{type:'automatic_messages',id:settings.tenantId,name:'Automatic messages'},
      lines:[active.length?'Goes out by itself now: '+list(active.map(item=>item.name))+'.':'Nothing goes out by itself any more.',
        ...(test?['This is a test connection, so nothing really leaves.']:[])]};
  },
});

// ---- Changing them -----------------------------------------------------------------

/** The database does not open settings that were saved for another time zone, not even to change them. */
async function savedSettings(view:BusinessView):Promise<Config|null>{
  try{return (await view.notifications())?.config??null;}
  catch(error){
    if((error as {code?:unknown}).code!=='NOT_AVAILABLE')throw error;
    throw new CannotPropose('The settings for automatic messages cannot be opened, because the time zone of the business was changed after they had been '+
      'saved. Whatever is switched on still goes out. They open again once the business has its old time zone back. Otherwise Booking Lumin support has to help.');
  }
}
const PARTS=['subject','body'] as const;
/** What a text says when it is switched on: the owner's own words, and ready ones in the language of the settings for the rest. */
function wordsFor(config:Config|null,text:Text,language:Language|undefined):{words:Partial<Words>;own:(keyof Words)[]}{
  const saved=savedWords(config,text),fresh:Partial<Words>=language?readyWords(language,text):{};
  if(!saved)return {words:fresh,own:[]};
  const kept=PARTS.filter(part=>saved[part]!==undefined),own=kept.filter(part=>!LANGUAGES.some(other=>readyWords(other,text)[part]===saved[part]));
  return {own,words:{...saved,...Object.fromEntries(kept.filter(part=>!own.includes(part)&&fresh[part]).map(part=>[part,fresh[part]]))}};
}
/** What automatic messages can say. They know neither the service nor the place. The Portal also takes bookingState, which is always the English "confirmed". */
const AUTOMATIC_PLACEHOLDERS=['customerName','bookingReference','slotDate','slotTime','slotStart','slotEnd','total','customerEmail','customerPhone','tenantName'];
function wordsFrom(value:string,field:string,line:boolean):string{
  const words=visibleText(value).trim().replace(FILL,'{{$1}}'),max=line?200:4000;
  const unknown=[...words.matchAll(/\{\{([A-Za-z]+)\}\}/g)].map(match=>match[1]!).filter(name=>!AUTOMATIC_PLACEHOLDERS.includes(name));
  const problem=!words?'is empty. Leave it out to keep the words there are.'
    :unknown.length?'contains '+braced([...new Set(unknown)])+', which automatic messages do not know. They have no name of the service and no place. '+
      'Use only '+braced(AUTOMATIC_PLACEHOLDERS)+'.'
    :/[{}]/.test(words.replace(/\{\{[A-Za-z]+\}\}/g,''))?'has curly brackets that are no placeholder. Write placeholders exactly like {{customerName}}.'
    :/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(words)||line&&/[\n\t]/.test(words)?'contains line breaks or characters that are not possible there.'
    :words.length>max?'is longer than '+max+' characters.':null;
  if(problem)throw new CannotPropose(field+' '+problem);
  return words;
}
/** Everything the owner has saved to be sent, and the contacts in it. */
const allWords=(config:Config|null)=>(config?.templates??[]).flatMap(({subject,body})=>[subject??'',body]).join('\n');
const savedContacts=(config:Config|null)=>Object.values(contactsIn(allWords(config))).flat() as string[];
/**
 * Every customer gets automatic words, so they hold no details of one person. Contacts follow the rule for single
 * messages, and those in the saved words have been approved before. Returns the others that the owner typed.
 */
async function contactsForAll(context:ToolContext,config:Config|null,written:readonly string[]):Promise<string[]>{
  const {bookings}=context.port.operations?await context.planned.operations():{bookings:[]},{name}=await context.planned.settings(),known=savedContacts(config);
  const words=written.join('\n'),isNamed=namesCustomer(written,name,context.ownerText),somebody=bookings.find(({reference,customer})=>words.includes(reference)||isNamed(customer.name));
  if(somebody)throw new CannotPropose('Every customer gets these words, so they cannot name the customer or the number of '+somebody.reference+
    '. Write {{customerName}} and {{bookingReference}} instead. '+SIGNATURE);
  return (await ownContactsOnly({...context,ownerText:context.ownerText+'\n'+allWords(config)},words.replace(FILL,' '))).filter(contact=>!known.includes(contact));
}

const MINUTES={minute:1,hour:60,day:1440,week:10080};
const minutesOf=(time:string)=>[...time.matchAll(/(\d+) (minute|hour|day|week)/g)]
  .reduce((sum,[,count,unit])=>sum+Number(count)*MINUTES[unit as keyof typeof MINUTES],0);
const onOff=z.enum(['on','off']).optional();
type Switch={email?:'on'|'off'|undefined;sms?:'on'|'off'|undefined};

const TIME=/^\d{1,6} (?:minute|hour|day|week)s?(?: \d{1,6} (?:minute|hour|day|week)s?)*$/;
const AutomaticInput=z.strictObject({
  confirmation_email:onOff.describe('The confirmation by email.'),
  confirmation_sms:onOff.describe('The same as a text message.'),
  reminders:z.array(z.strictObject({
    before:z.string().regex(TIME,'Write the time like 1 day, 2 hours or 1 day 12 hours.')
      .describe('How long before the booking starts, e.g. "1 day" or "2 hours".'),
    email:onOff.describe('The reminder by email.'),sms:onOff.describe('The reminder as a text message.'),
  })).min(1).max(10).optional()
    .describe('Reminders to add, change or switch off, each named by its time. The others stay. One without any channel is removed.'),
  confirmation_email_subject:z.string().optional().describe('Subject of the confirmation email, up to 200 characters.'),
  confirmation_email_text:z.string().optional().describe('The whole confirmation email. Left out, the saved or the ready words are used.'),
  confirmation_sms_text:z.string().optional().describe('The whole confirmation as a text message, best under 300 characters.'),
  reminder_email_subject:z.string().optional().describe('Subject of every reminder by email.'),
  reminder_email_text:z.string().optional()
    .describe('The whole email for every reminder. Do not write "tomorrow", because reminders at other times use it as well.'),
  reminder_sms_text:z.string().optional().describe('The whole text message for every reminder.'),
  language:z.enum(LANGUAGES).optional()
    .describe('Language of all automatic messages, also of dates and added words. Needed when you write words. Left out, it stays, at first that of the business.'),
});
type AutomaticInput=z.output<typeof AutomaticInput>;

/** What was asked for as a command, without anything that is so already, and the words the model wrote for it. */
function commandFrom(input:AutomaticInput,config:Config|null,settings:OperatingSettings):{command:SetAutomatic;written:string[];moved:boolean}{
  const wanted=input.language??(config?null:languageOf(settings.locale)),moved=!!config&&!!wanted&&wanted!==codeOf(config.locale);
  const locale=config&&!moved?config.locale:localeFor(wanted!,settings);
  const asked={confirmation:[{email:input.confirmation_email,sms:input.confirmation_sms}],reminder:input.reminders??[]};
  const flips=(change:Switch,channels:readonly Channel[]):{email?:boolean;sms?:boolean}=>Object.fromEntries(CHANNELS
    .filter(channel=>change[channel]&&channels.includes(channel)!==(change[channel]==='on')).map(channel=>[channel,change[channel]==='on']));
  const confirmed=flips(asked.confirmation[0]!,confirming(config)),known=remindersOf(config);
  const reminders=asked.reminder.map(({before,...change})=>{
    const minutes=minutesOf(before),time=durationLabel(minutes),old=known.find(item=>item.minutes===minutes);
    if(minutes<1||minutes>525600)throw new CannotPropose('A reminder can go out between 1 minute and 365 days before the booking starts.');
    if(!old&&!change.email&&!change.sms)throw new CannotPropose('Say whether the reminder '+time+' before goes out by email, by sms or both.');
    if(!old&&change.email!=='on'&&change.sms!=='on')throw new CannotPropose('There is no reminder '+time+' before. '+
      (known.length?'These exist: '+list(known.map(item=>durationLabel(item.minutes)))+'.':'No reminder is switched on.'));
    return {minutes,...flips(change,old?.channels??[])};
  });
  if(new Set(reminders.map(item=>item.minutes)).size<reminders.length)throw new CannotPropose('One reminder is named twice.');
  const flipped=reminders.filter(item=>Object.keys(item).length>1);
  const command:SetAutomatic={...(locale===config?.locale?{}:{locale}),
    ...(Object.keys(confirmed).length?{confirmation:confirmed}:{}),...(flipped.length?{reminders:flipped}:{})};

  const plan=merged(config,command,settings),texts:NonNullable<SetAutomatic['texts']>=[],written:string[]=[],missing:string[]=[];
  for(const text of TEXTS){
    const given:Partial<Words>=Object.fromEntries(PARTS.flatMap(part=>{
      const field=text[part],value=field&&input[field];
      return field&&typeof value==='string'?[[part,wordsFrom(value,field,part==='subject')]]:[];
    }));
    written.push(...Object.values(given));
    const involved=inUse(plan,text)&&(moved||asked[text.rule].some(change=>change[text.channel]==='on'));
    if(!involved&&!Object.keys(given).length)continue;
    // Ready words follow the language. The owner's own words cannot be translated here.
    const {own,words}=wordsFor(config,text,readyIn(locale)),next={...words,...given},saved=savedWords(config,text);
    for(const part of PARTS)if(text[part]&&given[part]===undefined&&(moved&&own.includes(part)||!saved&&!words[part]))missing.push(text[part]!);
    const change=PARTS.filter(part=>next[part]!==undefined&&saved?.[part]!==next[part]).map(part=>[part,next[part]]);
    if(change.length)texts.push({rule:text.rule,channel:text.channel,...Object.fromEntries(change)});
  }
  // In a language without ready words there is nothing to choose from.
  if(written.length&&!input.language&&readyIn(locale))throw new CannotPropose('language is missing. Give the one you wrote in, because dates and the words that are added follow it.');
  if(missing.length)throw new CannotPropose('Write '+list(missing)+' in '+languageName(codeOf(locale))+' as well. '+
    (moved?'The saved words are the owner\'s own and in another language.':'There are no ready words in this language.'));
  return {command:texts.length?{...command,texts}:command,written,moved};
}

/** When a booking was confirmed. The database counts from the same moment. */
const confirmedAt=(booking:OperationBooking)=>
  Date.parse(booking.history.filter(item=>item.action==='confirmed').at(-1)?.at??'1970-01-01T00:00:00Z');
/** When a booking was to begin at an earlier moment, before it was moved. */
const startWhen=(booking:OperationBooking,at:string)=>booking.history.find(item=>item.previous&&Date.parse(item.at)>Date.parse(at))?.previous?.start??booking.start;
/** When a reminder goes out for a booking, by the rule of `lumin.due_automatic_messages`: the booking came before that, and it is at most two hours late. */
export function reminderAt(booking:OperationBooking,minutes:number,now:number):number|null{
  const at=Date.parse(booking.start)-minutes*60000;
  return confirmedAt(booking)<at&&now<at+Math.min(120,minutes)*60000?at:null;
}

/** Only website bookings get automatic messages. Why this business can never have one, for its owner, or null. */
async function neverBooked(view:BusinessView):Promise<string|null>{
  if(!view.has('inventory'))return null;
  const never=await neverOnWebsite(view),modes=inventoryModes((await view.inventory()).businessType).filter(mode=>mode!=='RESERVATION_GROUP');
  return modes.every(mode=>never({mode}))?never({mode:modes[0]!}):null;
}
/** Whether customers have to find the business. Cleaners and removers come to them, and so do some detailers. */
async function isVisited(view:BusinessView):Promise<boolean>{
  if(!view.has('inventory'))return false;
  const {businessType:type,services}=await view.inventory();
  return type!=='HOUSEKEEPING'&&type!=='JUNK_REMOVAL'&&
    (type!=='AUTO_DETAILING'||services.some(({active,detailing})=>active&&detailing?.serviceMode!=='Mobile'));
}

interface Change {before:Config|null;after:Config;on:readonly Active[];off:readonly Active[];texts:readonly Text[];moved:boolean}
/** What customers notice, in words for the owner, and whether anything leaves as soon as it is approved. */
async function effectsOf({before,after,on,off,texts,moved}:Change,bookings:readonly OperationBooking[],context:ToolContext):Promise<{effects:string[];leaves:boolean}>{
  const view=context.planned,never=await neverBooked(view);
  if(never)return {leaves:false,effects:['Nobody gets these messages for now, because they only go out for bookings made on your website. '+never]};
  const zone=(await view.settings()).timezone,now=context.now.getTime(),effects:string[]=[],coming=bookings.filter(booking=>Date.parse(booking.start)>now);
  const confirmations=on.filter(item=>item.rule==='confirmation').map(item=>item.channel),times=[...new Set(on.flatMap(item=>item.minutes??[]))];
  const port=context.port.messages,sent=on.length?await port?.list({limit:LATEST})??[]:[],about=(booking:OperationBooking,rule:Rule)=>sent.filter(message=>message.bookingId===booking.id&&message.automatic===rule);
  /**
   * What the database does not write again: a confirmation that left or still can, and anything for the same start, whatever
   * became of it. The record does not say which reminder somebody has had, so there only what came since this one was due counts.
   */
  const isDone=(booking:OperationBooking,{rule,channel}:Text,since=0)=>about(booking,rule).some(({channel:by,status,createdAt})=>by===channel&&Date.parse(createdAt)>=since&&
    (rule==='confirmation'&&OUTCOME[status]!=='not_sent'||startWhen(booking,createdAt)===booking.start));
  /** Those who get it, by the same rules as a message to chosen people. */
  const reached=async(channel:Channel,list:readonly OperationBooking[])=>{
    const to=({customer}:OperationBooking)=>addressOf(customer,channel)?.toLowerCase()??'',able=list.filter(booking=>to(booking)&&(channel==='email'||port?.smsAllowed(to(booking))));
    const stopped=new Set((able.length?await port?.suppressed(channel,[...new Set(able.map(to))])??[]:[]).map(address=>address.toLowerCase()));
    return able.filter(booking=>!stopped.has(to(booking)));
  };
  const fresh:OperationBooking[]=[],due:OperationBooking[]=[];
  for(const item of on){
    const {minutes,channel}=item;
    if(minutes===null)fresh.push(...await reached(channel,coming.filter(booking=>confirmedAt(booking)>now-6*HOUR&&!isDone(booking,item))));
    else due.push(...await reached(channel,coming.filter(booking=>{const at=reminderAt(booking,minutes,now);return at!==null&&at<=now&&!isDone(booking,item,at);})));
  }
  /** With their names, because an owner thinks of people. */
  const whose=whoseBooking(context),named=(list:readonly OperationBooking[])=>namedBookings(list,zone,whose);
  const atOnce=(list:readonly OperationBooking[])=>'At the moment that is '+counted(list.length,'message')+', for '+named([...new Set(list)])+'. Nobody gets the same one twice.';
  if(confirmations.length)effects.push('Everybody who books on your website gets a confirmation '+byAll(confirmations)+' right away, without your approval each time.',
    fresh.length?'Bookings from the last six hours get it as soon as you approve, older ones do not. '+atOnce(fresh)
      :'The first one goes out with the next booking. The bookings you have now are not confirmed afterwards.');
  if(times.length){
    const ahead=times.flatMap(minutes=>coming.flatMap(booking=>{const at=reminderAt(booking,minutes,now);return at!==null&&at>now?[{booking,at,minutes}]:[];})).sort((a,b)=>a.at-b.at);
    let next:typeof ahead[number]|undefined;
    for(const item of due.length?[]:ahead){
      for(const {minutes,channel} of on)if(minutes===item.minutes&&(await reached(channel,[item.booking])).length)next=item;
      if(next)break;
    }
    // Whoever is too late for this one can still get another that stays on.
    const all=remindersOf(after),none=new Set(coming.filter(booking=>all.every(({minutes})=>reminderAt(booking,minutes,now)===null)&&about(booking,'reminder').every(({status})=>OUTCOME[status]==='not_sent')));
    const late=times.map(minutes=>({minutes,without:coming.filter(booking=>reminderAt(booking,minutes,now)===null&&!none.has(booking))})).filter(({without})=>without.length);
    effects.push('Everybody with a website booking gets '+(times.length>1?'reminders ':'a reminder ')+list(times.map(minutes=>durationLabel(minutes)+' before'))+' it starts'+
      (none.size||late.length||!due.length&&!next?'':', also those who have booked already')+'. Whoever books too late for one does not get it.');
    if(due.length)effects.push('What is due goes out as soon as you approve. '+atOnce(due));
    else if(next){
      const name=whose(next.booking);
      effects.push('The first reminder is due '+instantLabel(next.at,zone)+', for the booking'+(name?' of '+name:'')+' on '+instantLabel(next.booking.start,zone)+' ('+next.booking.reference+').');
    }else if(!none.size&&!late.length)effects.push('None of the bookings you have now gets one, so the first reminder goes out for a later booking.');
    if(none.size)effects.push('Too late for any reminder: '+named([...none])+'.');
    effects.push(...late.map(({minutes,without})=>'Too late for the reminder '+durationLabel(minutes)+' before: '+named(without)+'.'));
  }
  if(off.length)effects.push('Customers no longer get this: '+list(off.map(item=>item.name))+'. The words are kept in case you switch it on again.');
  if(texts.some(text=>inUse(before,text)))
    effects.push('The new words are used from the next message on. Messages that have left stay as they are.');
  if(remindersOf(after).length>1&&(times.length||texts.some(text=>text.rule==='reminder')))
    effects.push('All reminders have the same words, so the words have to fit every time.');
  // The ready words do not know the place. The owner's own ones may name it.
  if(TEXTS.some(text=>[...on,...texts].some(isFor(text))&&!wordsFor(after,text,undefined).own.includes('body'))&&await isVisited(view))
    effects.push('The words do not say where to go. If all your customers come to the same place, have it written into the text.');
  if(on.some(item=>item.channel==='sms'))
    effects.push('A text only reaches customers who gave a phone number with its country code, such as +1 305 555 0100, and not in every country.');
  if(moved&&!on.length&&!texts.length)effects.push('Dates and the words that are added are in '+languageName(after.locale)+' from now on.');
  if(on.length||texts.length)effects.push('The words in double brackets are filled in for each customer, for example {{customerName}}.');
  const status=view.messaging()?.status();
  if([...on,...texts].some(({channel})=>status?.[channel]==='simulated'))
    effects.push('This is a test connection: messages are recorded, but nothing really leaves.');
  return {effects,leaves:fresh.length+due.length>0};
}

async function proposeAutomatic(input:AutomaticInput,context:ToolContext):Promise<ToolOutcome>{
  const view=context.planned,settings=await view.settings(),config=await savedSettings(view);
  const {command,written,moved}=commandFrom(input,config,settings),after=merged(config,command,settings),{texts=[]}=command;
  const typed=written.length?await contactsForAll(context,config,written):[];
  const flipped=(on:boolean)=>[...CHANNELS.filter(channel=>command.confirmation?.[channel]===on).map(confirmation),
    ...(command.reminders??[]).flatMap(item=>CHANNELS.filter(channel=>item[channel]===on).map(channel=>reminder(channel,item.minutes)))];
  const on=flipped(true),off=flipped(false),bookings=on.length?await openBookings(view):[];
  const {effects,leaves}=await effectsOf({before:config,after,on,off,texts,moved},bookings,context);

  // Where dates cannot be written in a language, they come out in another one.
  const dates=resolveContextLocale({booking:{}} as NotificationContext,after);
  const some=(items:readonly Active[])=>items.length===1?'the '+items[0]!.name:list([...new Set(items.map(item=>item.rule+'s'))]);
  return {kind:'proposal',draft:{
    area:'messages',risk:leaves?'high':'medium',steps:[{kind:'messages.automatic',command:command as Json}],
    title:on.length&&!off.length?'Switch on '+some(on):off.length&&!on.length?'Switch off '+some(off)
      :on.length||!texts.length||moved?'Change the automatic messages'
      :'New words for '+list(TEXTS.filter(text=>texts.some(isFor(text))).map(text=>the(text.name))),
    // An empty change is refused when it is prepared.
    consequences:effects.length?effects:['Nothing changes for your customers.'],
    warnings:[
      ...(typed.length?['In the words, but not in your business details: '+typed.join(', ')+'. You typed '+(typed.length>1?'them':'it')+' yourself.']:[]),...paidBackWarning(written.join('\n')),
      ...CHANNELS.filter(channel=>texts.some(text=>text.channel===channel)&&!on.some(item=>item.channel===channel))
        .flatMap(channel=>channelProblem(view,settings,channel)??[]),
      // Without a number no text leaves, but an email does.
      ...([...on,...texts].some(text=>text.channel==='email'&&Object.values(savedWords(after,text)??{}).some(words=>words.includes('{{customerPhone}}')))
        ?['Customers who gave no phone number see a gap in the words where {{customerPhone}} stands.']:[]),
      ...((on.length||texts.length)&&codeOf(dates)!==codeOf(after.locale)?['Dates in these messages appear in '+languageName(codeOf(dates))+
        ', because Booking Lumin cannot write them in '+languageName(codeOf(after.locale))+' yet.']:[]),
      ...(!config&&!settings.timezoneLocked?['Check the time zone of the business first. It is '+settings.timezone+
        '. If it has to change later, ask the assistant for it. After a change in the Portal these settings can no longer be opened.']:[]),
    ],
    evidence:[await savedSettings(context.business)?'Your saved message settings':'No message settings were saved before',
      ...(bookings.length?[counted(bookings.length,'upcoming booking')]:[])],
  }};
}

// ---- Writing to customers -------------------------------------------------------------

const MAX=ASSISTANT_LIMITS.recipientsPerMessage;
const MessageInput=z.strictObject({
  channel:z.enum(['email','sms']).describe('sms is a text message to a mobile phone.'),
  subject:z.string().optional().describe('Subject of an email. Not for sms.'),
  text:z.string().optional().describe('The words, written once for everybody. {{customerName}} becomes the full name, e.g. Maria Lopez. '+
    'Write {{slotDate}} instead of today or tomorrow, because the card can be approved later. It and {{slotTime}} are the start; write the end of a rental yourself.'),
  language:z.enum(LANGUAGES).optional().describe('The language you write in. Dates and added words follow it. Needed with text.'),
  booking_ids:z.array(id).min(1).max(MAX).optional().describe('The customers of these bookings, ids from list_bookings.'),
  enquiry_ids:z.array(id).min(1).max(MAX).optional().describe('The people behind these enquiries, ids from list_enquiries.'),
  bookings_on:z.strictObject({
    date:CalendarDate.describe('The day, e.g. 2026-12-25.'),service_id:id.optional().describe('Only bookings of this service.'),
  }).optional().describe('Everybody with a confirmed booking that starts on this day. The server finds them and the result names them, so never list them yourself.'),
  confirmation_for:z.array(id).min(1).max(MAX).optional()
    .describe('Send the confirmation of these bookings again. The server has the words, so leave out subject and text.'),
  group:z.number().int().min(1).max(999).optional().describe('For more than '+MAX+' bookings on that day: 1 for the earliest, then 2 and so on.'),
});
type MessageInput=z.output<typeof MessageInput>;
/** Who gets a message, and what the card has to say about the choice. */
interface Audience {
  bookingIds?:string[];leadIds?:string[];subject?:string;text?:string;language?:Language;
  title(message:Pick<ComposedMessage,'count'|'people'|'first'>):string;evidence:string[];consequences?:string[];warnings?:string[];next?:string;
}

/** Everybody of one day. The groups are cut before anybody is left out, so that nobody falls between two of them while visits end. */
async function bookingsOn({channel,group,bookings_on}:MessageInput,view:BusinessView,settings:OperatingSettings,now:number):Promise<Audience>{
  const {date,service_id:serviceId}=bookings_on!,{bookings,services}=await view.operations(),service=services.find(item=>item.id===serviceId);
  if(serviceId&&!service)throw new CannotPropose('There is no service with this id. Look it up with get_catalog.');
  const day=dateLabel(date),what=service?'"'+service.name+'"':'a booking',over=(booking:OperationBooking)=>Date.parse(booking.end)<=now;
  const all=bookings.filter(booking=>localDate(booking.start,settings.timezone)===date&&(!service||booking.serviceId===service.id));
  const inOrder=(list:readonly OperationBooking[])=>[...list].sort((a,b)=>Date.parse(a.start)-Date.parse(b.start)||a.id.localeCompare(b.id));
  const confirmed=inOrder(all.filter(booking=>booking.state==='confirmed'));
  if(!confirmed.length)throw new CannotPropose('No confirmed booking'+(service?' of '+what:'')+' starts on '+day+'.'+
    (all.length?' Completed or cancelled ones of that day: '+all.length+'. Choose them with booking_ids if you mean them.':''));
  // All bookings of one person stand in one group, as far as it holds them. Otherwise the same words would come from each.
  const who=(booking:OperationBooking)=>addressOf(booking.customer,channel)?.toLowerCase()??booking.id,byPerson=new Map<string,OperationBooking[]>(),groups:OperationBooking[][]=[];
  for(const booking of confirmed){const key=who(booking);byPerson.set(key,[...byPerson.get(key)??[],booking]);}
  for(const all of byPerson.values())for(let n=0;n<all.length;n+=MAX){
    const part=all.slice(n,n+MAX);
    if(groups.length&&groups.at(-1)!.length+part.length<=MAX)groups.at(-1)!.push(...part);else groups.push(part);
  }
  // "We are running late" is of no use to somebody whose appointment is over. On a past day everybody is meant.
  const open=confirmed.every(over)?groups:groups.map(part=>part.filter(booking=>!over(booking)));
  const number=group??open.findIndex(part=>part.length)+1,chosen=open[number-1]&&inOrder(open[number-1]!);
  if(!chosen)throw new CannotPropose('There is no group '+number+'. '+counted(confirmed.length,'booking')+' of that day make '+counted(groups.length,'group')+'.');
  if(!chosen.length)throw new CannotPropose('All bookings of group '+number+' are over already. Go on with the next group.');
  const several=groups.length>1,others=groups.map((_,n)=>String(n+1)).filter(n=>n!==String(number)),left=groups[number-1]!.length-chosen.length;
  const earlier=new Set(open.slice(0,number-1).flat().map(who)),again=[...new Set(chosen.filter(booking=>earlier.has(who(booking))).map(booking=>booking.customer.name))];
  return {
    bookingIds:chosen.map(booking=>booking.id),
    title:message=>(channel==='email'?'Email':'Text')+' to '+people(message.people)+' with '+what+' on '+day+(several?', group '+number+' of '+groups.length:''),
    evidence:[counted(confirmed.length,'confirmed booking')+' on '+day+(service?' for '+what:''),
      ...(several?['Group '+number+': from '+instantLabel(chosen[0]!.start,settings.timezone)+' to '+instantLabel(chosen.at(-1)!.start,settings.timezone)]:[])],
    ...(several?{consequences:['This reaches only group '+number+' of '+groups.length+'. Every group needs its own approval.'],
      next:'The '+confirmed.length+' bookings of this day make '+groups.length+' groups of up to '+MAX+', in the order of their start. This is group '+number+
        '. Every other group needs its own proposal: the same once more with group '+list(others)+'.'}:{}),
    warnings:[...(left?['Not included, because they are already over: '+counted(left,'booking')+'.']:[]),
      ...(again.length?[list(again)+' also '+(again.length>1?'get':'gets')+' a message with an earlier group, because one group holds only '+MAX+' bookings.']:[])],
  };
}

/** The confirmation once more: in the owner's saved words, or in ready ones when there are none in this language. */
async function confirmationAgain(input:MessageInput,view:BusinessView,settings:OperatingSettings):Promise<Audience>{
  const {channel,language}=input,{bookings}=await view.operations(),inventory=await placesIn(view),text={rule:'confirmation' as const,channel};
  if(input.subject||input.text)
    throw new CannotPropose('The server has the words of the confirmation. Leave out subject and text, or use booking_ids to write something yourself.');
  const wanted=[...new Set(input.confirmation_for)].map(bookingId=>bookings.find(booking=>booking.id===bookingId)??
    (()=>{throw new CannotPropose('There is no booking with the id '+bookingId+'. Look it up first.');})());
  const unfit=wanted.find(booking=>booking.state!=='confirmed');
  if(unfit)throw new CannotPropose(unfit.reference+' is '+unfit.state+', so there is nothing to confirm.');
  const config=view.has('notifications')?await savedSettings(view):null,saved=savedWords(config,text);
  const audience=(chosen:readonly OperationBooking[],spoken:Language,words:Words,source:string):Audience=>({
    bookingIds:chosen.map(booking=>booking.id),text:words.body,...(words.subject===undefined?{}:{subject:words.subject}),language:spoken,evidence:[source],
    title:({count,first})=>'Send '+(count===1?'the confirmation of '+first.reference:count+' confirmations')+' again by '+BY[channel],
  });
  if(config&&saved&&(!language||language===codeOf(config.locale))){
    // Automatic messages know a few more details than single ones. Some are the same for everybody, the others only fit one person.
    const spoken=languageOf(config.locale),one=wanted.length===1?wanted[0]!:null;
    const end=one&&bookingPerson({...one,start:one.end},settings,inventory).values(spoken);
    const details:Record<string,string>={tenantName:settings.name,bookingState:'confirmed',slotStart:'{{slotDate}}, {{slotTime}}',
      ...(one&&end?{slotEnd:end.slotDate+', '+end.slotTime,customerEmail:one.customer.email,customerPhone:one.customer.phone??''}:{})};
    const known=(value:string)=>value.replace(/\{\{([A-Za-z]+)\}\}/g,(whole,name:string)=>details[name]??whole);
    const words:Words={body:known(saved.body),...(channel==='email'?{subject:known(saved.subject??settings.name)}:{})};
    const personal=['slotEnd','customerEmail','customerPhone'].filter(name=>(words.subject+words.body).includes('{{'+name+'}}'));
    if(personal.length)throw new CannotPropose('The saved confirmation contains '+braced(personal)+
      ', which is different for every customer. Send it for one booking at a time.');
    return audience(wanted,spoken,words,'Your saved confirmation');
  }
  // Everybody in one proposal gets the same words, so those with a place come first and the others get their own proposal.
  const placed=wanted.filter(booking=>bookingPerson(booking,settings,inventory).place),chosen=placed.length?placed:wanted,rest=wanted.filter(booking=>!chosen.includes(booking));
  const spoken=language??languageOf(config?.locale??settings.locale),words=readyWords(spoken,text,{service:true,place:placed.length>0});
  return {...audience(chosen,spoken,words,'The ready confirmation of Booking Lumin in '+languageName(spoken)),...(rest.length?{
    warnings:['Not included: '+rest.map(booking=>booking.customer.name+' ('+booking.reference+')').join(', ')+'. Without a place the confirmation reads differently, so it needs its own card.'],
    next:'Propose the confirmation separately for '+rest.map(booking=>booking.id).join(', ')+'.'}:{})};
}

async function proposeMessage(input:MessageInput,context:ToolContext):Promise<ToolOutcome>{
  const {channel,booking_ids:bookingIds,enquiry_ids:leadIds}=input,label=channel==='email'?'Email':'Text';
  const view=context.planned,settings=await view.settings();
  if([bookingIds,leadIds,input.bookings_on,input.confirmation_for].filter(Boolean).length!==1)
    throw new CannotPropose('Choose exactly one audience: booking_ids, enquiry_ids, bookings_on or confirmation_for.');
  if(input.group&&!input.bookings_on)throw new CannotPropose('group belongs to bookings_on. Leave it out.');
  if(input.text&&!input.language&&!input.confirmation_for)throw new CannotPropose('language is missing. Give the one you wrote in, because dates and the words that are added follow it.');
  const unanswered=!!leadIds&&(await view.operations()).leads.some(lead=>leadIds.includes(lead.id)&&lead.state==='NEW'),their=' about their '+(bookingIds?'bookings':'enquiries');
  const title:Audience['title']=({count,people:several,first})=>count===1?label+' to '+first.name+' about '+(first.reference??'an enquiry')
    :several===1?counted(count,label.toLowerCase())+' to '+first.name+their:label+' to '+people(several)+their;
  const audience:Audience=input.bookings_on?await bookingsOn(input,view,settings,context.now.getTime())
    :input.confirmation_for?await confirmationAgain(input,view,settings)
    :{bookingIds,leadIds,evidence:[],title,
      ...(unanswered?{next:'An enquiry stays new until it is marked as contacted. Offer that with propose_enquiry_action.'}:{})};
  // The owner has typed or approved the saved words before, so a link in them may stay.
  const ownerText=input.confirmation_for?[context.ownerText,audience.subject,audience.text].join('\n'):context.ownerText;
  const message=await composeMessages({...context,ownerText},{
    channel,language:audience.language??input.language,subject:audience.subject??input.subject,text:audience.text??input.text??'',
    bookingIds:audience.bookingIds,leadIds:audience.leadIds,
  });
  return {kind:'proposal',...(audience.next?{next:audience.next}:{}),draft:{
    area:'messages',risk:'high',steps:[message.step],expiresAt:message.expiresAt,
    title:audience.title(message),
    consequences:[...message.consequences,...audience.consequences??[],channel==='email'?'Answers go to '+settings.email+', not into Booking Lumin.'
      :'Nobody reads answers to a text, so it asks people to call '+settings.phone+'.'],
    warnings:[...audience.warnings??[],...message.warnings],evidence:[...audience.evidence,people(message.people)+(message.people===1?' gets it':' get it')],
  }};
}

// ---- Looking things up -------------------------------------------------------------------

/** How many messages one look-up goes through at most. */
const LATEST=200;
const OUTCOME:Record<OutboundMessageStatus,'sent'|'on_its_way'|'not_sent'|'unclear'>={
  queued:'on_its_way',sending:'on_its_way',sent:'sent',failed:'not_sent',expired:'not_sent',cancelled:'not_sent',unconfirmed:'unclear',
};
/** Whether this is an address or a number of this customer, however it is written. */
function isContactOf({email,phone}:{email:string;phone:string|null},contact:string):boolean{
  if(contact.includes('@'))return email.toLowerCase()===contact.toLowerCase();
  const [theirs,found]=[phone??'',contact].map(number=>digitsOf(number).replace(/^0+/,'')) as [string,string];
  return theirs.length>6&&(theirs.endsWith(found)||found.endsWith(theirs));
}
const CONNECTION={
  connected:'connected',simulated:'only a test connection: messages are recorded, nothing really leaves',not_connected:'not connected: nothing can be sent',
};

export const messages:AreaModule={
  kinds:[sendMessages,setAutomatic],
  tools:[
    defineTool({
      name:'list_messages',area:'messages',access:'read',available:port=>!!port.messages&&!!port.operations,
      description:'Shows the emails and texts to customers, approved and automatic ones, newest first: what was sent, what is on its way, and what was not sent '+
        'and why. Use it when the owner asks whether somebody was told, or before you write the same thing again. "sent" means that the sending service '+
        'accepted it, not that it has arrived or that somebody has read it.',
      input:z.strictObject({
        booking:z.string().min(1).optional().describe('Only messages about this booking: its id or its reference, e.g. LMN-W3F8K2Q9A1B4C.'),
        status:z.enum(['sent','on_its_way','not_sent','unclear']).optional().describe('unclear: nobody can tell whether it arrived, so it was not sent again.'),
        cursor:CURSOR,
      }),
      label:()=>'Looking at messages to customers',
      async run(input,context){
        const {port,business,guest}=context,{bookings,leads,customers,timezone}=await business.operations(),wanted=input.booking?.trim().toLowerCase();
        const booking=bookings.find(item=>item.id===wanted||item.reference.toLowerCase()===wanted);
        if(wanted&&!booking)throw new CannotPropose('There is no booking with this id or reference. Look it up with list_bookings.');
        const found=await port.messages!.list({...(booking?{bookingId:booking.id}:{}),limit:LATEST}),waiting=waitingFor(context,'messages.send');
        const {rows,...page}=pageOf(found.filter(message=>!input.status||OUTCOME[message.status]===input.status),{cursor:input.cursor,size:20});
        // The words are the owner's own. Only the names in them can be withheld, and an address that is cut off could no longer be hidden.
        const own=(words:string,max:number)=>guest('a')!=='a'?guest(words):words.length>max?cut(words,max).replace(/\S*@\S*$/,'')+' […]':words;
        const {emails,phones}=contactsIn(rows.map(({subject,body})=>(subject??'')+'\n'+(body??'')).join('\n')),theirs=[...bookings.map(item=>item.customer),...customers,...leads];
        return {kind:'result',readable:[...new Set([...emails,...phones])].filter(contact=>!theirs.some(person=>isContactOf(person,contact))),data:{
          messages:rows.map(message=>({
            to:guest(message.recipient.name,80),address:message.recipient.addressHint,by:message.channel,
            about:message.leadId?'an enquiry':bookings.find(item=>item.id===message.bookingId)?.reference??'a booking',
            kind:message.automatic?'automatic '+message.automatic:'approved by the owner',status:OUTCOME[message.status],
            ...(message.problem?{why:message.problem.message}:{}),
            written:toLocal(message.createdAt,timezone),...(message.sentAt?{sent:toLocal(message.sentAt,timezone)}:{}),
            ...(message.subject?{subject:own(message.subject,120)}:{}),text:message.body===null?'(no longer stored)':own(message.body,160),
          })),...page,...(found.length===LATEST?{note:'Only the latest '+LATEST+' messages were looked at.'}:{}),
          ...(rows.some(message=>message.status==='queued')?{onItsWay:'As long as a message waits to be sent, the owner can still cancel it under sent messages.'}:{}),
          ...(Object.values(port.messages!.status()).includes('simulated')?{testConnection:'"sent" only means recorded. Nothing really left.'}:{}),...waiting}};
      },
    }),
    defineTool({
      name:'propose_message',area:'messages',access:'propose',available:port=>!!port.messages&&!!port.operations&&!!port.settings,
      description:'Proposes an email or a text to customers about their own booking or enquiry. Choose exactly one of booking_ids, enquiry_ids, '+
        'bookings_on and confirmation_for. Write in the customers\' language and use '+braced(PLACEHOLDERS)+' for their details. The server adds name and phone '+
        'number of the business and "Questions?" with how to answer, to emails also the booking number, and to texts how to opt out, so never write them. '+
        'For a cancellation or a new time use tell_customer of propose_booking_action instead, also when that already waits. Refuse advertising, offers '+
        'and newsletters, because people gave their contact only for their own booking.',
      input:MessageInput,label:()=>'Writing to customers',run:proposeMessage,
    }),
    defineTool({
      name:'get_automatic_messages',area:'messages',access:'read',available:port=>!!port.notifications&&!!port.settings,
      description:'Shows what customers get by itself: the confirmation after a website booking and the reminders before it starts, with the whole texts, and '+
        'whether emails and texts are connected. Use it before you answer questions about them, change them or write a reminder by hand.',
      input:z.strictObject({}),label:()=>'Looking at the automatic messages',
      async run(_input,context){
        const {business}=context,settings=await business.settings(),config=await savedSettings(business),active=switchedOn(config);
        const messaging=business.messaging(),status=(channel:Channel)=>messaging?.status()[channel]??'not_connected',never=await neverBooked(business);
        const locale=config?.locale??languageOf(settings.locale),sender=messaging?.sender();
        const [confirmationEmail,confirmationSms,reminderEmail,reminderSms]=TEXTS.map(text=>{
          const on=inUse(config,text),{own,words:next}=wordsFor(config,text,readyIn(locale)),words=on?savedWords(config,text)!:next;
          return {on,...(words.body?{words:own.length?'the owner\'s own':on?'ready words':'ready words, used when it is switched on',
            ...(text.channel==='email'?{subject:words.subject??settings.name}:{}),text:words.body}:{}),
            ...(on&&text.channel==='sms'&&sampleOf(config!,text,settings,business).problem==='TOO_LONG'
              ?{problem:'Too long for a text, so it is never sent. It needs shorter words.'}:{})};
        });
        const unused=(config?.events??[]).filter(item=>item.event!=='booking.confirmed'&&item.channels.length)
          .map(item=>item.event.replace(/[._]/g,' ')+' '+byAll(item.channels));
        const problems=[...(never?[never]:[]),...[...new Set(active.map(item=>item.channel))].flatMap(channel=>channelProblem(business,settings,channel)??[])];
        return {kind:'result',readable:savedContacts(config),data:{
          goesOutNow:active.filter(item=>!never&&status(item.channel)!=='not_connected').map(item=>item.name),
          email:{connection:CONNECTION[status('email')],from:senderName(settings.name)+(sender?.email?' <'+sender.email+'>':''),
            answersGoTo:settings.email||null},
          sms:{connection:CONNECTION[status('sms')],from:sender?.sms??null},...(problems.length?{problems}:{}),
          ...(config?{}:{note:'Nothing was ever set up.'}),language:languageName(locale),confirmation:{email:confirmationEmail,sms:confirmationSms},
          reminders:{times:remindersOf(config).map(({minutes,channels})=>({before:durationLabel(minutes),by:channels})),email:reminderEmail,sms:reminderSms},
          rules:['Only bookings made on the website get them, as long as they are confirmed and have not begun.',
            'The confirmation goes out once, right after the booking. Whoever booked more than six hours before it was switched on gets none.',
            'A reminder goes out that long before the start, to everybody who had booked by then. After a move it goes out again for the new time.',
            'If somebody cannot be reached, list_messages says why.'],
          ...(unused.length?{savedButNeverSent:unused,savedButNeverSentMeans:'They were saved elsewhere, but Booking Lumin does not send them.'}:{}),
          ...waitingFor(context,'messages.automatic')}};
      },
    }),
    defineTool({
      name:'propose_automatic_messages',area:'messages',access:'propose',available:port=>!!port.notifications&&!!port.settings,
      description:'Proposes to switch the confirmation after a website booking and the reminders before it starts on or off, and to change their words, '+
        'times or language. What is saved stays when you leave it out, and ready words exist, so one switch is enough. A correction with the same ref has to '+
        'name everything again. All reminders share one email and one text message. For the details of a customer use '+braced(AUTOMATIC_PLACEHOLDERS)+'. There '+
        'is none for the service or the place, so where all customers come to one place, write its address into the texts from the start. The server adds name and phone number of the business, "Questions?", '+
        'and to texts how to opt out, so never write them. For certain customers use propose_message.',
      input:AutomaticInput,label:()=>'Drafting automatic messages',run:proposeAutomatic,
    }),
  ],
};
