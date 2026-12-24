import {visibleText} from '@lumin/contracts';
import type {Json} from './types';

/**
 * Text written by customers and by websites passes through the model and can
 * end up on an approval card, in an answer or in a message to somebody else.
 * Everything that must never get through is caught here, in code.
 */

const EMAIL=/[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
// At least seven digits, as people write phone numbers. Dates and prices do not match.
const PHONE=/(?<![\p{L}\p{N}.,-])\+?\(?\d(?:[ ().\/-]{0,2}\d){6,14}(?![\p{L}\p{N}])/gu;
const isDate=(value:string)=>/^\d{4}-\d{2}-\d{2}/.test(value)||/^\d{1,2}[./-]\d{1,2}[./-]\d{4}/.test(value);
const PATH="(?:\\/[^\\s<>\"')\\]]*)?",LABELS='(?<![\\p{L}\\p{N}@._-])(?:[\\p{L}\\p{N}](?:[\\p{L}\\p{N}-]*[\\p{L}\\p{N}])?\\.)+';
const EXPLICIT="(?:[a-z][a-z0-9+.-]*:)?\\/\\/[^\\s<>\"')\\]]+|(?<![\\p{L}\\p{N}@._-])www\\.[^\\s<>\"')\\]]+";
/** What a program would turn into a link, used for answers on the screen. */
const LINK=new RegExp(EXPLICIT+'|'+LABELS+'(?:com|net|org|io|co|app|dev|info|biz|me|ly|gl|to|link|site|online|shop|store|page|top|xyz|club|live|aw|nl|de|fr|es|it|uk|us|ca|eu|be|pt|br|mx|cw|sr|cn|ru|in|au)'+PATH+'(?![\\p{L}\\p{N}-])','giu');
/** Anything that could be an address, used for text that leaves the business. A missing space after a full stop counts too. */
const ANY_LINK=new RegExp(EXPLICIT+'|'+LABELS+'\\p{L}{2,24}'+PATH+'(?![\\p{L}\\p{N}-])','giu');

/** `jane@example.com` becomes `j•••@example.com`, `+12025550101` becomes `+1•••••••101`. */
export function maskContact(value:string):string{
  const at=value.lastIndexOf('@');
  if(at>0)return value[0]+'•••'+value.slice(at);
  const digits=value.replace(/[^\d+]/g,'');
  return digits.length<7?'•••':digits.slice(0,2)+'•'.repeat(digits.length-5)+digits.slice(-3);
}
const maskInside=(value:string)=>value.replace(EMAIL,maskContact).replace(PHONE,found=>isDate(found)?found:maskContact(found));

/** Words of a customer or a website, ready for the model. Null when there is nothing to show. */
export function untrusted(value:string|null|undefined,options:{share:boolean;max?:number}):string|null{
  const text=visibleText(value??'').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g,'').trim();
  if(!text)return null;
  const shown=options.share?text:maskInside(text),max=options.max??500;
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
/** Every link, email address and phone number in a text, to check what leaves the business. */
export function contactsIn(value:string):Contacts{
  const emails=value.match(EMAIL)??[],rest=value.replace(EMAIL,' ');
  const links=rest.match(ANY_LINK)??[];
  return {emails,links:links.map(link=>link.replace(/[.,;:!?]+$/,'')),
    phones:(rest.replace(ANY_LINK,' ').match(PHONE)??[]).filter(found=>!isDate(found)).map(found=>found.trim())};
}
export const digitsOf=(phone:string)=>phone.replace(/\D/g,'');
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
      .replace(LINK,(link:string,...rest)=>{
        const host=hostOf(link),[at,whole]=rest.slice(-2) as [number,string];
        return host&&this.hosts.has(host)?link:whole[at-1]==='('?'link removed':'(link removed)';
      });
  }
}
