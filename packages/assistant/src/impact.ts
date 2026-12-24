import type {OperationBooking} from '@lumin/contracts';
import type {BusinessView} from './state';
import {instantLabel} from './time';

/**
 * Bookings a change could touch. The database refuses many changes because of
 * them without saying which, so every tool asks here first and names them.
 */

/** Confirmed bookings that are not over yet, the next one first. Empty when this deployment has no bookings. */
export async function openBookings(view:BusinessView,filter:{serviceId?:string;resourceId?:string}={}):Promise<OperationBooking[]>{
  if(!view.has('operations'))return [];
  const {bookings,now}=await view.operations();
  return bookings.filter(booking=>booking.state==='confirmed'&&Date.parse(booking.end)>Date.parse(now)&&
    (!filter.serviceId||booking.serviceId===filter.serviceId)&&(!filter.resourceId||booking.resourceId===filter.resourceId))
    .sort((a,b)=>Date.parse(a.start)-Date.parse(b.start)||a.id.localeCompare(b.id));
}
/** `LMN-000123 (Fri, Dec 25, 2026, 10:00 AM), LMN-000124 (…) and 3 more`. Never with a customer's name or words, because it ends up in errors and on cards. */
export function namedBookings(bookings:readonly Pick<OperationBooking,'reference'|'start'>[],zone:string,max=5):string{
  const shown=bookings.slice(0,max).map(booking=>booking.reference+' ('+instantLabel(booking.start,zone)+')'),more=bookings.length-shown.length;
  return shown.join(', ')+(more?' and '+more+' more':'');
}
