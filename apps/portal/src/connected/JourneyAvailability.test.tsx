import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {SettingsError} from '@lumin/runtime-client';
import type {InventoryService} from '@lumin/contracts';
import {JourneyAvailability} from './JourneyAvailability';

const service:InventoryService={id:'island',name:'Sail',mode:'SCHEDULED_CAPACITY',active:true,description:'',
  price:12500,taxRateBp:0,durationMinutes:60,capacity:20,turnaroundMinutes:0,
  resourceId:null,categoryId:null,locationId:null,addons:[],questions:[],rental:null,detailing:null};
const snapshot={tenantId:'owner',timezone:'America/Aruba',revision:6,date:'2030-05-02',days:1,
  schedules:[{scope:'service',targetId:'island',policy:{slotIntervalMinutes:15,horizonDays:30}}],
  inventory:{tenantId:'owner',revision:2,resources:[],services:[service]}};
const available={start:'2030-05-03T17:00:00Z',end:'2030-05-03T18:00:00Z',options:[{resourceId:null,remaining:18}]};
function setup(timezone='America/Aruba'){
  const client={calendar:vi.fn().mockResolvedValue(snapshot),checkCalendar:vi.fn().mockResolvedValue(available)};
  const {unmount}=render(<JourneyAvailability tenantId="owner" service={service} client={client} disabled={false}
    workspace={{calendarRevision:6,inventoryRevision:2,timezone}}/>);
  fireEvent.click(screen.getByText('Check availability'));
  const input=screen.getByLabelText('Start time in '+timezone);
  fireEvent.change(input,{target:{value:'2030-05-03T13:00'}});
  fireEvent.change(screen.getByLabelText('Guests'),{target:{value:'6'}});
  const submit=()=>fireEvent.click(screen.getByRole('button',{name:'Check this time'}));
  return {client,submit,input,unmount};
}
afterEach(()=>{cleanup();vi.restoreAllMocks();});

it('reads only the selected business day, checks the exact UTC start and drops old results on edit',async()=>{
  const {client,submit,input}=setup();
  expect(client.calendar).not.toHaveBeenCalled();submit();
  await screen.findByText('Available');
  expect(client.calendar).toHaveBeenCalledWith('owner','2030-05-03',1);
  expect(client.checkCalendar).toHaveBeenCalledWith('owner',{serviceId:'island',start:'2030-05-03T17:00:00.000Z',
    quantity:6,periods:1,resourceId:null},snapshot);
  expect(screen.getByText(/18 seats free/)).toBeTruthy();
  fireEvent.change(input,{target:{value:'2030-05-03T14:00'}});
  expect(screen.queryByText('Available')).toBeNull();
  client.checkCalendar.mockResolvedValueOnce({...available,options:[]});submit();
  await screen.findByText('Not available');
  expect(screen.queryByText(/18 seats free/)).toBeNull();
});
it.each([{revision:9},{tenantId:'foreign'},{timezone:'UTC'},
  {inventory:{...snapshot.inventory,tenantId:'other'}},{inventory:{...snapshot.inventory,revision:99}},
  {inventory:{...snapshot.inventory,services:[]}}])('stops on stale or misdirected calendars %#',async patch=>{
  const {client,submit}=setup();client.calendar.mockResolvedValueOnce({...snapshot,...patch});submit();
  await screen.findByText(/Refresh the journey/);
  expect(client.checkCalendar).not.toHaveBeenCalled();
});
it('never confirms unreadable resources or failures and allows a fresh retry',async()=>{
  const {client,submit}=setup();
  client.checkCalendar.mockRejectedValueOnce(new SettingsError('session'))
    .mockResolvedValueOnce({...available,options:[{resourceId:'removed',remaining:1}]});
  submit();await screen.findByText(/Sign in again/);
  submit();await screen.findByText(/Refresh the journey/);
  submit();await screen.findByText('Available');expect(screen.queryByRole('alert')).toBeNull();
});
it('rejects a repeated business-local minute before requesting a check',async()=>{
  const {client,submit,input}=setup('America/Los_Angeles');
  fireEvent.change(input,{target:{value:'2030-11-03T01:30'}});submit();
  await screen.findByText(/repeated minutes/);expect(client.calendar).not.toHaveBeenCalled();
});
it('ignores a late calendar read after leaving the offering',async()=>{
  const {client,submit,unmount}=setup();
  let resolve!:(s:typeof snapshot)=>void;
  client.calendar.mockReturnValueOnce(new Promise(r=>{resolve=r;}));
  submit();await waitFor(()=>expect(client.calendar).toHaveBeenCalledTimes(1));
  unmount();resolve(snapshot);await Promise.resolve();
  expect(client.checkCalendar).not.toHaveBeenCalled();
});

it.each(['month','strip'] as const)('loads the saved business day for %s, recovers and rechecks the selected time',async design=>{
  const client={calendar:vi.fn().mockRejectedValueOnce(new SettingsError('dependency')).mockResolvedValue(snapshot),
    checkCalendar:vi.fn().mockResolvedValue(available)};
  render(<JourneyAvailability tenantId="owner" service={service} client={client} disabled={false}
    workspace={{calendarRevision:6,inventoryRevision:2,timezone:'America/Aruba'}} design={design}/>);
  expect(client.calendar).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Check availability'));
  fireEvent.click(await screen.findByText('Retry calendar'));
  const calendar=await screen.findByRole('group',{name:'Booking date calendar'});
  expect(calendar.getAttribute('data-view')).toBe(design);
  expect(client.calendar).toHaveBeenLastCalledWith('owner',null,1);
  const date=screen.getByLabelText('Booking date');
  expect(date.getAttribute('min')).toBe('2030-05-02');
  expect(date.getAttribute('max')).toBe('2030-06-01');
  fireEvent.click(screen.getByRole('button',{name:/May 3, 2030/}));
  expect((date as HTMLInputElement).value).toBe('2030-05-03');
  expect(client.checkCalendar).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Start time in America/Aruba'),{target:{value:'13:00'}});
  fireEvent.click(screen.getByText('Check this time'));
  await screen.findByText('Available');
  expect(client.calendar).toHaveBeenLastCalledWith('owner','2030-05-03',1);
  expect(client.checkCalendar).toHaveBeenCalledWith('owner',
    expect.objectContaining({start:'2030-05-03T17:00:00.000Z'}),snapshot);
  fireEvent.click(screen.getByRole('button',{name:/May 4, 2030/}));
  expect(screen.queryByText('Available')).toBeNull();
});

it('distinguishes a missing service policy from a fully booked time in the native picker',async()=>{
  const {client,submit}=setup();
  client.calendar.mockResolvedValueOnce({...snapshot,schedules:[]});
  submit();
  await screen.findByText(/Save a schedule/);
  expect(client.checkCalendar).not.toHaveBeenCalled();
  expect(screen.queryByText('Not available')).toBeNull();
});
