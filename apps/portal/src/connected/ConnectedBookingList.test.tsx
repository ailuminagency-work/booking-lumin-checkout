import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import type {BookingRow} from '@lumin/runtime-client';
import {ConnectedBookingList,type BookingFilterMemory} from './ConnectedBookingList';

const tenant='dbe53035-cf6b-4a16-acb6-67d91ca09d00';
const records:BookingRow[]=[
 {id:'22000000-0000-4000-8000-000000000011',tenant_id:tenant,reference:'LMN-NEXT',state:'confirmed',slot_start:'2026-03-09T00:30:00.000Z',created_at:'2026-03-07T13:00:00.000Z'},
 {id:'22000000-0000-4000-8000-000000000012',tenant_id:tenant,reference:'LMN-OTHER',state:'cancelled',slot_start:'2026-03-08T12:00:00.000Z',created_at:'2026-03-07T12:00:00.000Z'},
];
const memory=():BookingFilterMemory=>({status:'',requestedDate:'',dateEnabled:false});
function content(props:Partial<Parameters<typeof ConnectedBookingList>[0]>={}) {
 return <MemoryRouter><ConnectedBookingList bookings={records} loading={false} readFailed={false}
  rememberedFilters={memory()} onRetry={()=>{}} {...props}/></MemoryRouter>;
}
afterEach(cleanup);

it('restores the saved filter choices after list remount only after fresh venue timezone verification',async()=>{
 const rememberedFilters=memory();
 const first=render(content({rememberedFilters,readBusinessTimezone:async()=> 'America/Los_Angeles'}));
 fireEvent.change(screen.getByLabelText('Booking status'),{target:{value:'confirmed'}});
 fireEvent.click(screen.getByRole('button',{name:'Filter by scheduled date'}));
 fireEvent.change(await screen.findByLabelText('Scheduled date'),{target:{value:'2026-03-08'}});
 expect(screen.getByRole('link',{name:'LMN-NEXT'})).toHaveAccessibleDescription(/Confirmed/);
 first.unmount();
 let finish:(zone:string)=>void=()=>{};
 const fresh=vi.fn(()=>new Promise<string>(resolve=>{finish=resolve;}));
 render(content({rememberedFilters,readBusinessTimezone:fresh}));
 expect(fresh).toHaveBeenCalledOnce();
 expect(screen.getByLabelText('Booking status')).toHaveValue('confirmed');
 expect(screen.queryByRole('link',{name:'LMN-NEXT'})).toBeNull();
 expect(screen.queryByLabelText('Scheduled date')).toBeNull();
 await act(async()=>finish('America/Los_Angeles'));
 expect(screen.getByLabelText('Scheduled date')).toHaveValue('2026-03-08');
 expect(screen.getByRole('link',{name:'LMN-NEXT'})).toHaveAttribute('href','/bookings/'+records[0]!.id);
 expect(screen.queryByRole('link',{name:'LMN-OTHER'})).toBeNull();
});

it('ignores late date verification after a business or sign-in scope is replaced',async()=>{
 const old:BookingFilterMemory={status:'confirmed',requestedDate:'2026-03-08',dateEnabled:true};
 let finish:(zone:string)=>void=()=>{};
 const reader=()=>new Promise<string>(resolve=>{finish=resolve;});
 const view=render(content({rememberedFilters:old,readBusinessTimezone:reader}));
 const next=memory();
 view.rerender(content({rememberedFilters:next,readBusinessTimezone:reader,bookings:[records[1]!]}));
 await act(async()=>finish('America/Los_Angeles'));
 expect(next).toEqual(memory());
 expect(screen.getByLabelText('Booking status')).toHaveValue('');
 expect(screen.queryByLabelText('Scheduled date')).toBeNull();
 expect(screen.queryByRole('link',{name:'LMN-NEXT'})).toBeNull();
 expect(screen.getByRole('link',{name:'LMN-OTHER'})).toBeVisible();
});

it('keeps unconfirmed records hidden during failure and moves focus to the results heading for a retry',()=>{
 const onRetry=vi.fn();
 const view=render(content({readFailed:true,onRetry}));
 expect(screen.queryByRole('link',{name:'LMN-NEXT'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Retry booking records'}));
 expect(onRetry).toHaveBeenCalledOnce();
 expect(screen.getByRole('heading',{name:'Recent bookings and requests'})).toHaveFocus();
 view.rerender(content());
 expect(screen.queryByRole('button',{name:'Retry booking records'})).toBeNull();
 expect(screen.getByRole('list',{name:'Loaded booking records'})).toBeVisible();
});
