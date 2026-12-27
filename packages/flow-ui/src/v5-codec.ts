import {appearanceSchema, type Appearance} from './v5-appearance';
import {readFormDesign} from './BookingCard';

// This order is a wire format. New properties require an explicit format version.
// Public links are snapshots, never pointers to a mutable private draft.
const keys = [
  'theme','accent','layout','width','font','titleWeight','bodyWeight','titleSize','descriptionSize','priceSize','labelSize','lineHeight',
  'imageFit','imagePosition','imageRatio','blur','softness','imageRadius','imageShadow','radius','transparency','shadow',
  'buttonRadius','buttonHeight','buttonFill','buttonWeight','buttonShadow','hover',
  'fieldStyle','fieldRadius','fieldHeight','fieldBorder','labelPosition','focusColor',
  'optionStyle','selection','choiceLayout','choiceRadius','choicePadding','choicePrice','optionImage',
  'calendar','dayRadius','slots','selectedDate','unavailableDate','legend',
  'checkout','summary','total','paymentSurface','panelRadius','indicator','progressLabel',
  'trackHeight','glow','motion','intensity','duration','selectedBorder','focusOutline','disabledOpacity','error','responsive',
] as const satisfies readonly (keyof Appearance)[];
const id = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export function encodeAppearance(input: Appearance, logoId?: string) {
  const value=appearanceSchema.parse(input);
  if (logoId!==undefined&&!id.test(logoId)) throw Error('Invalid media reference');
  // All supported choices are ASCII. Encoding removes quotes and markup delimiters from links.
  const payload=JSON.stringify([1,...keys.map(key=>value[key]),logoId??null]);
  const hash='#bl5-'+btoa(payload).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  if(hash.length>1800)throw Error('Appearance is too large');
  return hash;
}

export function decodeAppearance(raw:string):{value:Appearance;logoId?:string}|null{
  if(typeof raw!=='string'||raw.length>1800||!/^#bl5-[a-zA-Z0-9_-]+$/.test(raw))return null;
  try{
    const fields:unknown=JSON.parse(atob(raw.slice(5).replaceAll('-','+').replaceAll('_','/')));
    if(!Array.isArray(fields)||fields[0]!==1||fields.length!==keys.length+2)return null;
    const logoId=fields.at(-1);
    if(logoId!==null&&(typeof logoId!=='string'||!id.test(logoId)))return null;
    const value=appearanceSchema.parse(Object.fromEntries(keys.map((key,i)=>[key,fields[i+1]])));
    if(encodeAppearance(value,logoId??undefined)!==raw)return null;
    return {value,...(logoId?{logoId}:{})};
  }catch{return null;}
}

export function installationAppearance(fragment:string){
  const [hash,legacy,extra]=fragment.split('~');
  const settings=hash?decodeAppearance(hash):null;
  if(!settings||settings.logoId||extra!==undefined)return null;
  const guided=legacy?readFormDesign('#bl1-'+legacy):null;
  if(legacy!==undefined&&!guided)return null;
  return {value:settings.value,guided};
}
export function installationFragment(appearance:Appearance,legacy?:string){
  if(legacy!==undefined&&!readFormDesign(legacy))throw Error('Invalid guided settings');
  return encodeAppearance(appearance)+(legacy?'~'+legacy.slice(5):'');
}
