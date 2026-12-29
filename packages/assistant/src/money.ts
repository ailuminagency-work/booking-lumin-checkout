import {formatMoney,minorUnitFactor} from '@lumin/contracts';

/**
 * The model works with prices the way an owner says them ("120", "49.50").
 * Only this file converts them, on the decimal text, so no amount is ever
 * multiplied or rounded in floating point.
 */
export const PRICE_PATTERN=/^\d{1,9}(?:\.\d{1,4})?$/;

/** Exact minor units, or null when the text is not an amount this currency can hold. */
export function toMinor(value:string,currency:string):number|null{
  if(!PRICE_PATTERN.test(value))return null;
  const digits=String(minorUnitFactor(currency)).length-1;
  const [whole,fraction='']=value.split('.');
  // 12.50 is fine for a currency without decimals only if nothing is lost.
  if(/[1-9]/.test(fraction.slice(digits)))return null;
  const amount=Number(whole+fraction.slice(0,digits).padEnd(digits,'0'));
  return Number.isSafeInteger(amount)?amount:null;
}
/** The exact decimal text of an amount, for reading back to the model. */
export function fromMinor(amount:number,currency:string):string{
  const digits=String(minorUnitFactor(currency)).length-1;
  if(!digits)return String(amount);
  const text=String(Math.abs(amount)).padStart(digits+1,'0');
  return (amount<0?'-':'')+text.slice(0,-digits)+'.'+text.slice(-digits);
}
/** What the owner sees, always with the currency code: `USD 120.00`. */
export function priceLabel(amount:number,currency:string):string{
  return formatMoney({amount,currency},'en-US','code').replace(/\u00a0/g,' ');
}

export const PERCENT_PATTERN=/^\d{1,3}(?:\.\d{1,2})?$/;
/** `7.25` percent is 725 basis points. Null when out of range. */
export function toBasisPoints(value:string):number|null{
  if(!PERCENT_PATTERN.test(value))return null;
  const [whole,fraction='']=value.split('.');
  const points=Number(whole+fraction.padEnd(2,'0'));
  return points<=10000?points:null;
}
export function percentLabel(points:number):string{
  return String(Math.floor(points/100))+(points%100?'.'+String(points%100).padStart(2,'0').replace(/0$/,''):'')+'%';
}
