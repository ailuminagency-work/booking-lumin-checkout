import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {ConnectedOverview} from './ConnectedOverview';
const bookings=[{id:'11111111-1111-4111-8111-111111111111',tenant_id:'22222222-2222-4222-8222-222222222222',reference:'VISIBLE-BOOKING',state:'confirmed',slot_start:'2030-01-01T12:00:00Z',created_at:'2030-01-01T10:00:00Z'}];
const services=[{id:'33333333-3333-4333-8333-333333333333',tenant_id:bookings[0]!.tenant_id,name:'Service',currency:'USD',duration_minutes:60,base_price:100,active:true}];
afterEach(()=>{cleanup();vi.useRealTimers();});
it('shows only explicitly bounded loaded facts, no fabricated revenue or provider status',()=>{render(<MemoryRouter><ConnectedOverview bookings={bookings} services={services} loading={false} readFailures={{bookings:false,services:false}}/></MemoryRouter>);expect(screen.getByRole('heading',{level:1})).toHaveTextContent('Dashboard');expect(screen.getByText('Latest records, up to 100.')).toBeTruthy();expect(screen.getByRole('link',{name:'VISIBLE-BOOKING'})).toHaveAttribute('href','/bookings/'+bookings[0]!.id);expect(screen.queryByText('Providers inactive')).toBeNull();expect(screen.queryByText(/revenue/i)).toBeNull();});
it.each([{loading:true,readFailures:{bookings:false,services:false}},{loading:false,readFailures:{bookings:true,services:true}}])('never represents unverified data as zero or exposes retained rows %#',props=>{render(<MemoryRouter><ConnectedOverview bookings={bookings} services={services} {...props}/></MemoryRouter>);expect(screen.queryByRole('link',{name:'VISIBLE-BOOKING'})).toBeNull();expect(screen.getByRole('status')).toBeTruthy();const summaries=document.querySelector('.workspace-summary')!;expect([...summaries.querySelectorAll('strong')].map(x=>x.textContent)).not.toContain('0');expect(within(summaries as HTMLElement).queryByText('1')).toBeNull();});
it('empty successful reads are distinct from failures',()=>{render(<MemoryRouter><ConnectedOverview bookings={[]} services={[]} loading={false} readFailures={{bookings:false,services:false}}/></MemoryRouter>);expect(screen.getByRole('heading',{name:'No bookings loaded'})).toBeTruthy();expect(screen.getAllByText('0')).toHaveLength(2);});

const counts = {
 tenantId:bookings[0]!.tenant_id,timezone:'America/Los_Angeles',localDate:'2030-01-01',
 today:{confirmed:104,completed:1,cancelled:0},week:{confirmed:115,completed:2,cancelled:5},month:{confirmed:204,completed:7,cancelled:8},
};

it('highlights the earliest future confirmed appointment rather than the newest, a tentative request, or a past booking',()=>{
 vi.useFakeTimers();
 vi.setSystemTime(new Date('2030-01-01T10:00:00Z'));
 const invalid={...bookings[0]!,id:'invalid',reference:'INVALID-DATE',slot_start:'unavailable'};
 const later={...bookings[0]!,id:'later',reference:'LATER-CONFIRMED',slot_start:'2030-01-01T20:00:00Z'};
 const past={...bookings[0]!,id:'past',reference:'PAST-CONFIRMED',slot_start:'2030-01-01T09:00:00Z'};
 const request={...bookings[0]!,id:'unconfirmed',reference:'EARLIER-REQUEST',state:'pending_payment',slot_start:'2030-01-01T10:15:00Z'};
 render(<MemoryRouter><ConnectedOverview bookings={[later,request,past,invalid,...bookings]} services={services}
   periodCounts={counts} loading={false} readFailures={{bookings:false,services:false}}/></MemoryRouter>);
 const next=screen.getByRole('region',{name:'Next confirmed booking'});
 expect(within(next).getByText('VISIBLE-BOOKING')).toBeVisible();
 expect(within(next).getByText(/4:00 AM PST/)).toHaveAttribute('datetime',bookings[0]!.slot_start);
 expect(within(next).getByRole('link',{name:'Open next booking'})).toHaveAttribute('href','/bookings/'+bookings[0]!.id);
 const table=screen.getByRole('table',{name:/scheduled start in America/});
 expect(within(table).getByRole('row',{name:'Day 104 1 0'})).toBeVisible();
 act(()=>vi.advanceTimersByTime(2*60*60*1000+2));
 expect(within(next).getByText('LATER-CONFIRMED')).toBeVisible();
});

it('keeps scheduled periods explicitly anchored to the recorded calendar date after midnight',()=>{
 vi.useFakeTimers();
 vi.setSystemTime(new Date('2030-01-02T07:59:00Z'));
 render(<MemoryRouter><ConnectedOverview bookings={[]} services={services}
  periodCounts={counts} loading={false} readFailures={{bookings:false,services:false}}/></MemoryRouter>);
 expect(screen.getByRole('table',{name:/Periods are based on 2030-01-01/})).toBeVisible();
 act(()=>vi.advanceTimersByTime(120000));
 expect(screen.getByRole('table',{name:/Periods are based on 2030-01-01/})).toBeVisible();
 expect(screen.queryByRole('rowheader',{name:'Today'})).toBeNull();
});

it('exposes one specific retry and keeps verified booking data when only counts fail',()=>{
 const onRefresh=vi.fn();
 render(<MemoryRouter><ConnectedOverview bookings={bookings} services={services} loading={false}
  readFailures={{bookings:false,services:false}} periodCounts={null} onRefresh={onRefresh}/></MemoryRouter>);
 expect(screen.getByRole('link',{name:'VISIBLE-BOOKING'})).toBeVisible();
 expect(screen.queryByRole('table',{name:/By scheduled start/})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Retry dashboard data'}));
 expect(onRefresh).toHaveBeenCalledOnce();
 expect(screen.queryByRole('button',{name:'Refresh dashboard'})).toBeNull();
});

it('retains the appointment with an explicit UTC time when its business zone is unknown to the browser',()=>{
 vi.useFakeTimers();
 vi.setSystemTime(new Date('2030-01-01T10:00:00Z'));
 render(<MemoryRouter><ConnectedOverview bookings={bookings} services={services} loading={false}
  readFailures={{bookings:false,services:false}} periodCounts={{...counts,timezone:'Fixture/Unknown'}}/></MemoryRouter>);
 const next=screen.getByRole('region',{name:'Next confirmed booking'});
 expect(within(next).getByText(/12:00 PM UTC/)).toHaveAttribute('datetime',bookings[0]!.slot_start);
 expect(within(next).getByRole('link',{name:'Open next booking'})).toBeVisible();
 expect(screen.getByRole('table',{name:/Fixture\/Unknown/})).toBeVisible();
});

it('provides only real workspace destinations and a clearly named silent refresh',()=>{
 const onRefresh=vi.fn();
 render(<MemoryRouter><ConnectedOverview bookings={[]} services={[]} loading={false}
  readFailures={{bookings:false,services:false}} periodCounts={counts} onRefresh={onRefresh}/></MemoryRouter>);
 expect(screen.queryByRole('link',{name:'Open next booking'})).toBeNull();
 for(const [label,to] of [['View bookings','/bookings'],['Booking form','/embed'],['Services & pricing','/services'],['Business settings','/settings']]){
  expect(screen.getByRole('link',{name:label})).toHaveAttribute('href',to);
 }
 expect(onRefresh).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Refresh dashboard'}));
 expect(onRefresh).toHaveBeenCalledOnce();
});
