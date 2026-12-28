import {decodeAppearance,encodeAppearance,type Appearance} from '@lumin/workflow';
import {readFormDesign} from './BookingCard';

export {decodeAppearance,encodeAppearance} from '@lumin/workflow';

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
