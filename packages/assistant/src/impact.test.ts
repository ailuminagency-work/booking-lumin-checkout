import {describe,expect,it} from 'vitest';
import {namedBookings,openBookings} from './impact';
import {realView} from './state';
import {PracticeBusiness} from './testing/business';

const start=()=>{const business=new PracticeBusiness('HOUSEKEEPING');return {business,services:['Standard clean','Deep clean'].map(name=>business.addService({name})) as [string,string]};};

describe('upcoming bookings',()=>{
  it('of one service come in their order, and the dates of all the others are not even read',async()=>{
    const {business,services:[mine,other]}=start(),port=business.port(),{read}=port.operations!,dates:string[]=[];
    const later=business.addBooking(mine,'2026-12-30T15:00:00.000Z'),sooner=business.addBooking(mine,'2026-12-28T15:00:00.000Z');
    business.addBooking(mine,'2026-12-20T15:00:00.000Z');
    business.addBooking(mine,'2026-12-29T15:00:00.000Z',{state:'cancelled'});
    for(let n=0;n<50;n++)business.addBooking(other,'2026-12-28T15:00:00.000Z');
    port.operations!.read=async(...input)=>{
      const seen=await read(...input);
      return {...seen,bookings:seen.bookings.map(({end,...booking})=>({...booking,get end(){dates.push(booking.serviceId);return end;}}))};
    };
    expect((await openBookings(realView(port),{serviceId:mine})).map(({id})=>id)).toEqual([sooner.id,later.id]);
    expect(new Set(dates)).toEqual(new Set([mine]));
  });
  it('are named by their reference, by whose they are only where that is asked for, and the rest is counted',()=>{
    const {business,services:[mine]}=start(),bookings=Array.from({length:7},()=>business.addBooking(mine,'2026-12-25T15:00:00.000Z')),[{reference}]=bookings as [typeof bookings[number]];
    const when='(Fri, Dec 25, 2026, 10:00 AM)',zone='America/New_York';
    expect(namedBookings(bookings.slice(0,1),zone)).toBe(reference+' '+when);
    expect(namedBookings(bookings.slice(0,1),zone,({customer})=>customer.name)).toBe(reference+' of Maria Lopez '+when);
    expect(namedBookings(bookings.slice(0,1),zone,()=>null)).toBe(reference+' '+when);
    expect(namedBookings(bookings,zone)).toBe(bookings.slice(0,5).map(booking=>booking.reference+' '+when).join(', ')+' and 2 more');
  });
});
