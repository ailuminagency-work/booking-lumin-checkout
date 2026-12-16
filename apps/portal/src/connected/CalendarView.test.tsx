import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {OwnerCalendar,type OwnerInventory,type InventoryService} from '@lumin/contracts';
import {CalendarView} from './CalendarView';

afterEach(()=>{cleanup();vi.restoreAllMocks();});
const id=(n:number)=>`7c23294a-64be-4e32-b30a-${String(n).padStart(12,'0')}`;
const tenant=id(1),serviceId=id(2),resourceId=id(3),bookingId=id(4);
const service:InventoryService={id:serviceId,name:'Synthetic detailing',active:true,description:'',price:10000,taxRateBp:0,
  durationMinutes:60,capacity:1,mode:'TIME_SLOT_SERVICE',turnaroundMinutes:0,locationId:null,categoryId:null,resourceId,
  addons:[],questions:[],rental:null,detailing:null};
const inventory:OwnerInventory={tenantId:tenant,businessType:'AUTO_DETAILING',revision:4,currency:'USD',lastMutationId:id(5),
  lastObjectId:serviceId,services:[service],resources:[{id:resourceId,name:'Bay 02',kind:'bay',mode:'exclusive',active:true,
    maintenance:false,capacity:1,turnaroundMinutes:0,locationId:null,categoryId:null,vehicle:null}],locations:[],categories:[]};
function calendar(events:OwnerCalendar['events'],days:1|7=7){
  return OwnerCalendar.parse({tenantId:tenant,timezone:'UTC',revision:7,lastMutationId:id(6),date:'2030-06-19',days,
    now:'2030-06-19T11:00:00Z',defaults:null,events,blocks:[],inventory,schedules:[
      {scope:'business',targetId:null,windows:[{weekday:1,startMinute:480,endMinute:1080}],special:[],policy:null},
      {scope:'service',targetId:serviceId,windows:[],special:[],policy:{leadTimeMinutes:30,horizonDays:30,slotIntervalMinutes:15,
        capacity:1,prepMinutes:0,cleanupMinutes:0,travelMinutes:0}},
    ]});
}
function view(data:OwnerCalendar,reload=vi.fn()){
  return render(<MemoryRouter initialEntries={['/calendar']}><CalendarView data={data} reload={reload}/></MemoryRouter>);
}

