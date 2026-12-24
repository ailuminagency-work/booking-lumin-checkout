import type {OperationBooking} from '@lumin/contracts';
import type {BusinessView} from './state';
import {instantLabel} from './time';
import type {ToolContext} from './types';

/**
 * Bookings a change could touch. The database refuses many changes because of
 * them without saying which, so every tool asks here first and names them.
 */

/** Confirmed bookings that are not over yet, the next one first. Empty when this deployment has no bookings. */
export async function openBookings(view:BusinessView,filter:{serviceId?:string;resourceId?:string}={}):Promise<OperationBooking[]>{
  if(!view.has('operations'))return [];
  const {bookings,now}=await view.operations();
  // Reading dates takes the longest, and this can be asked for each of a hundred services with thousands of bookings.
  return bookings.filter(booking=>(!filter.serviceId||booking.serviceId===filter.serviceId)&&(!filter.resourceId||booking.resourceId===filter.resourceId)&&
    booking.state==='confirmed'&&Date.parse(booking.end)>Date.parse(now))
    .sort((a,b)=>Date.parse(a.start)-Date.parse(b.start)||a.id.localeCompare(b.id));
}
/** Whose booking it is, with a harmless name, for a card. Null when the provider has refused what customers wrote, because the model reads the card. */
export const whoseBooking=(context:Pick<ToolContext,'guest'>)=>({customer}:Pick<OperationBooking,'customer'>):string|null=>
  context.guest('a')==='a'?context.guest(customer.name,80):null;
/**
 * `LMN-000123 (Fri, Dec 25, 2026, 10:00 AM), LMN-000124 (…) and 3 more`, because it ends up in errors. Only what is written for
 * a card or the model says `whose` they are, see `whoseBooking`: `LMN-000123 of Maria Lopez (…)`.
 */
export function namedBookings<T extends Pick<OperationBooking,'reference'|'start'>>(bookings:readonly T[],zone:string,whose?:(booking:T)=>string|null):string{
  const shown=bookings.slice(0,5).map(booking=>{
    const name=whose?.(booking);
    return booking.reference+(name?' of '+name:'')+' ('+instantLabel(booking.start,zone)+')';
  }),more=bookings.length-shown.length;
  return shown.join(', ')+(more?' and '+more+' more':'');
}
