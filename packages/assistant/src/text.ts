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
 * Seven to fifteen digits with whatever people write between them, on one line.
 * It may stick to a word ("Tel.5551234"), but not to a capital letter, because
 * references and number plates look like that.
 */
const NUMBER=/(?<![\p{Lu}\p{N},]|[\p{Lu}\p{N}]-)\+?\(?\d(?:(?:[^\S\n]|[().\/·•\p{Pd}]){0,3}\d){6,14}(?!\p{N})/gu;
const DAY='(?:0?[1-9]|[12]\\d|3[01])',YEAR='(?:19|20)\\d\\d',DATE='(?:'+YEAR+'-\\d{2}-\\d{2}|'+DAY+'[./-]'+DAY+'[./-]'+YEAR+')(?:[^\\S\\n]+\\d{1,2})?';
/** What stands on one side of a dash that means "to": a date, a time such as 10.30, a day. */
const SIDE='(?:'+DATE+'|'+YEAR+'-\\d{2}|\\d{1,2}[./]\\d{1,2}(?:[./]\\d{2})?|'+DAY+')',TO='[^\\S\\n]*\\p{Pd}[^\\S\\n]*';
const NO_PHONE=new RegExp('^(?:'+DATE+'|'+SIDE+TO+SIDE+'|\\d{1,2}(?:\\.\\d{3}){2}|\\d+\\.\\d\\d)$','u'),FROM_TO=new RegExp('^(\\d{4})'+TO+'(\\d{4})$','u');
/** Dates, spans of time and amounts have as many digits as a phone number. "1000 - 2500" goes up, "9123-4567" does not. */
function isPhone(found:string):boolean{
  const span=FROM_TO.exec(found.trim());
  return span?span[1]!>=span[2]!:!NO_PHONE.test(found.trim());
}
const PATH="(?:\\/[^\\s<>\"')\\]]*)?",LABELS='(?<![\\p{L}\\p{N}@._-])(?:[\\p{L}\\p{N}](?:[\\p{L}\\p{N}-]{0,61}[\\p{L}\\p{N}])?\\.){1,10}';
const EXPLICIT="(?:(?<![a-z0-9+.-])[a-z][a-z0-9+.-]{0,20}:)?\\/\\/[^\\s<>\"')\\]]+|(?<![\\p{L}\\p{N}@._-])www\\.[^\\s<>\"')\\]]+";
/** What a program would turn into a link, used for text on the screen and for what the model reads. */
const LINK=new RegExp(EXPLICIT+'|'+LABELS+'(?:com|net|org|io|co|app|dev|info|biz|me|ly|gl|to|link|site|online|shop|store|page|top|xyz|club|live|aw|nl|de|fr|es|it|uk|us|ca|eu|be|pt|br|mx|cw|sr|cn|ru|in|au)'+PATH+'(?![\\p{L}\\p{N}@-])','giu');
/** Anything that could be an address, used for text that leaves the business. A missing space after a full stop counts too. */
const ANY_LINK=new RegExp(EXPLICIT+'|'+LABELS+'\\p{L}{2,24}'+PATH+'(?![\\p{L}\\p{N}@-])','giu');

/** `jane@example.com` becomes `j•••@example.com`, `+12025550101` becomes `+1•••••••101`. */
export function maskContact(value:string):string{
  const at=value.lastIndexOf('@');
  if(at>0)return value[0]+'•••'+value.slice(at);
  // The end is enough to recognise a number one already knows. A short number shows less of it.
  const digits=value.replace(/[^\d+]/g,''),start=digits[0]==='+'?2:0,end=digits.length<10?2:3;
  return digits.length<7?'•••':digits.slice(0,start)+'•'.repeat(digits.length-start-end)+digits.slice(-end);
}
export const digitsOf=(phone:string)=>phone.replace(/\D/g,'');
/** Our own examples. They belong to nobody. */
const EXAMPLE=/@example\.com$/i,EXAMPLE_PHONE='13055550100';
const ID=/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})/i;
/** `known` are the contacts that stay readable: those of the business and those the owner typed. */
function maskInside(value:string,known:readonly string[]=[]):string{
  const emails=known.map(item=>item.toLowerCase()),numbers=[EXAMPLE_PHONE,...known.filter(item=>!item.includes('@')).map(digitsOf)];
  const own=(number:string)=>numbers.some(item=>item.endsWith(digitsOf(number).replace(/^0+/,'')));
  return value.split(ID).map((part,index)=>index%2?part:part.replace(EMAIL,found=>emails.includes(found.toLowerCase())||EXAMPLE.test(found)?found:maskContact(found))
    .replace(NUMBER,found=>!isPhone(found)||own(found)?found:maskContact(found))).join('');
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
  const plain=text.replace(LINK,'(link removed)'),shown=options.share?plain:maskInside(plain),max=options.max??500;
  return shown.length>max?shown.slice(0,max)+' […]':shown;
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

export interface Contacts {links:string[];emails:string[];phones:string[]}
/**
 * A text the way a person reads it. Hidden characters and the wide full stop would otherwise break up an address for a
 * program only. Between two Chinese or Japanese sentences that full stop is what it is.
 */
export const asRead=(value:string)=>visibleText(value).normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu,'').replace(/(?<=[a-z0-9-])。(?=[a-z])/gi,'.');
/** Every link, email address and phone number in a text, to check what leaves the business. */
export function contactsIn(value:string):Contacts{
  const read=asRead(value),emails=read.match(EMAIL)??[],rest=read.replace(EMAIL,' ');
  const links=rest.match(ANY_LINK)??[];
  return {emails,links:links.map(link=>link.replace(/[.,;:!?]+$/,'')),
    phones:(rest.replace(ANY_LINK,' ').match(NUMBER)??[]).filter(isPhone).map(found=>found.trim())};
}
/** The host of a link as it is written, or null when it is not one. */
export function hostOf(link:string):string|null{
  const address=/^[a-z][a-z0-9+.-]*:/i.test(link)?link:'https:'+(link.startsWith('//')?'':'//')+link;
  if(!URL.canParse(address))return null;
  const url=new URL(address);
  return url.protocol==='https:'||url.protocol==='http:'?url.hostname.replace(/^www\./,''):null;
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
  private readonly hosts:ReadonlySet<string>;
  constructor(allowed:readonly string[]){
    this.hosts=new Set(allowed.flatMap(origin=>hostOf(origin)??[]));
  }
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
    return visibleText(value).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g,'')
      .replace(/!(?=\[)/g,'').replace(/<(?=[a-z/!?])/gi,'‹')
      .replace(LINK,(found:string,...rest)=>{
        // The full stop of the sentence, the stars of bold text and closing quotes are not part of the address.
        const link=found.replace(/[.,;:!?*_`”’»]+$/,''),host=hostOf(link),[at,whole]=rest.slice(-2) as [number,string];
        return (host&&this.hosts.has(host)?link:whole[at-1]==='('?'link removed':'(link removed)')+found.slice(link.length);
      });
  }
}
