import {parse,defaultTreeAdapter as tree,type DefaultTreeAdapterTypes as Html} from 'parse5';
import {OwnerSetupDiscovery,type OwnerSetupFact,type BusinessType} from '@lumin/contracts';
import {FlowError} from './repository';

const clues:[BusinessType,RegExp][]=[
  ['AUTO_DETAILING',/\b(?:auto|mobile|vehicle|car) detailing\b|\bpaint correction\b/i],
  ['VEHICLE_RENTAL',/\b(?:vehicle|car|motorcycle|atv|van) rentals?\b|\brent a car\b/i],
  ['TOURS_EXPERIENCES',/\b(?:tours?|excursions?|catamarans?|charters?|snorkeling|sightseeing)\b/i],
  ['HOUSEKEEPING',/\b(?:housekeeping|house cleaning|home cleaning|maid service)\b/i],
  ['JUNK_REMOVAL',/\b(?:junk removal|junk hauling|debris removal)\b/i],
];
const clean=(text:string)=>text.replace(/[\u0000-\u001f\u007f-\u009f]/g,' ').replace(/\s+/g,' ').trim();
const attr=(el:Html.Element,name:string)=>el.attrs.find(a=>a.name===name)?.value??'';
const price=/(?:[$€£¥]|\b(?:USD|EUR|GBP|AWG|CAD)\b)\s*\d|\d\s*(?:[$€£¥]|\b(?:USD|EUR|GBP|AWG|CAD)\b)/i;
const action=/\b(?:reserve|book|check availability|request a quote|schedule|buy tickets)\b/i;
const currencyMarker=/[$€£¥]|\b(?:USD|EUR|GBP|AWG|CAD)\b/gi;
const rangeTerms=/\b(?:from|starting|up to|approx|or)\b|\d\s*[-–—]\s*\d/i;
const plainEmail=/[a-z0-9.!#$%&'*+/=?^_{|}~-]{1,64}@[a-z0-9.-]{1,253}\.[a-z]{2,63}\b/gi;

/** Extract bounded evidence, never instructions or executable site markup.
 * Framer sites and other static pages use the same public HTTPS reader.
 * No scripts, linked resources, hidden form values, or computed prices. */
export function extractOwnerSetupDiscovery(websiteUrl:string,html:string):OwnerSetupDiscovery{
  const doc=parse(html);
  const root=doc.childNodes.filter(tree.isElementNode).find(n=>n.tagName==='html');
  const head=root?.childNodes.filter(tree.isElementNode).find(n=>n.tagName==='head');
  const body=root?.childNodes.filter(tree.isElementNode).find(n=>n.tagName==='body');
  const names=new Set<string>(),titles=new Set<string>(),themes=new Set<string>();
  for(const el of head?.childNodes.filter(tree.isElementNode)??[]){
    const content=clean(attr(el,'content'));
    if(el.tagName==='meta'&&attr(el,'property').toLowerCase()==='og:site_name'&&content)names.add(content);
    if(el.tagName==='title'){
      const title=clean(el.childNodes.filter(tree.isTextNode).map(n=>n.value).join(''));
      if(title)titles.add(title);
    }
    if(el.tagName==='meta'&&attr(el,'name').toLowerCase()==='theme-color'&&/^#[a-f0-9]{3}(?:[a-f0-9]{3})?$/i.test(content))themes.add(content);
  }

  const offers=new Set<string>(),contact=new Set<string>(),locations=new Set<string>();
  const prices=new Set<string>(),booking=new Set<string>(),text:string[]=[];
  // Cap traversal depth even for an adversarially nested HTML document.
  function scan(el:Html.Element,depth:number,inPriceLine=false):string{
    if(depth>64||['script','style','template','noscript','svg','textarea','select','iframe','object','input'].includes(el.tagName)
      ||el.attrs.some(a=>a.name==='hidden')||attr(el,'aria-hidden')==='true'
      ||/(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(attr(el,'style')))return '';
    const parts:string[]=[];
    const priceLine=['p','li','td','dt','dd','h2','h3','h4'].includes(el.tagName)||
      (el.tagName==='div'&&!el.childNodes.some(child=>tree.isElementNode(child)&&/^(?:div|p|ol|ul|table|section|article|h[1-6])$/.test(child.tagName)));
    for(const child of el.childNodes){
      if(tree.isTextNode(child)){
        const value=clean(child.value);
        if(value){parts.push(value);text.push(value);}
        if(value.includes('@'))for(const address of value.match(plainEmail)??[])contact.add(address);
      }else if(tree.isElementNode(child)){
        const value=scan(child,depth+1,inPriceLine||priceLine);
        if(value)parts.push(value);
      }
    }
    const label=parts.join(' ');
    if(!label)return '';
    if(el.tagName==='address'||/^(?:streetAddress|addressLocality|address|location)$/i.test(attr(el,'itemprop')))locations.add(label);
    if(el.tagName==='a'&&/^(?:tel:|mailto:)/i.test(attr(el,'href'))){
      const destination=clean(attr(el,'href').replace(/^[^:]+:/,'').split(/[?#]/)[0]??'');
      if(destination)contact.add(destination);
    }
    if(['a','button'].includes(el.tagName)&&action.test(label))booking.add(label);
    if(/^(?:h2|h3|h4)$/.test(el.tagName)&&label.length<=140&&!action.test(label)&&!price.test(label)
      &&!/^(?:about us|contact us|our services|services|menu|faq|testimonials|reviews|our team|contact|about|pricing|our prices)$/i.test(label))offers.add(label);
    // Preserve rate, basis, and qualifiers as a single piece of evidence.
    if(!inPriceLine&&price.test(label)&&(priceLine
      ||(!el.childNodes.some(tree.isElementNode)&&!['html','body'].includes(el.tagName))))prices.add(label);
    return label;
  }
  if(body)scan(body,0);
  const evidence=[...names,...titles,...text].join(' ');
  const types=clues.filter(([,pattern])=>pattern.test(evidence)).map(([key])=>key);
  const facts:OwnerSetupFact[]=[];
  const add=(key:OwnerSetupFact['key'],values:Set<string>,ambiguous=false)=>{
    if(!values.size)return;
    const raw=[...values].join(' / '),max=key==='name'?200:400;
    const value=raw.slice(0,max).replace(/[\ud800-\udbff]$/,'').trim();
    if(value)facts.push({key,value,status:ambiguous||raw.length>max?'ambiguous':'proposed'});
  };
  const displayNames=names.size?names:titles;
  add('name',displayNames,displayNames.size>1);
  add('type',new Set(types),types.length>1);
  add('location',locations,locations.size>1);
  add('contact',contact);
  add('offerings',offers);
  add('pricing',prices,prices.size>1||[...prices].some(s=>rangeTerms.test(s)||(s.match(currencyMarker)?.length??0)>1));
  add('language',booking);
  add('design',themes,themes.size>1);
  if(!facts.length)throw new FlowError('NOT_AVAILABLE');
  const result=OwnerSetupDiscovery.safeParse({websiteUrl,facts});
  if(!result.success)throw new FlowError('NOT_AVAILABLE');
  return result.data;
}
