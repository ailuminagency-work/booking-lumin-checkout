/**
 * Names, numbers, lengths of time, times of a day and prices as people write them in a price list or a chat: in English,
 * German, Spanish, French, Dutch, Portuguese and Italian. This is plain reading without the AI. Nothing is changed because
 * of it, so what it does not know costs a question too many at the most.
 *
 * It is not part of the index: only the assistant and its page need it, and no checkout should load it.
 */

/** Without accents, in small letters, and "2½" as "2 1/2". Square and cubic metres are no minutes. */
export const plain=(text:string)=>text.replace(/(\d\s*)m(?:²|\^?2)(?![\d\p{L}])/giu,'$1sqm').replace(/(\d\s*)m(?:³|\^?3)(?![\d\p{L}])/giu,'$1cbm').replace(/(\d)\s*(?=[½¼¾])/g,'$1 ').normalize('NFKD').replace(/\p{M}/gu,'').replace(/[’‘`]/g,"'").replace(/\u2044/g,'/').toLowerCase();

const SPELLED=new Map(Object.entries({one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,fifteen:15,twenty:20,thirty:30,'forty-five':45,sixty:60,ninety:90}));
/** An English word for a number in digits. Any other word stays. */
export const spelled=(word:string)=>String(SPELLED.get(word)??word);
/** The same in the other languages. Many of them are other words as well, such as "un", "once" and "sei", so they only count in front of a unit. */
const ELSEWHERE=new Map(Object.entries({
  1:'ein eine einen einer un una uno une een um uma',2:'zwei dos deux twee dois duas due',3:'drei tres trois drie tre',4:'vier cuatro quatre quatro quattro',5:'funf cinco cinq vijf cinque',
  6:'sechs seis zes sei',7:'sieben siete sept zeven sete sette',8:'acht ocho huit oito otto',9:'neun nueve neuf negen nove',10:'zehn diez dix tien dez dieci',11:'elf once onze undici',
  12:'zwolf doce douze twaalf doze dodici',15:'funfzehn quince quinze vijftien quindici',20:'zwanzig veinte vingt twintig vinte venti',30:'dreissig dreißig treinta trente dertig trinta trenta',
  45:'funfundvierzig vijfenveertig quarantacinque',60:'sechzig sesenta soixante zestig sessenta sessanta',90:'neunzig noventa negentig novanta',
}).flatMap(([number,words])=>words.split(' ').map(word=>[word,number] as const)));

const pattern=(source:string)=>new RegExp(source,'g');
const HOURS='(?:hours?|stunden?|heures?|horas?|or[ae]|uur|uren)';
const UNITS:readonly [minutes:number,names:string][]=[
  [1,'(?:m|mins?|minutes?|minuten?|minuut|minutos?|minut[oi])'],[60,'(?:h|hrs?|std|'+HOURS+')'],
  [1440,'(?:d|days?|tage?n?|jours?|journees?|dias?|giorn[oi]|dag|dagen)'],[10080,'(?:weeks?|wochen?|semaines?|semanas?|settiman[ae]|weken)'],
];
const [[,MINUTE],[,HOUR],[,DAY],[,WEEK]]=UNITS as [[number,string],[number,string],[number,string],[number,string]],UNIT='(?:'+[MINUTE,HOUR,DAY,WEEK].join('|')+')';
const PEOPLE='(?:guests?|people|persons?|personen|personnes?|personas?|pessoas?|persone|pax|seats?|places?|passengers?|gasten?|platze|kids|adults|children|teilnehmer|huespedes|hospedes|ospiti|passagiers|passagers|pasajeros|passageiros)';
const N='(\\d+(?:[.,]\\d+)?)',TO='(?:-|–|—|to|or|and|bis|oder|und|a|o|y|ou|et|of|en|tot)',AND='(?:and|und|y|et|en|e)',ONE="(?:(?:an?|1|ein[enr]?|un[aeo]?|een|uma?)\\s+|un')?";
const HALF='(?:half|halbe?|medi[ao]|demie?|mei[ao]|mezz[ao])',QUARTER='(?:quarter|viertel|cuarto|quart|kwartier|quarto)',OF_AN_HOUR="(?:of\\s+(?:an?|1)\\s+|de\\s+|d')(?:hour|hora|heure|ora)";
const PARTS=new Map([['1/2',30],['1/4',15],['3/4',45]]),TIMES=new Map(Object.entries({zwei:2,drei:3,vier:4,funf:5,sechs:6,twee:2,drie:3,vijf:5}));
const inMinutes=(hours:number,more:number)=>hours*60+more+' min ';
/** What is written in words, one kind after the other. A length such as "an hour and a half" becomes one in minutes. */
const IN_WORDS:readonly [RegExp,string|((...found:string[])=>string)][]=[
  [/\b(?:noon|mediodia|mittags?|mezzogiorno)\b|(?<!-)\bmidi\b/g,'12:00'],[/\b(?:midnight|medianoche|minuit|mitternacht|middernacht|mezzanotte)\b/g,'0:00'],
  [/\b(?:forty five|cuarenta y cinco|quarante[- ]cinq|quarenta e cinco)\b/g,'45'],[/\bforty-five\b|\b[a-z]+\b/g,spelled],
  [pattern('\\b('+[...ELSEWHERE.keys()].join('|')+')(?=[\\s-]+(?:(?:'+TO+'\\s+\\w+[\\s-]+)?(?:'+UNIT+'|'+PEOPLE+')|'+AND+'\\s+'+ONE+HALF+')\\b)'),(_,word)=>ELSEWHERE.get(word!)!],
  [/(?<!\bhalf )\ban? (?=(?:hour|day|week)\b)/g,'1 '],[/\bevery (?=hour\b)/g,'every 1 '],
  // 2 and a half hours, 2 1/2 hours, 3 horas y media, une heure et quart.
  [pattern('\\b(\\d+)\\s+'+AND+'\\s+'+ONE+HALF+'\\s+'+HOUR+'\\b'),(_,hours)=>inMinutes(Number(hours),30)],
  [pattern('(?:\\b(\\d+)\\s+)?(?<![\\d/])([13]/[24])\\s*-?\\s*(?:of\\s+)?(?:(?:an?|1)\\s+)?'+HOUR+'\\b'),(all,hours,part)=>PARTS.has(part!)?inMinutes(Number(hours??0),PARTS.get(part!)!):all!],
  [pattern('(?:\\b(\\d+)\\s*|\\b)'+HOUR+'\\s+'+AND+'\\s+'+ONE+'(?:'+HALF+'|('+QUARTER+'))\\b'),(_,hours,quarter)=>inMinutes(Number(hours??1),quarter?15:30)],
  [/\b(?:anderthalb|eineinhalb|anderhalve?|anderhalf)\s*(?:stunden?|uur|std)\b/g,'90 min '],
  [/\b(zwei|drei|vier|funf|sechs|twee|drie|vijf)(?:einhalb|e?enhalf)\s*(?:stunden?|uur|std)\b/g,(_,hours)=>inMinutes(TIMES.get(hours!)!,30)],
  [pattern('\\b(?:(?:3|tres|trois|tre)\\s+(?:quarters|cuartos|quarts|quartos|quarti)\\s+'+OF_AN_HOUR+'|dreiviertel\\s*stunde|(?:3|drie)\\s+kwartier)\\b'),'45 min '],
  [pattern('\\b'+ONE+'(?:(?:quarter|cuarto|quart|quarto)\\s+'+OF_AN_HOUR+'|quarter[\\s-]hour|viertel\\s*stunde|kwartier)\\b'),'15 min '],
  [pattern('\\b'+ONE+"(?:half(?:\\s+(?:an?|1))?|halbe|media|demi|mei[ao]|mezz[ao']?)[\\s-]*"+HOURS+'\\b'),'30 min '],
];
/** The text as `plain` leaves it, and with digits where a number is written in words. A run of more than 15 digits is no number, and would take long to read. */
export const digits=(text:string)=>IN_WORDS.reduce((rest,[found,said])=>rest.replace(found,said as string),plain(text.replace(/\d{16,}/g,' ')));

/** A word without its plural, and "cleaning" as "clean". */
export const stem=(word:string)=>word.length<4?word:word.replace(word.length>6?/(?:(?<=sh|ch|x|ss)es|ings?|(?<!s)s)$/:/(?:(?<=sh|ch|x|ss)es|(?<!s)s)$/,'');
const UNIT_WORDS=UNITS.map(([,names],index)=>[new RegExp('^'+names+'$'),['min','hour','day','week'][index]!] as const);
/** The words and numbers of a line in their order. "20 x 40" and "1/2" are one each, and "20 minutes" is the same as "20 min". The line comes from `digits`. */
export const tokensOf=(text:string):string[]=>(text.replace(/(\d)\s*['"″′]?\s*[x×]\s*(?=\d)/g,'$1x').match(/\d+(?:[/x]\d+)*|\p{L}+/gu)??[]).map((token,index,all)=>/\d/.test(token)?token
  :/^\d+$/.test(all[index-1]??'')&&UNIT_WORDS.find(([names])=>names.test(token))?.[1]||stem(token));

/**
 * The cells of a CSV row. A comma in front of a space belongs to the text, and so does one between quotes. A quote that does
 * not stand at the beginning of a cell is an inch, as in 55" TV.
 */
export function cellsOf(line:string):{cells:string[];quoted:boolean}{
  const cells=[''];
  let open=false,quoted=false;
  for(let at=0;at<line.length;at++){
    const letter=line[at]!;
    if(letter==='"'&&(open||!cells.at(-1)!.trim())){
      if(open&&line[at+1]==='"')cells[cells.length-1]+=line[at++]!;else open=!open;
      quoted=true;
    }else if(letter===','&&!open&&/\S/.test(line[at+1]??' '))cells.push('');
    else cells[cells.length-1]+=letter;
  }
  return open?cellsOf(line.replaceAll('"',' ')):{cells,quoted};
}

/** Every way to read a number: 1.250 can be more than a thousand or a little more than one. */
function readings(token:string):number[]{
  const number=token.replace(/['\s]/g,''),mark=Math.max(number.lastIndexOf('.'),number.lastIndexOf(','));
  if(mark<0)return [Number(number)];
  const whole=number.slice(0,mark).replace(/[.,]/g,''),rest=number.slice(mark+1);
  return [Number(whole+'.'+rest),...(rest.length===3?[Number(whole+rest)]:[])];
}
const value=(token:string)=>readings(token)[0]!;
const LARGE=/\d{1,3}(?:[' .,]\d{3})+(?:[.,]\d{1,2})?/g;
/** Line by line: a number at the end of one has nothing to do with a sign or a unit at the beginning of the next. */
export const all=(text:string,source:string)=>text.split('\n').flatMap(line=>[...line.matchAll(pattern(source))]);
export const without=(text:string,patterns:readonly string[])=>text.split('\n').map(line=>patterns.reduce((rest,source)=>rest.replace(pattern(source),' '),line)).join('\n');
/** Each with how often it is there. */
export function tally(text:string):ReadonlyMap<number,number>{
  const found=new Map<number,number>();
  for(const list of [text.match(LARGE)??[],text.match(/\d+(?:[.,]\d+)?/g)??[]]){
    const here=new Map<number,number>();
    for(const number of list.flatMap(readings))here.set(number,(here.get(number)??0)+1);
    for(const [number,times] of here)found.set(number,Math.max(times,found.get(number)??0));
  }
  return found;
}
export const numbers=(text:string)=>new Set(tally(text).keys());

/** All lengths of time in a text, in minutes. What belongs together, such as "1 h 30" and "2 days 4 hours", is one. */
export const durations=(text:string):Set<number>=>new Set(text.split('\n').flatMap(line=>[...lengthsIn(line)]));
function lengthsIn(text:string):Set<number>{
  const found=new Set<number>(),gone=(whole:string)=>' '.repeat(whole.length);
  let rest=text.replace(pattern('(\\d+)\\s*'+DAY+'\\s*(?:'+AND+'\\s+)?(\\d{1,2})\\s*'+HOUR+'\\b'),(whole:string,days:string,hours:string)=>{found.add(Number(days)*1440+Number(hours)*60);return gone(whole);});
  rest=rest.replace(pattern('(\\d+)\\s*'+HOUR+'\\.?\\s*(?:'+AND+'\\s+)?(\\d{1,2})(?!\\d|[.,]\\d)(\\s*'+MINUTE+'\\b)?'),(whole:string,hours:string,minutes:string,named:string|undefined,at:number,all:string)=>{
    found.add(Number(hours)*60+Number(minutes));
    // "3 h 45 €" and "2 hours 12 guests" can be something else as well.
    return named||!/^[ \t]*[\p{L}\d$€£¥₹%]/u.test(all.slice(at+whole.length,at+whole.length+9))?gone(whole):whole;
  });
  for(const [size,names] of UNITS)for(const [,first,second] of all(rest,N+'(?:\\s*'+TO+'\\s*'+N+')?\\s*-?\\s*'+names+'\\b'))for(const amount of [first,second])if(amount)found.add(Math.round(value(amount)*size));
  for(const [,hours,minutes] of all(rest,'\\b(\\d{1,2}):(\\d{2})\\b'))found.add(Number(hours)*60+Number(minutes));
  return found;
}
/** A number with its unit of time, so not a price or a number of guests. In "35 - 60 min" the first one can be a price, in "45-60 min" it is none. */
export const TIMED=UNITS.map(([,names])=>'(?:(?<![$€£¥₹]\\s?)(?<![\\d.,])'+N+'(?:[-–—]|\\s*(?:to|or|bis|oder|a|o|ou|tot|of)\\s*))?'+N+'\\s*-?\\s*'+names+'(?![a-z])(?:\\s*\\d{1,2}\\b)?');

/** How many people. */
export const COUNTED=[N+'\\s*-?\\s*'+PEOPLE+'\\b','(?:max\\.?|maximum|massimo|maximal|hochstens|up to|bis zu|hasta|ate|jusqu.a|tot|fino a)\\s*'+N];
/** A size or a distance: neither a price nor a time nor a number of people. "5,20 m" are metres, no minutes, and "4x5" are two sides. */
export const MEASURED='(?:'+N+'\\s*-?\\s*(?:sqm|cbm|qm|mq|sq\\.?\\s*(?:ft|feet|m)|ft|feet|foot|km|cm|mm|miles?|kg|lbs?|kw|hp)|\\d+[.,]\\d+\\s*m|\\d+(?:[.,]\\d+)?\\s*[\'"″′]?\\s*[x×]\\s*\\d+(?:[.,]\\d+)?)\\b';
export const counts=(text:string)=>new Set(COUNTED.flatMap(source=>all(text,source)).map(([,amount])=>value(amount!)));

const AMOUNT='('+LARGE.source+'|\\d+(?:[.,]\\d+)?)',NAMED='usd|eur|gbp|chf|awg';
const signed=(names:string)=>['(?:[$€£¥₹]|\\b(?:'+names+'))\\s*'+AMOUNT,AMOUNT+'\\s*(?:[$€£¥₹]|(?:'+names+'|dollars?|euros?|pounds?)\\b|[.,]-)'];
/** What stands in front of a length or a number of people and means nothing without it. */
export const UP_TO='\\b(?:up to|about|approx\\.?|around|ca\\.?|circa|from|max\\.?|maximum|bis zu|ab|etwa|hasta|desde|unos|ate|jusqu.a|environ|env\\.?|tot|vanaf|fino a|da)\\s*(?=\\d)';

/** Prices: with a sign or name of money, or with two digits behind the point. */
export const priced=(currency:string)=>[...signed(currency.toLowerCase()+'|'+NAMED),"\\b(\\d{1,3}(?:[' .,]\\d{3})+[.,]\\d{2}|\\d+[.,]\\d{2})\\b"];
export const amounts=(text:string,currency:string)=>new Set(priced(currency).flatMap(source=>all(text,source)).flatMap(([,amount])=>readings(amount!)));
/** Percentages, or what a line about taxes says. */
export const rates=(text:string)=>new Set([...all(text,N+'\\s*%'),...all(text,'\\b(?:tax|vat|mwst|ust|iva|tva|btw|bbo)\\b[^\\d\\n]{0,12}'+N),...all(text,N+'\\s+(?:sales\\s+)?(?:tax|vat|mwst|iva|tva|btw|bbo)\\b')].map(([,amount])=>value(amount!)));

// ---- Times of a day -----------------------------------------------------------

/** Names of the weekdays from Sunday, and words for several of them. */
const DAYS:readonly [names:string,days:readonly number[]][]=[
  ['sundays?|sonntags?|domingos?|dimanche|zondag|domenica',[0]],['mondays?|montags?|lunes|lundi|maandag|segunda(?:-feira)?|lunedi',[1]],['tuesdays?|dienstags?|martes|mardi|dinsdag|terca(?:-feira)?|martedi',[2]],
  ['wednesdays?|mittwochs?|miercoles|mercredi|woensdag|quarta(?:-feira)?|mercoledi',[3]],['thursdays?|donnerstags?|jueves|jeudi|donderdag|quinta(?:-feira)?|giovedi',[4]],
  ['fridays?|freitags?|viernes|vendredi|vrijdag|sexta(?:-feira)?|venerdi',[5]],['saturdays?|samstags?|sonnabends?|sabados?|samedi|zaterdag|sabato',[6]],
  ['every ?day|daily|7 days(?: a week)?|taglich|jeden tag|todos (?:los|os) dias|diariamente|tous les jours|dagelijks|elke dag|ogni giorno|tutti i giorni',[0,1,2,3,4,5,6]],
  ['weekdays?|working days|werktags?|wochentags?|entre semana|dias laborables|en semaine|doordeweeks|dias uteis|giorni feriali',[1,2,3,4,5]],
  ['weekends?|week-ends?|wochenendes?|fin(?:es)? de semana|fim de semana|fine settimana',[6,0]],
];
/** Short forms. Two letters can mean two days, depending on the language, and all of them can be other words, so a day, a time or the end has to follow. */
const SHORT:readonly [names:string,days:readonly number[]][]=[
  ['sun|dom|dim|su|so|zo',[0]],['mon|lun|seg|mo|lu',[1]],['tues?|mar|ter|tu',[2]],['weds?|mie|mer|qua|we|mi|me|wo',[3]],['thu(?:rs?)?|jue|jeu|gio|qui|th|je|ju',[4]],['fri|vie|ven|sex|fr|vi|ve|vr',[5]],
  ['sat|sab|sam|sa|za',[6]],['di',[2,0]],['do',[4,0]],['ma',[1,2]],
];
const FOLLOWS="(?=\\.?\\s*(?:$|[-–—/&+,|:;]|\\d|(?:to|and|bis|und|a|y|al|et|au|en|e|tot|t/m|through|thru|from|von|de|du|van|das|dalle|open|closed|geschlossen|cerrado|ferme|gesloten|fechado|chiuso)\\b))";
const DAY_WORD=new RegExp('(?<![\\p{L}\\d])(?:'+[...DAYS.map(([names])=>'('+names+')'),...SHORT.map(([names])=>'('+names+')'+FOLLOWS)].join('|')+')(?![\\p{L}\\d])','gu'),MEANT=[...DAYS,...SHORT].map(([,days])=>days);
const THROUGH=/^\.?\s*(?:-|–|—|to|through|thru|till?|bis|a|al|au|tot|t\/m|ate)\s*$/,CLOSED=/\b(?:closed|geschlossen|ruhetag|cerrad[oa]|fermee?|gesloten|fechad[oa]|chius[oa])\b/g;
/** Where a line speaks about opening or leaving, a number alone can be a time. */
const OPENING=/\b(?:open(?:s|ing)?|offnungszeiten|geoffnet|offen|horarios?|abiert[oa]|abrimos|ouvert(?:e|ure)?|horaires|openingstijden|geopend|abert[oa]|apert[oa]|orari[o]?|departs?|departures?|leaves?|abfahrt|salidas?|vertrek|partenza)\b|(?<!\d[\s-]?)\bhours\b/;
const MARK="(am\\b|a\\.\\s?m\\.?|pm\\b|p\\.\\s?m\\.?|uhr\\b|h\\b|uur\\b|o'?clock\\b|in the (?:morning|afternoon|evening)|at night|morgens|vormittags|nachmittags|abends|de la (?:manana|tarde|noche)|da (?:manha|tarde|noite)|du (?:matin|soir)|de l'apres-midi|del (?:mattino|pomeriggio)|di (?:mattina|sera))?";
const TIME='(\\d{1,2})(?:[:.](\\d{2})(?!\\d)|h(\\d{2})(?!\\d))?\\s*'+MARK,ALONE='(?<![\\d.,:/x$€£¥₹]|\\d\\s?[-–])',NO_TIME='(?![\\d/%$€£¥₹]|[.,:]\\d|\\s*[%$€£¥₹]|\\s*-?\\s*(?:'+[MINUTE,DAY,WEEK,PEOPLE].join('|')+')\\b)';
const RANGE=pattern(ALONE+TIME+'\\s*(?:-|–|—|to|till?|until|through|bis|tot|a|as|al|alle|au|ate)\\s*'+TIME+NO_TIME+'(?:\\s*('+HOURS+')\\b)?'),SINGLE=pattern(ALONE+TIME+NO_TIME+'(?!\\s*-?\\s*'+HOURS+'\\b)');
/** Words in front of a number that are no name: "Duration: 6 hours", "Half day $90", "Mon-Fri 89,00". */
const LABEL='(?:price|cost|duration|max\\.?|maximum|min\\.?|minimum|up to|from|each|half day|full day|half-day|full-day|preis|dauer|ab|bis zu|je|halbtags|ganztags|precio|duracion|desde|hasta|medio dia|dia completo|prix|duree|a partir de|demi-journee|prijs|duur|vanaf|tot|halve dag|hele dag|preco|duracao|meio dia|prezzo|durata|da|fino a|mezza giornata|'+[HOUR,DAY,WEEK].join('|')+'|months?|monate?|mois|mes(?:es)?|maand(?:en)?|mes[ei]|per \\p{L}+|pro \\p{L}+|por \\p{L}+|par \\p{L}+|(?:(?:'+[...DAYS,...SHORT].map(([names])=>names).join('|')+')\\b\\.?\\s*[-–/&+]?\\s*){1,3})',START='^[^\\p{L}\\d$€£¥₹]*';
const DETAIL=new RegExp(START+'(?:(?:[$€£¥₹]|(?:'+NAMED+')\\b)?\\s*\\d|\\p{L}[\\p{L}.\'/-]*(?:\\s+\\p{L}[\\p{L}.\'/-]*){0,2}\\s*:\\s*(?:[$€£¥₹]|(?:'+NAMED+')\\b)?\\s*\\d|'+LABEL+'\\b[^\\p{L}\\d]{0,8}(?:(?:'+NAMED+')\\b\\s*)?\\d)','u');
/** A line that says something about the name above it: it begins with a number, or with a short label in front of one, as in "Small: $180" and "Max 12 guests". "2. City tour" is the next item of a list. */
export const isDetail=(text:string)=>DETAIL.test(text)&&!/^\W{0,3}\d{1,2}[.)]\s+\p{L}/u.test(text);
/** Words behind a number, or behind "2 hours", that go on about something instead of naming it: "60 minutes of bliss", "2 hours with a guide". */
const GOES_ON=/^(?:of|on|in|at|to|by|with|without|for|from|and|or|per|each|a|an|the|your|our|only|plus|extra|more|free|long|total|max\p{L}*|min\p{L}*|incl\p{L}*|includ\p{L}*|mit|ohne|fur|von|vom|im|am|auf|bei|und|oder|pro|je|lang|inkl\p{L}*|de|del|con|sin|para|por|en|y|o|avec|sans|pour|par|et|ou|du|des|van|met|zonder|voor|op|com|sem|da|do|di|senza|al|e)$/u;
const UNIT_OF=new RegExp('^1 (?:'+UNIT+'|'+PEOPLE+')$|^'+MEASURED+'$');
/**
 * Whether a line begins with a number and is a name all the same: "2 bedroom apartment", "2. City tour", "2-hour reef trip". It is
 * none when it goes on about that number, as in "2 hours of fun", "30 minutes, hand wash" and "8 people". The line comes from `digits`.
 */
export function isNumbered(line:string):boolean{
  const [,first='',second='']=/^[^\p{L}\d$€£¥₹]*\d[\d.,/]*(?:\s*[x×]\s*\d[\d.,]*)*[.):]?\s*-?\s*(\p{L}+)(?:-(?=\p{L})|\.?:?\s*)(\p{L}*)/u.exec(line)??[];
  // Behind a unit it takes a name.
  return !!first&&!GOES_ON.test(UNIT_OF.test('1 '+first)?second||'of':first);
}
/** What a deposit is called. */
export const DEPOSIT=/\b(?:deposits?|kaution|caution|fianza|deposito|borg|waarborg|caucao|cauzione)\b/;

/** What one of them can mean, in minutes from midnight. Without "am" or "pm" it can be either. */
function minutesOf(hour:string,minute:string|undefined,mark:string|undefined):number[]{
  const h=Number(hour),m=Number(minute??0);
  if(h>24||m>59)return [];
  const half=/^[ap]/.exec(mark??'')?.[0];
  return [...(half?[]:[h*60+m]),...(h<13&&half!=='p'?[h%12*60+m]:[]),...(h<13&&half!=='a'?[(h%12+12)*60+m]:[])];
}
function timesIn(line:string,free:boolean):{at:number;times:number[]}[]{
  const found:{at:number;times:number[]}[]=[];
  const rest=line.replace(RANGE,(...[whole,h1,m1,f1,k1,h2,m2,f2,k2,hours,at]:(string|number|undefined)[])=>{
    const times=[minutesOf(h1 as string,(m1??f1) as string,k1 as string),minutesOf(h2 as string,(m2??f2) as string,k2 as string)];
    // "2 to 3 hours" is a length of time, "9 a 17 horas" is not.
    if(times.every(list=>list.length)&&(!hours||Number(h2)>12))found.push({at:at as number,times:times.flat()});
    return ' '.repeat((whole as string).length);
  });
  for(const {index,1:hour,2:minute,3:french,4:mark,0:whole} of rest.matchAll(SINGLE)){
    // "9.50" can be a price, and "2h" a length of time.
    const sure=/:/.test(whole)||!!mark&&!/^(?:h|uur)$/.test(mark);
    if(sure||free&&!/\.\d/.test(whole))found.push({at:index,times:minutesOf(hour!,minute??french,mark)});
  }
  return found;
}
/** The times of a day in a text: for every weekday from Sunday, and in `any` those that no day is named for. */
export interface Openings {any:ReadonlySet<number>;on:readonly ReadonlySet<number>[]}
/** With `free` every number that is no price, length or number of people can be a time, as in an answer to the question for the hours. */
export function openings(text:string,free=false):Openings{
  const any=new Set<number>(),on=Array.from({length:7},()=>new Set<number>());
  let above:number[]=[];
  for(const raw of text.split('\n')){
    const line=without(raw,signed(NAMED)),words=[...line.matchAll(DAY_WORD)].map(found=>({at:found.index,end:found.index+found[0].length,days:[...MEANT[found.slice(1).findIndex(Boolean)]!]}));
    // Monday to Friday, or both ways to read a short form.
    for(let index=1;index<words.length;index++){
      const [one,two]=[words[index-1]!,words[index]!];
      if(one.days.length>2||two.days.length>2||!THROUGH.test(line.slice(one.end,two.at)))continue;
      two.days.push(...one.days.flatMap(from=>two.days.flatMap(to=>Array.from({length:(to-from+7)%7+1},(_,step)=>(from+step)%7))));
      two.at=one.at;
      words.splice(--index,1);
    }
    const hidden=words.reduce((rest,{at,end})=>rest.slice(0,at)+' '.repeat(end-at)+rest.slice(end),line),times=timesIn(hidden,free||words.length>0||OPENING.test(line));
    if(!times.length){
      // "Monday" alone in a line is about the time in the next one.
      if(words.length)above=/[\p{L}\d]/u.test(hidden.replace(/\b(?:and|und|y|et|en|e|on|open)\b/g,''))?[]:[...above,...words.flatMap(({days})=>days)];else if(line.trim())above=[];
      continue;
    }
    if(!words.length){
      for(const time of times.flatMap(({times})=>times))for(const set of above.length?above.map(day=>on[day]!):[any])set.add(time);
      above=[];
      continue;
    }
    above=[];
    const parts:{at:number;days?:number[];times?:number[]}[]=[...words,...times,...[...hidden.matchAll(CLOSED)].map(({index})=>({at:index}))].sort((a,b)=>a.at-b.at),told=parts.filter(({days,times})=>days||times);
    // Either "Monday 9-5, Saturday 10-2" or "9-5 Monday, 10-2 Saturday".
    if(told[0]!.times&&told.at(-1)!.days)parts.reverse();
    let named:number[]=[],filled=false;
    for(const {days,times} of parts){
      if(times){for(const time of times)for(const set of named.length?named.map(day=>on[day]!):[any])set.add(time);filled=true;}
      else if(!days||filled){named=days??[];filled=false;}
      else named.push(...days);
    }
  }
  return {any,on};
}
