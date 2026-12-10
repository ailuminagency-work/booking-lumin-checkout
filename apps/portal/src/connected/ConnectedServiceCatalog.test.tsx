import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import type {ServiceRow} from '@lumin/runtime-client';
import {ConnectedServiceCatalog} from './ConnectedServiceCatalog';

const row=(id:string,name:string,currency:string,base_price:number,active=true):ServiceRow=>({id,name,currency,base_price,active,tenant_id:'tenant',duration_minutes:75});
const list=[row('a','Standard cleaning','USD',12500),row('b','Deep clean','JPY',9500,false),row('c','Linen care','KWD',12345)];
function mount(props:Partial<Parameters<typeof ConnectedServiceCatalog>[0]>={}){
 const base={services:list,loading:false,readFailed:false,locked:false,onRetry:vi.fn(),onToggle:vi.fn(),...props};
 return {...render(<ConnectedServiceCatalog {...base}/>),...base};
}
afterEach(cleanup);
it('shows each stored currency, exact base price, duration and status from its own service',()=>{
 mount();const rows=screen.getAllByRole('listitem');
 expect(rows[0]).toHaveTextContent('$125.00 USD'); expect(rows[0]).toHaveTextContent('75 min');
 expect(rows[1]).toHaveTextContent('¥9,500 JPY');expect(rows[2]).toHaveTextContent('12.345');
});
it('supports query, status, empty match and reset without writing',()=>{
 const {onToggle}=mount();
 fireEvent.change(screen.getByLabelText('Find a service'),{target:{value:' CLEAN '}});
 expect(screen.getAllByRole('listitem')).toHaveLength(2);
 fireEvent.change(screen.getByLabelText('Status'),{target:{value:'inactive'}});
 expect(screen.getAllByRole('listitem')).toHaveLength(1);
 expect(screen.getByRole('listitem')).toHaveTextContent('Deep clean');
 fireEvent.change(screen.getByLabelText('Find a service'),{target:{value:'linen'}});
 expect(screen.queryByRole('listitem')).toBeNull();fireEvent.click(screen.getByRole('button',{name:'Clear filters'}));
 expect(screen.getByLabelText('Find a service')).toHaveFocus();expect(screen.getAllByRole('listitem')).toHaveLength(3);expect(onToggle).not.toHaveBeenCalled();
});
it('sends exactly the selected record and waits for a verified read before status changes',()=>{
 const {onToggle}=mount();const item=screen.getByRole('heading',{name:'Deep clean'}).closest('li');
 if(!item)throw Error('The selected service must be rendered in its own list item');
 fireEvent.click(within(item).getByRole('button',{name:'Activate'}));
 expect(onToggle).toHaveBeenCalledExactlyOnceWith(list[1]);expect(item).toHaveTextContent('Inactive');
});
it('disables mutations while locked and omits stale records on failed or pending reads',()=>{
 const {rerender,onRetry}=mount({locked:true});expect(screen.getAllByRole('button').every(x=>(x as HTMLButtonElement).disabled)).toBe(true);
 const p={services:list,onRetry,onToggle:vi.fn(),locked:false};
 rerender(<ConnectedServiceCatalog {...p} loading={false} readFailed/>);
 expect(screen.queryByRole('listitem')).toBeNull();fireEvent.click(screen.getByRole('button',{name:'Retry service catalog'}));expect(onRetry).toHaveBeenCalledOnce();
 rerender(<ConnectedServiceCatalog {...p} loading readFailed={false}/>);expect(screen.getByRole('status')).toHaveTextContent('Loading services');expect(screen.queryByText(/loaded/)).toBeNull();
});
it('does not invent decimal precision or present a verified empty catalog as a failure',()=>{
 const {rerender}=mount({services:[row('a','Test rate','XXX',1299)]});
 expect(screen.getByRole('listitem')).toHaveTextContent('1299 XXX minor units');expect(screen.queryByText(/12.99/)).toBeNull();
 rerender(<ConnectedServiceCatalog services={[]} loading={false} readFailed={false} locked={false} onRetry={vi.fn()} onToggle={vi.fn()}/>);
 expect(screen.getByText('No simple services found.')).toBeVisible();expect(screen.queryByRole('button')).toBeNull();
});
