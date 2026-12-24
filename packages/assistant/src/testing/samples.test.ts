import {expect,it} from 'vitest';
import {BUSINESS_TYPES,newBusiness,sampleBusiness} from './samples';

it('gives every kind of business a complete, valid sample',async()=>{
  expect(BUSINESS_TYPES).toHaveLength(7);
  for(const type of BUSINESS_TYPES){
    const business=await sampleBusiness(type,'2026-12-24T14:00:00.000Z'),port=business.port();
    const [calendar,operations,snapshot]=[await port.calendar!.read(null,7),await port.operations!.read(),await port.snapshot!.read()];
    expect(calendar.inventory.businessType,type).toBe(type);
    expect(calendar.inventory.services.every(service=>service.active),type).toBe(true);
    expect(snapshot.forms[0],type).toMatchObject({current:true,draftIsLive:true,site:{current:true}});
    expect(new Set(operations.bookings.map(booking=>booking.reference)).size).toBe(operations.bookings.length);
    expect((await newBusiness(type).port().inventory!.read()).services).toEqual([]);
  }
});
