import {afterEach,describe,expect,it} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import type {OperationBooking,OwnerOperations} from '@lumin/contracts';
import {BookingIndex,newOperationBookingFilters} from './OperationBookings';

afterEach(cleanup);
const id=(n:number)=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const time='2026-12-11T08:00:00.000Z',end='2026-12-12T08:00:00.000Z';
const contact={name:'Synthetic Owner Test',email:'guest@example.test',phone:null};
const money=(amount:number)=>({amount,currency:'USD'});
const booking:OperationBooking={
  id:id(1),reference:'Test 001',revision:6,state:'confirmed',phase:'UPCOMING',actions:['pickup','reschedule','cancel','extend','note'],
  customerId:id(2),customer:contact,serviceId:id(3),serviceName:'Day rental',mode:'DATE_RANGE_RESOURCE',start:time,end,
  location:'Main office',resourceId:id(4),resourceName:'Blue van',category:'Van',quantity:1,answers:[{label:'Driver',value:'Guest'}],
  pricing:{lines:[],total:money(15000),tax:money(0),subtotal:money(15000),deposit:money(0)},paymentState:'succeeded',paid:15000,
  provider:'test',paymentId:id(5),quoteId:id(6),versionId:id(7),pickupAt:null,returnAt:null,startOdometer:null,endOdometer:null,
  odometer:123,maintenanceAt:null,maintenanceDue:false,turnaroundUntil:null,periods:1,periodMinutes:1440,maxPeriods:4,
  history:[{action:'confirmed',at:time,note:null}],
};
const second:OperationBooking={...booking,id:id(11),reference:'Test 002',state:'cancelled',start:'2026-12-14T08:00:00.000Z',
  end:'2026-12-15T08:00:00.000Z'};
const data:OwnerOperations={tenantId:id(9),timezone:'America/New_York',now:time,bookings:[booking,second],leads:[],
  customers:[{...contact,id:booking.customerId}],services:[{id:booking.serviceId,name:booking.serviceName,active:true,website:null}],receipt:null};

function renderList(){
  render(<MemoryRouter><BookingIndex data={data}/></MemoryRouter>);
  return screen.getByTestId('operations-list');
}
const set=(list:HTMLElement,name:string,value:string)=>fireEvent.change(within(list).getByLabelText(name),{target:{value}});

describe('connected bookings list: Clear filters',()=>{
  it('retains filters on return to the list, but a new owner scope has no prior customer search',()=>{
    const memory=newOperationBookingFilters();
    const view=render(<MemoryRouter><BookingIndex data={data} rememberedFilters={memory}/></MemoryRouter>);
    const list=screen.getByTestId('operations-list');
    set(list,'Search bookings','Test 001');
    set(list,'Booking state','confirmed');
    set(list,'Scheduled date','2026-12-11');
    set(list,'Offering',booking.serviceId);
    set(list,'Sort by','latest');
    expect(within(list).getByRole('status')).toHaveTextContent('1 of 2 bookings');
    view.unmount();
    const returning=render(<MemoryRouter><BookingIndex data={data} rememberedFilters={memory}/></MemoryRouter>);
    for(const [name,value] of [['Search bookings','Test 001'],['Booking state','confirmed'],['Scheduled date','2026-12-11'],['Offering',booking.serviceId],['Sort by','latest']] as const){
      expect(screen.getByLabelText(name)).toHaveValue(value);
    }
    returning.unmount();
    render(<MemoryRouter><BookingIndex data={data} rememberedFilters={newOperationBookingFilters()}/></MemoryRouter>);
    expect(screen.getByLabelText('Search bookings')).toHaveValue('');
    expect(screen.getByLabelText('Booking state')).toHaveValue('');
  });
  it('hands the keyboard to the first filter instead of dropping it to the page body',()=>{
    const list=renderList();
    set(list,'Search bookings','Test');
    set(list,'Booking state','confirmed');
    set(list,'Scheduled date','2026-12-11');
    set(list,'Offering',booking.serviceId);
    expect(within(list).getByRole('status')).toHaveTextContent('1 of 2 bookings');
    const clear=within(list).getByRole('button',{name:'Clear filters'});
    clear.focus();
    fireEvent.click(clear);
    expect(within(list).queryByRole('button',{name:'Clear filters'})).toBeNull();
    for(const name of ['Search bookings','Booking state','Scheduled date','Offering'])expect(within(list).getByLabelText(name)).toHaveValue('');
    expect(within(list).getByRole('status')).toHaveTextContent('2 of 2 bookings');
    expect(within(list).getByLabelText('Search bookings')).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
  });

  it('does the same from an empty result, and keeps the sort order the owner chose',()=>{
    const list=renderList();
    set(list,'Sort by','latest');
    set(list,'Search bookings','does not match');
    expect(within(list).getByRole('status')).toHaveTextContent('No bookings match these filters.');
    const clear=within(list).getByRole('button',{name:'Clear filters'});
    clear.focus();
    fireEvent.click(clear);
    expect(within(list).getByLabelText('Search bookings')).toHaveFocus();
    expect(within(list).getByLabelText('Sort by')).toHaveValue('latest');
    expect(within(list).getAllByRole('link').map(link=>link.textContent)).toEqual(['Test 002','Test 001']);
  });
});
