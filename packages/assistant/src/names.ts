import {SPELLED} from './reference';

/**
 * Whether two names most likely mean the same service. `Deep clean`, `deep cleaning` and `Deep claen` do, as do `Two-day trip`
 * and `2-day trip`. `Office 1` and `Office 2`, `Small van` and `Large van`, or `Premium` and `Premium+` do not.
 */
const FILLING=new Set(['a','an','the','and','of','for','with','our','service','services']);
const stem=(word:string)=>word.length<4?word:word.replace(word.length>6?/(?:(?<=sh|ch|x|ss)es|ings?|(?<!s)s)$/:/(?:(?<=sh|ch|x|ss)es|(?<!s)s)$/,'');
function wordsOf(name:string):string[]{
  // Only the accents of Latin, Greek and Cyrillic letters. In other scripts a mark can be a vowel, so another word.
  const words=name.normalize('NFKD').replace(/[\u0300-\u036f'’`]/g,'').toLowerCase().replace(/\+/g,' plus ').match(/[\p{L}\p{M}]+|\d+(?:[.,]\d+)?/gu)??[];
  const telling=words.map(word=>String(SPELLED[word]??word)).filter(word=>!FILLING.has(word));
  return (telling.length?telling:words).map(stem);
}
/** One letter more or less, or two that have changed places. Another letter in the same place is often another word, such as truck and trunk. */
function slip(a:string,b:string):boolean{
  const [short,long]=a.length<=b.length?[a,b]:[b,a];
  if(short.length<5||long.length-short.length>1||!/^[a-z]+$/.test(a+b))return false;
  let at=0;
  while(at<short.length&&short[at]===long[at])at++;
  return long.length>short.length?short.slice(at)===long.slice(at+1):short.slice(at,at+2)===long[at+1]!+long[at]!&&short.slice(at+2)===long.slice(at+2);
}
export function alike(one:string,other:string):boolean{
  const [a,b]=[wordsOf(one),wordsOf(other)];
  if(!a.length||a.length!==b.length)return !a.length&&!b.length&&one.trim()===other.trim();
  // A trip from one place to another is not the way back. Otherwise the order of the words does not matter.
  const ways=a.includes('to')||a.includes('from'),left=ways?b.filter((word,index)=>word!==a[index]):[...b];
  const rest=a.filter((word,index)=>{
    if(ways)return word!==b[index];
    const at=left.indexOf(word);
    if(at>=0)left.splice(at,1);
    return at<0;
  });
  return !rest.length||rest.length===1&&slip(rest[0]!,left[0]!);
}
