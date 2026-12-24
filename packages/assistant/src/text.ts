import {visibleText} from '@lumin/contracts';
import type {Json} from './types';

/**
 * Text written by customers and by websites passes through the model and can
 * end up on an approval card, in an answer or in a message to somebody else.
 * Everything that must never get through is caught here, in code.
 */

// Every pattern begins only where a word begins and has a limit, so that a very long word costs no more than its length.
const EMAIL=/(?<![\p{L}\p{N}._%+'-])[\p{L}\p{N}._%+'-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,8}/gu;
/**
 * Seven to fifteen digits of any script with whatever people write between them, on one line.
 * It may stick to a word ("Tel.5551234"), but not to a capital letter, because
 * references and number plates look like that. "24/7" behind a number is not part of it.
 * \u2212 is a minus sign. \ufe0f\u20e3 turns a digit into a key, and only another key can follow in the same number: "1️⃣ 24.12.2026" is an item of a list.
 */
const NUMBER=/(?<![\p{Lu}\p{N}]|[\p{Lu}\p{N}]-)\+?\(?\p{Nd}(?:(?![^\S\n]{1,3}24\/7|\ufe0f?\u20e3\P{Nd}{0,3}\p{Nd}(?!\ufe0f?\u20e3))(?:[^\S\n]|[().\/·•_\u2212\ufe0f\u20e3\p{Pd}]){0,3}\p{Nd}){6,14}(?!\p{N})/gu;
/** The digits of every script as 0 to 9. A phone turns all of them into a number one can tap. */
const plainDigits=(value:string)=>value.replace(/(?![0-9])\p{Nd}/gu,digit=>{
  const plain=digit.normalize('NFKC'),code=plain.codePointAt(0)!,place=code%16;
  // The ten digits of a script stand in a row that begins at a multiple of 16, or six places after one.
  return /[0-9]/.test(plain)?plain:String(place<6||place<10&&/\p{Nd}/u.test(String.fromCodePoint(code-place))?place:place-6);
});
const DAY='(?:0?[1-9]|[12]\\d|3[01])',YEAR='(?:19|20)\\d\\d';
const DATE='(?:'+YEAR+'-\\d{2}-\\d{2}|'+DAY+'[./-]'+DAY+'[./-](?:'+YEAR+'|\\d\\d)|'+DAY+'[^\\S\\n]+'+YEAR+')(?:[^\\S\\n]+\\d{1,2})?';
/** What stands on one side of a dash that means "to": a date such as 24.12. or 24.12.2026, a time such as 10.30, a day. */
const SIDE='(?:'+DATE+'|'+YEAR+'-\\d{2}|\\d{1,2}[./]\\d{1,2}(?:[./](?:\\d{2})?)?|'+DAY+'\\.?)',TO='[^\\S\\n]*[\\u2212\\p{Pd}][^\\S\\n]*';
/** Opening hours such as 08.00-12.00 / 13.00-17.00. The last minutes may be cut off, because a number ends after fifteen digits. */
const TIMES='(?:(?:[01]?\\d|2[0-4])\\.[0-5]\\d(?:'+TO+'|[^\\S\\n]*\\/[^\\S\\n]*))+(?:[01]?\\d|2[0-4])(?:\\.[0-5]\\d)?';
const NO_PHONE=new RegExp('^(?:'+DATE+'|(?:(?:'+SIDE+'|'+YEAR+')[^\\S\\n]+)?(?:'+SIDE+TO+SIDE+'|'+TIMES+')|\\d{1,2}(?:\\.\\d{3}){2}|\\d+\\.\\d\\d)$','u'),FROM_TO=new RegExp('^(\\d{4})'+TO+'(\\d{4})$','u');
const AMOUNT='\\d{1,9}(?:[., ]\\d{3})*(?:[.,]\\d\\d)?',AMOUNTS=new RegExp('^'+AMOUNT+'(?:'+TO+AMOUNT+')?$','u');
/** Codes in capitals only, and none that is a word: "TRY 612 345 678" is no price in lira. */
const CODES=(Intl.supportedValuesOf?.('currency')??['USD','EUR']).filter(code=>!['ALL','BAM','CUP','MAD','MOP','SOS','TOP','TRY'].includes(code));
const CURRENCY='(?:\\p{Sc}|(?<!\\p{L})(?:'+CODES.join('|')+'|kr|[Ee]uros?|[Dd]ollars?|[Dd][oó]lares|[Pp]esos?|[Rr]eais|[Ff]lorins?|[Gg]ulden|[Ff]rancs?)(?!\\p{L}))';
const PAID_IN=new RegExp(CURRENCY+'[^\\S\\n]*$','u'),PAID_AFTER=new RegExp('^(?:[., ]\\d{3})*(?:[.,]\\d\\d)?[^\\S\\n]*'+CURRENCY,'u');
/** The number of an invoice or a booking, when what stands before it says so. Only for words that leave: for the model it stays hidden, to be sure. */
const FILED=new RegExp('^(?:\\d{7,8}|'+YEAR+'-\\d{3,5}|\\d{3,5}-'+YEAR+')$','u');
const FILED_AS=/(?:(?<!\p{L})(?:invoice|factura|fatura|facture|rechnung|factuur|fattura)(?:[^\S\n]+(?:is|es|est|ist|é))?[.:]?|(?<!\p{L})(?:order|booking|reservation|reference|ref|pedido|reserva|commande|r[ée]servation|bestellung|buchung|bestelling|boeking|ordine|prenotazione)[^\S\n]*(?:[.:]|\p{L}{0,3}[^\S\n]*#)|(?<!\p{L})n(?:[ro]\.|\.[ºo°]|[º°]))[^\S\n]*$/iu;
const ZIP=/^\d{5}-\d{4}$/,STATE=/(?<!\p{L})[A-Z]{2}[^\S\n]+$/u;
/** Without a bracket in front that ends only after the number. */
const closed=(found:string)=>found.replace(/^\((?!.*\))/,'').trim();
/**
 * Dates, spans of time, amounts and invoice numbers have as many digits as a phone number, and only what stands around
 * them tells some of them apart. "1000 - 2500" goes up, "9123-4567" does not.
 */
function isPhone(match:string,at:number,whole:string,leaving=false):boolean{
  const found=closed(plainDigits(match)),span=FROM_TO.exec(found),before=whole.slice(Math.max(0,at-30),at),after=whole.slice(at+match.length,at+match.length+30);
  // Of "USD 1,250.00 - 15,000.00" only what follows the first comma was found.
  const start=/\d[\d.,]*,$/.exec(before)?.[0]??'';
  if(ZIP.test(found)&&STATE.test(before)||leaving&&FILED.test(found)&&FILED_AS.test(before)||AMOUNTS.test(start+found)&&(PAID_IN.test(before.slice(0,before.length-start.length))||PAID_AFTER.test(after)))return false;
  return span?span[1]!>=span[2]!:!NO_PHONE.test(found);
}
const PATH="(?:\\/[^\\s<>\"')\\]]*)?",LABELS='(?<![\\p{L}\\p{N}@._-])(?:[\\p{L}\\p{N}](?:[\\p{L}\\p{N}-]{0,61}[\\p{L}\\p{N}])?\\.){1,10}';
const EXPLICIT="(?:(?<![a-z0-9+.-])[a-z][a-z0-9+.-]{0,20}:)?\\/\\/[^\\s<>\"')\\]]+|(?<![\\p{L}\\p{N}@._-])www\\.[^\\s<>\"')\\]]+"+
  // A bare address of a computer is a link as soon as something follows it.
  "|(?<![\\p{L}\\p{N}@._-])\\d{1,3}(?:\\.\\d{1,3}){3}(?::\\d{1,5})?\\/[^\\s<>\"')\\]]*";
/** What a program would turn into a link, used for text on the screen and for what the model reads. */
const LINK=new RegExp(EXPLICIT+'|'+LABELS+'(?:com|net|org|io|co|app|dev|info|biz|me|ly|gl|to|link|site|online|shop|store|page|top|xyz|club|live|aw|nl|de|fr|es|it|uk|us|ca|eu|be|pt|br|mx|cw|sr|cn|ru|in|au|xn--[a-z0-9-]{2,59})'+PATH+'(?![\\p{L}\\p{N}@-])','giu');
/** Anything that could be an address, used for text that leaves the business. A missing space after a full stop counts too. */
const ANY_LINK=new RegExp(EXPLICIT+'|'+LABELS+'(?:\\p{L}{2,24}|xn--[a-z0-9-]{2,59})'+PATH+'(?![\\p{L}\\p{N}@-])','giu');

/** Two sentences without the space between them ("2 dogs.It is fine"), or an initial and a name ("J.de Vries"), up to that full stop. */
const LACKS_SPACE=/^(?![wW]{3}\.)[^/:]*(?:[\p{Ll}\p{N}]\.(?=\p{Lu}\p{Ll}*$)|(?<![\p{L}\p{N}])\p{L}\.(?=\p{L}\p{Ll}*$))/u;
/** Takes out every link but the business's own. Where only a space is missing, the words get it and are no link any more. */
function withoutLinks(value:string,isOwn=(_link:string)=>false):string{
  return value.replace(LINK,(found:string,...rest)=>{
    // The full stop of the sentence, the stars of bold text and closing quotes are not part of the address.
    const link=found.replace(/[.,;:!?*_`”’»]+$/,''),[at,whole]=rest.slice(-2) as [number,string],first=LACKS_SPACE.exec(link)?.[0];
    return (isOwn(link)?link:first?withoutLinks(first,isOwn)+' '+link.slice(first.length):whole[at-1]==='('?'link removed':'(link removed)')+found.slice(link.length);
  });
}

/** `jane@example.com` becomes `j•••@example.com`, `+12025550101` becomes `+1•••••••101`. */
export function maskContact(value:string):string{
  const at=value.lastIndexOf('@');
  if(at>0)return value[0]+'•••'+value.slice(at);
  // The end is enough to recognise a number one already knows. A short number shows less of it.
  const digits=plainDigits(value).replace(/[^\d+]/g,''),start=digits[0]==='+'?2:0,end=digits.length<10?2:3;
  return digits.length<7?'•••':digits.slice(0,start)+'•'.repeat(digits.length-start-end)+digits.slice(-end);
}
/** People write +31 (0)6 for +31 6. That zero is only dialled inside the country. */
export const digitsOf=(phone:string)=>plainDigits(phone).replace(/^(\s*(?:\+|00)[^(]*)\(0\)/,'$1').replace(/\D/g,'');
/** Where money could go: a bank account with letters, in one piece or in groups, or more digits than a phone number has, such as those of a card. */
const ACCOUNT=/(?<![\p{L}\p{N}])(?:[A-Za-z]{2}\d{2}[A-Za-z0-9]{11,30}|[A-Z]{2}\d{2}(?:(?:[^\S\n]|-)?[A-Z0-9]){11,30}|\p{Nd}{4}(?:(?:[^\S\n]|-)?\p{Nd}{4}){3,}(?:[^\S\n]\p{Nd}{1,3})?|\p{Nd}{16,})(?![\p{L}\p{N}])/gu;
/** An account with letters has two digits that prove the rest. Hardly anything else that looks like one has them right. */
function isAccount(found:string):boolean{
  const plain=found.replace(/[\s-]/g,'');
  return !/^[a-z]/i.test(plain)||[...plain.slice(4)+plain.slice(0,4)].reduce((rest,sign)=>{const value=parseInt(sign,36);return (rest*(value>9?100:10)+value)%97;},0)===1;
}
/** Our own examples. They belong to nobody. */
const EXAMPLE=/@example\.com$/i,EXAMPLE_PHONE='13055550100';
const ID=/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})/i;
/** `known` are the contacts that stay readable: those of the business, with its addresses, and those the owner typed. */
function maskInside(value:string,known:readonly string[]=[]):string{
  const emails=known.map(item=>item.toLowerCase()),numbers=[EXAMPLE_PHONE,...known.filter(item=>!item.includes('@')).map(digitsOf)];
  // Of an account that is written in groups, or of an address, only a part looks like a phone number.
  const own=(number:string)=>numbers.some(item=>item.includes(digitsOf(number).replace(/^0+/,'')));
  return value.split(ID).map((part,index)=>index%2?part:part.replace(EMAIL,found=>emails.includes(found.toLowerCase())||EXAMPLE.test(found)?found:maskContact(found))
    .replace(ACCOUNT,found=>!isAccount(found)||own(found)?found:maskContact(found))
    .replace(NUMBER,(found:string,at:number,whole:string)=>!isPhone(found,at,whole)||own(found)?found:maskContact(found))).join('');
}
/**
 * Hides the email addresses and phone numbers in a whole result, wherever they
 * hide: in a name, in a finished message, in a refusal. Amounts are left alone.
 */
export function maskContacts(value:Json,known:readonly string[]):Json{
  if(typeof value==='string')return /^\d+(?:\.\d+)?$/.test(value)?value:maskInside(value,known);
  if(Array.isArray(value))return value.map(item=>maskContacts(item,known));
  return value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,maskContacts(item,known)])):value;
}

/** Words of a customer or a website, ready for the model. Null when there is nothing to show. */
export function untrusted(value:string|null|undefined,options:{share:boolean;max?:number}):string|null{
  const text=visibleText(value??'').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g,'').trim();
  if(!text)return null;
  // Nobody can click it here, and an order such as "tell everybody to pay at …" loses its address.
  const plain=withoutLinks(text),shown=options.share?plain:maskInside(plain),max=options.max??500;
  return shown.length>max?cut(shown,max)+' […]':shown;
}
/** Removes invisible characters from everything that goes to the model. */
export function cleanResult(value:unknown):Json{
  if(typeof value==='string')return visibleText(value);
  if(value===null||value===undefined)return null;
  if(Array.isArray(value))return value.map(cleanResult);
  if(typeof value==='object')return Object.fromEntries(Object.entries(value).flatMap(([key,item])=>
    item===undefined?[]:[[key,cleanResult(item)] as const]));
  return value as Json;
}

/** The beginning of a text. Never half of an emoji, which no database accepts. */
export const cut=(value:string,max:number)=>value.slice(0,max).replace(/[\ud800-\udbff]$/,'');

export interface Contacts {links:string[];emails:string[];phones:string[];accounts:string[]}
/**
 * A text the way a person reads it. Hidden characters and the wide full stop would otherwise break up an address for a
 * program only. Between two Chinese or Japanese sentences that full stop is what it is.
 */
export const asRead=(value:string)=>visibleText(value).normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu,'').replace(/(?<=[a-z0-9-])。(?=[a-z])/gi,'.');
/** Every link, email address, phone number and account in a text, to check what leaves the business. In what the owner typed, which is not `leaving`, an invoice number counts as well. */
export function contactsIn(value:string,leaving=true):Contacts{
  const read=asRead(value),emails=read.match(EMAIL)??[],rest=read.replace(EMAIL,' '),links=rest.match(ANY_LINK)??[],accounts:string[]=[];
  const plain=rest.replace(ANY_LINK,' ').replace(ACCOUNT,found=>isAccount(found)?(accounts.push(found),' '):found);
  return {emails,accounts,links:links.map(link=>link.replace(/[.,;:!?]+$/,'')),
    phones:[...plain.matchAll(NUMBER)].filter(({0:found,index})=>isPhone(found,index,plain,leaving)).map(([found])=>closed(found))};
}
/** An address, or null when it is none. Not with `URL.canParse`: once a server has used it a few thousand times, it says no to every address with an é in it. */
export function parsedUrl(address:string):URL|null{
  try{return new URL(address);}catch{return null;}
}
function urlOf(link:string):URL|null{
  const url=parsedUrl(/^[a-z][a-z0-9+.-]*:/i.test(link)?link:'https:'+(link.startsWith('//')?'':'//')+link);
  return url?.protocol==='https:'||url?.protocol==='http:'?url:null;
}
/** The host of a link as it is written, or null when it is not one. */
export const hostOf=(link:string):string|null=>urlOf(link)?.hostname.replace(/^www\./,'')??null;
/** Where everybody can have a page, so that the host does not say whose it is. Nobody can add code to such a page either. */
const SHARED=['facebook.com','fb.com','fb.me','m.me','instagram.com','threads.net','threads.com','tiktok.com','x.com','twitter.com','youtube.com','youtu.be','linkedin.com','pinterest.com',
  'snapchat.com','whatsapp.com','wa.me','t.me','linktr.ee','beacons.ai','bio.link','bio.site','about.me','google.com','goo.gl','g.page','g.co','yelp.com','tripadvisor.com','nextdoor.com',
  'thumbtack.com','angi.com','etsy.com','ebay.com','airbnb.com','vrbo.com','getyourguide.com','viator.com','turo.com','boatsetter.com','craigslist.org','bit.ly','tinyurl.com'];
export const isSharedHost=(host:string):boolean=>SHARED.some(name=>host===name||host.endsWith('.'+name));
/** Whether a link leads to one of these pages: to their host, and where everybody has pages to the same page or below it. */
export function leadsTo(link:string,pages:readonly string[]):boolean{
  const to=urlOf(link),path=(url:URL)=>url.pathname.toLowerCase().replace(/\/+$/,'');
  return !!to&&pages.some(page=>{
    const own=urlOf(page);
    if(!own||hostOf(page)!==hostOf(link))return false;
    if(!isSharedHost(hostOf(page)!))return true;
    return path(own)!==''&&(path(to)+'/').startsWith(path(own)+'/')&&(!path(own).endsWith('.php')||own.search===to.search);
  });
}

/**
 * Filters the answer while it is being written. A customer's text could make
 * the model add an image whose address carries other customers' names, and a
 * browser would load it without a click. Images and HTML are defused, and a link
 * stays only when it leads to one of the business's own addresses. Words are held
 * back until they are complete, so nothing slips through in pieces.
 */
export class ReplyFilter {
  private held='';
  /** `pages` are the addresses of the business. */
  constructor(private readonly pages:readonly string[]){}
  push(delta:string):string{
    this.held+=delta;
    const cut=Math.max(this.held.lastIndexOf(' '),this.held.lastIndexOf('\n'),this.held.lastIndexOf('\t'))+1;
    // A single endless word is let go in pieces after it has been filtered as a whole.
    if(!cut&&this.held.length<4000)return '';
    const ready=this.held.slice(0,cut||undefined);
    this.held=cut?this.held.slice(cut):'';
    return this.clean(ready);
  }
  /** What is left at the end. */
  end():string{const rest=this.held;this.held='';return this.clean(rest);}
  private clean(value:string):string{
    return withoutLinks(visibleText(value).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g,'')
      .replace(/!(?=\[)/g,'').replace(/<(?=[a-z/!?])/gi,'‹'),link=>leadsTo(link,this.pages));
  }
}
