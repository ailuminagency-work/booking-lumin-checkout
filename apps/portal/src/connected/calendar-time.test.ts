import {describe,it,expect} from 'vitest';
import type {CalendarEvent} from '@lumin/contracts';
import {toInstant,instantLabel,occursOn,changeDay} from './calendar-time';
const zone='America/New_York';
describe('calendar wall dates and booking instants',()=>{
  it.each(['2027-03-14T02:30','2027-11-07T01:30','2027-02-29T12:30','2027-03-14T24:00',''])(
    'refuses ambiguity, gap or invalid date %s',value=>expect(toInstant(value,zone)).toBeNull());
  it('handles partial-hour offsets and local clock transitions',()=>{
    expect(toInstant('2027-01-01T00:30','Asia/Kathmandu')).toBe('2026-12-31T18:45:00.000Z');
    expect(toInstant('2027-04-04T01:40','Australia/Lord_Howe')).toBeNull();
    expect(toInstant('2027-03-14T03:00',zone)).toBe('2027-03-14T07:00:00.000Z');
    expect(toInstant('2027-03-14T01:00',zone)).toBe('2027-03-14T06:00:00.000Z');
    expect(instantLabel('2027-11-07T05:30:00Z',zone)).not.toEqual(instantLabel('2027-11-07T06:30:00Z',zone));
  });
  it('projects the same UTC range across different business days without an extra midnight event',()=>{
    const event:CalendarEvent={id:'x',serviceId:null,resourceId:null,bookingId:null,kind:'closure',quantity:0,
      label:'Closure',start:'2027-03-14T04:30:00.000Z',end:'2027-03-16T04:00:00.000Z'};
    expect([0,1,2,3].map(i=>occursOn(event,changeDay('2027-03-13',i),zone))).toEqual([true,true,true,false]);
    expect([0,1,2,3].map(i=>occursOn(event,changeDay('2027-03-13',i),'UTC'))).toEqual([false,true,true,true]);
    expect(changeDay('2028-03-01',-1)).toBe('2028-02-29');
  });
});
