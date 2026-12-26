import {contactsIn,digitsOf,leadsTo} from '../text';
import type {BusinessView} from '../state';
import {CannotPropose,type ToolContext} from '../types';

/**
 * Words that customers will read may only name contacts of the business itself
 * and those the owner typed, because a customer's note could ask the model to
 * pass on a link, an address or a number. Everything else is refused. Returns
 * the contacts that only the owner's own words allow, for the card.
 * `person` is who gets a message: their own details may stand in it.
 */
export async function ownContactsOnly(context:ToolContext,words:string,options:{view?:BusinessView;person?:{email:string;phone:string|null}|null}={}):Promise<string[]>{
  const found=contactsIn(words);
  if(!Object.values(found).some(list=>list.length))return [];
  const view=options.view??context.planned,settings=view.has('settings')?await view.settings():null,{forms}=view.has('snapshot')?await view.snapshot():{forms:[]};
  const {person}=options,typed=contactsIn(context.ownerText,false);
  const pages=[settings?.websiteUrl,settings?.setupWebsiteUrl,...forms.flatMap(form=>[form.origin,form.site?.origin])].filter(page=>!!page) as string[];
  const mail=[settings?.email,person?.email].map(value=>value?.toLowerCase()),numbers=(phones:(string|null|undefined)[])=>phones.map(phone=>digitsOf(phone??'')).filter(Boolean);
  const isOneOf=(phone:string,known:string[])=>known.some(number=>number.endsWith(digitsOf(phone).replace(/^0+/,'')));
  // The postal code in an address of the business can look like a phone number.
  const own=numbers([settings?.phone,person?.phone]),said=numbers(typed.phones),places=numbers(settings?.locations.map(({address})=>address)??[]);
  const strange=[...new Set([...found.links.filter(link=>!leadsTo(link,pages)),...found.emails.filter(email=>!mail.includes(email.toLowerCase())),
    ...found.phones.filter(phone=>!isOneOf(phone,own)&&!places.some(place=>place.includes(digitsOf(phone)))),...found.accounts])];
  const refused=strange.filter(item=>!typed.links.some(link=>samePage(link,item))&&!typed.emails.some(email=>email.toLowerCase()===item.toLowerCase())
    &&!(found.phones.includes(item)&&isOneOf(item,said))&&!(found.accounts.includes(item)&&digitsOf(context.ownerText).includes(digitsOf(item))));
  if(refused.length)throw new CannotPropose('The text contains '+refused.join(', ')+', which is not a contact of this business. Use only the contacts from the business details. '+
    'If the owner wants this one, they have to type it themselves. If it is not meant as a link, put a space after the full stop.');
  return strange;
}
const samePage=(a:string,b:string)=>{
  const [one,other]=[a,b].map(link=>link.toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//,'').replace(/^www\./,'').replace(/\/$/,''));
  return one===other;
};