describe('owner calendar schedule and inspector',()=>{
  it('projects recorded events onto a week grid and opens the contextual inspector',async()=>{
    const confirmed={id:'e1',kind:'confirmed' as const,start:'2030-06-19T10:00:00Z',end:'2030-06-19T11:00:00Z',
      serviceId,resourceId,bookingId,quantity:1,label:'BL-1042 · Signature detail'};
    view(calendar([confirmed]));
    const block=screen.getByRole('button',{name:/Signature detail/});
    expect(block).toHaveAttribute('aria-label',expect.stringContaining('Confirmed'));
    fireEvent.click(block);
    const inspector=await screen.findByRole('complementary',{name:'Selected reservation'});
    expect(within(inspector).getByRole('heading',{name:'BL-1042 · Signature detail'})).toBeInTheDocument();
    expect(within(inspector).getByText('Synthetic detailing')).toBeInTheDocument();
    expect(within(inspector).getByText('Bay 02')).toBeInTheDocument();
    expect(within(inspector).getByRole('link',{name:'Open booking'})).toHaveAttribute('href','/bookings/'+bookingId);
  });
  it('restores focus to the event trigger when the inspector closes',async()=>{
    const held={id:'e2',kind:'held' as const,start:'2030-06-20T10:00:00Z',end:'2030-06-20T11:00:00Z',
      serviceId,resourceId,bookingId:null,quantity:1,label:'Hold · Express wash'};
    view(calendar([held]));
    fireEvent.click(screen.getByRole('button',{name:/Express wash/}));
    const inspector=await screen.findByRole('complementary',{name:'Selected reservation'});
    expect(within(inspector).queryByRole('link',{name:'Open booking'})).toBeNull();
    fireEvent.click(within(inspector).getByRole('button',{name:'Close'}));
    expect(screen.queryByRole('complementary',{name:'Selected reservation'})).toBeNull();
    expect(screen.getByRole('button',{name:/Express wash/})).toHaveFocus();
  });
  it('labels each week column and presents the event status in text',()=>{
    const held={id:'headings',kind:'held' as const,start:'2030-06-19T10:00:00Z',end:'2030-06-19T11:00:00Z',
      serviceId,resourceId,bookingId:null,quantity:1,label:'Held item'};
    view(calendar([held]));
    const grid=screen.getByRole('group',{name:'Schedule grid'});
    expect(within(grid).getAllByRole('heading',{level:3})).toHaveLength(7);
    expect(within(grid).getByText('Held · Held item')).toBeVisible();
  });
  it('closes the inspector rather than showing a reservation excluded by a changed filter',()=>{
    const held={id:'filter',kind:'held' as const,start:'2030-06-19T10:00:00Z',end:'2030-06-19T11:00:00Z',
      serviceId,resourceId,bookingId:null,quantity:1,label:'Resource hold'};
    const other=id(99),data=calendar([held]);
    data.inventory.resources.push({...data.inventory.resources[0]!,id:other,name:'Other resource'});
    view(data);
    fireEvent.click(screen.getByRole('button',{name:/Resource hold/}));
    expect(screen.getByRole('complementary',{name:'Selected reservation'})).toBeVisible();
    fireEvent.change(screen.getByLabelText('Resource filter'),{target:{value:other}});
    expect(screen.queryByRole('complementary',{name:'Selected reservation'})).toBeNull();
    expect(screen.queryByRole('button',{name:/Resource hold/})).toBeNull();
    fireEvent.change(screen.getByLabelText('Resource filter'),{target:{value:''}});
    expect(screen.getByRole('button',{name:/Resource hold/})).toBeVisible();
    expect(screen.queryByRole('complementary',{name:'Selected reservation'})).toBeNull();
  });
  it('clips a multi-day reservation to each occupied day without inventing events',()=>{
    const rental={id:'e3',kind:'confirmed' as const,start:'2030-06-19T10:00:00Z',end:'2030-06-21T10:00:00Z',
      serviceId,resourceId,bookingId,quantity:1,label:'SUV · two-day rental'};
    view(calendar([rental]));
    const blocks=screen.getAllByRole('button',{name:/two-day rental/});
    expect(blocks).toHaveLength(3);
    expect(blocks[0]).toHaveAttribute('aria-label',expect.stringContaining('Part of a longer reservation'));
    expect(blocks[2]).toHaveAttribute('aria-label',expect.stringContaining('Part of a longer reservation'));
  });
  it('keeps overlapping late bookings in separate lanes through midnight',()=>{
    const late={id:'late-a',kind:'confirmed' as const,start:'2030-06-19T22:00:00Z',end:'2030-06-20T00:00:00Z',
      serviceId,resourceId,bookingId,quantity:1,label:'Late booking A'};
    view(calendar([late,{...late,id:'late-b',label:'Late booking B',start:'2030-06-19T23:00:00Z'}],1));
    const first=screen.getByRole<HTMLButtonElement>('button',{name:/Late booking A/});
    const second=screen.getByRole<HTMLButtonElement>('button',{name:/Late booking B/});
    expect(first.style.height).toBe('100%');
    expect(second.style.height).toBe('50%');
    expect(first.style.left).not.toBe(second.style.left);
  });
  it('does not lose a reservation crossing the repeated hour at the end of daylight saving',()=>{
    const held={id:'fold',kind:'held' as const,start:'2026-11-01T08:45:00Z',end:'2026-11-01T09:15:00Z',
      serviceId,resourceId,bookingId:null,quantity:1,label:'Repeated hour reservation'};
    const data=OwnerCalendar.parse({...calendar([held,{...held,id:'later',label:'Later appointment',
      start:'2026-11-01T18:00:00Z',end:'2026-11-01T19:00:00Z'}],1),date:'2026-11-01',timezone:'America/Los_Angeles'});
    view(data);
    expect(screen.getByText(/Showing an agenda because/)).toBeVisible();
    const event=screen.getByRole('button',{name:/Repeated hour reservation/});
    expect(event).toHaveTextContent(/1:45 AM GMT-7.*1:15 AM GMT-8/);
    expect(screen.getByRole('button',{name:/Later appointment/})).toBeVisible();
  });
  it('reports an honest empty period instead of an invented schedule',()=>{
    view(calendar([]));
    expect(screen.getAllByRole('status').some(node=>/No recorded events for this period/.test(node.textContent??''))).toBe(true);
    // Navigation controls remain available; no event blocks are fabricated.
    expect(screen.getByRole('button',{name:'Refresh calendar'})).toBeInTheDocument();
    expect(screen.queryByRole('button',{name:/Signature detail/})).toBeNull();
  });
});
