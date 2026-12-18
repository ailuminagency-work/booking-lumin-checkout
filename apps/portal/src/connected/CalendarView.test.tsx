import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {OwnerCalendar,type OwnerInventory,type InventoryService} from '@lumin/contracts';
import {CalendarView} from './CalendarView';
import {act} from '@testing-library/react';
import {changeDay,dateLabel} from './calendar-time';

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
    const inspector=await screen.findByRole('dialog',{name:'Selected reservation'});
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
    const inspector=await screen.findByRole('dialog',{name:'Selected reservation'});
    expect(within(inspector).queryByRole('link',{name:'Open booking'})).toBeNull();
    fireEvent.click(within(inspector).getByRole('button',{name:'Close'}));
    expect(screen.queryByRole('dialog',{name:'Selected reservation'})).toBeNull();
    expect(screen.getByRole('button',{name:/Express wash/})).toHaveFocus();
  });
  it('labels each week column and presents the event status in text',()=>{
    const held={id:'headings',kind:'held' as const,start:'2030-06-19T10:00:00Z',end:'2030-06-19T11:00:00Z',
      serviceId,resourceId,bookingId:null,quantity:1,label:'Held item'};
    view(calendar([held]));
    const grid=screen.getByRole('group',{name:'Schedule grid'});
    // Every column is named by its date, and the event's state is written in the block, not only in colour.
    expect(within(grid).getAllByRole('group')).toHaveLength(7);
    expect(within(grid).getByRole('group',{name:'Wed, Jun 19, 2030'})).toBeVisible();
    expect(within(grid).getByText(/^Held · /)).toBeVisible();
  });
  it('closes the inspector rather than showing a reservation excluded by a changed filter',()=>{
    const held={id:'filter',kind:'held' as const,start:'2030-06-19T10:00:00Z',end:'2030-06-19T11:00:00Z',
      serviceId,resourceId,bookingId:null,quantity:1,label:'Resource hold'};
    const other=id(99),data=calendar([held]);
    data.inventory.resources.push({...data.inventory.resources[0]!,id:other,name:'Other resource'});
    view(data);
    fireEvent.click(screen.getByRole('button',{name:/Resource hold/}));
    expect(screen.getByRole('dialog',{name:'Selected reservation'})).toBeVisible();
    fireEvent.change(screen.getByLabelText('Resource filter'),{target:{value:other}});
    expect(screen.queryByRole('dialog',{name:'Selected reservation'})).toBeNull();
    expect(screen.queryByRole('button',{name:/Resource hold/})).toBeNull();
    fireEvent.change(screen.getByLabelText('Resource filter'),{target:{value:''}});
    expect(screen.getByRole('button',{name:/Resource hold/})).toBeVisible();
    expect(screen.queryByRole('dialog',{name:'Selected reservation'})).toBeNull();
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
    // The repeated wall-clock hour gives the reservation no length on the wall clock, but it is never dropped:
    // the grid keeps its place at the wall time it starts, and the appointment after it is drawn beside it.
    const event=screen.getByRole('button',{name:/Repeated hour reservation/});
    expect(event).toHaveClass('calendar-block','calendar-event');
    expect(event).toHaveTextContent(/1:45 AM/);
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

// Added with the day-header, repeated-hour, lane and detail-panel fixes. Above this line only two imports and the three
// inspector lookups changed: the detail panel is now a non-modal dialog, the role Wave 4 also looks for.
type Recorded=OwnerCalendar['events'][number];
const recorded=(key:string,label:string,start:string,end:string,extra:Partial<Recorded>={}):Recorded=>
  ({id:key,kind:'confirmed',start,end,serviceId,resourceId,bookingId:null,quantity:1,label,...extra});
const block=(name:RegExp)=>screen.getByRole<HTMLButtonElement>('button',{name});
// A real click focuses the button before it activates it; fireEvent.click alone does not.
const press=(button:HTMLElement)=>{button.focus();fireEvent.click(button);};
// The grid places a block with inline percentages of its day column. Blocks with the same `left` share a lane.
const extent=(el:HTMLElement)=>{
  const top=parseFloat(el.style.top);
  return {top,bottom:top+parseFloat(el.style.height),lane:el.style.left};
};
const covers=(a:HTMLElement,b:HTMLElement)=>{
  const one=extent(a),two=extent(b);
  return one.lane===two.lane&&one.top<two.bottom-1e-6&&two.top<one.bottom-1e-6;
};
// Renders the calendar and returns a way to hand it a newer snapshot without remounting it.
function mount(data:OwnerCalendar){
  const tree=(next:OwnerCalendar)=><MemoryRouter initialEntries={['/calendar']}><CalendarView data={next} reload={vi.fn()}/></MemoryRouter>;
  const {rerender}=render(tree(data));
  return (next:OwnerCalendar)=>rerender(tree(next));
}

describe('owner calendar day columns',()=>{
  it('heads every column of the week grid with its date and names the column by it',()=>{
    view(calendar([recorded('e1','BL-1042 · Signature detail','2030-06-20T10:00:00Z','2030-06-20T11:00:00Z')]));
    const grid=screen.getByRole('group',{name:'Schedule grid'});
    const labels=Array.from({length:7},(_,i)=>dateLabel(changeDay('2030-06-19',i)));
    expect(labels[0]).toBe('Wed, Jun 19, 2030');
    expect(labels[6]).toBe('Tue, Jun 25, 2030');
    const columns=labels.map(label=>{
      const header=within(grid).getByText(label);
      const column=within(grid).getByRole('group',{name:label});
      expect(column).toHaveAttribute('aria-labelledby',header.id);
      // The date is read immediately before the events of its day.
      expect(column.previousElementSibling).toBe(header);
      return column;
    });
    expect(within(columns[1]!).getByRole('button',{name:/Signature detail/})).toHaveClass('calendar-block','calendar-event');
    // The headers add no controls and no empty-day wording of their own.
    expect(within(grid).getAllByRole('button')).toHaveLength(1);
    expect(within(grid).getAllByText('No recorded events.')).toHaveLength(6);
    columns.forEach((column,index)=>{
      if(index===1)return;
      expect(within(column).queryByRole('button')).toBeNull();
      expect(within(column).getByText('No recorded events.')).toBeInTheDocument();
    });
  });
  it('heads the single column of the day grid as well',()=>{
    view(calendar([recorded('e1','BL-1042 · Signature detail','2030-06-19T10:00:00Z','2030-06-19T11:00:00Z')],1));
    const grid=screen.getByRole('group',{name:'Schedule grid'});
    const column=within(grid).getByRole('group',{name:'Wed, Jun 19, 2030'});
    expect(within(column).getByRole('button',{name:/Signature detail/})).toBeInTheDocument();
    expect(within(grid).getAllByRole('group')).toHaveLength(1);
  });
});

describe('owner calendar on the day clocks go back',()=>{
  // 2026-11-01 in New York: 05:30Z is 1:30 AM EDT. One hour later the wall clock reads 1:30 AM again, now EST.
  const newYork=(events:Recorded[])=>OwnerCalendar.parse({...calendar(events,1),timezone:'America/New_York',
    date:'2026-11-01',now:'2026-11-01T17:00:00Z'});
  it('draws an event whose wall-clock end is earlier than its start beside the other events of the day',()=>{
    const repeated=recorded('dst','Repeated hour wash','2026-11-01T05:30:00Z','2026-11-01T06:15:00Z');
    const morning=recorded('am','Morning detail','2026-11-01T14:00:00Z','2026-11-01T15:00:00Z');
    view(newYork([repeated,morning]));
    const grid=screen.getByRole('group',{name:'Schedule grid'});
    const drawn=within(grid).getByRole<HTMLButtonElement>('button',{name:/Repeated hour wash/});
    expect(drawn).toHaveClass('calendar-block','calendar-event');
    expect(drawn).toHaveAttribute('data-event','dst');
    // The axis runs 1:00 AM to 10:00 AM. The block sits at 1:30 AM, where the event starts, with a height.
    expect(parseFloat(drawn.style.top)).toBeCloseTo(100*30/540,6);
    expect(parseFloat(drawn.style.height)).toBeGreaterThan(0);
    expect(within(grid).getAllByRole('button')).toHaveLength(2);
    expect(covers(drawn,within(grid).getByRole('button',{name:/Morning detail/}))).toBe(false);
  });
  // Wall clock 1:30 to 1:15, 1:30 to 1:30 and 1:00 to 1:00: none of them has a length on the wall clock.
  it.each([
    ['2026-11-01T05:30:00Z','2026-11-01T06:15:00Z','50%'],
    ['2026-11-01T05:30:00Z','2026-11-01T06:30:00Z','50%'],
    ['2026-11-01T05:00:00Z','2026-11-01T06:00:00Z','0%'],
  ])('keeps the grid when the only event of the day runs from %s to %s on the repeated hour',(start,end,top)=>{
    view(newYork([recorded('dst','Repeated hour wash',start,end)]));
    const grid=screen.getByRole('group',{name:'Schedule grid'});
    const drawn=within(grid).getByRole<HTMLButtonElement>('button',{name:/Repeated hour wash/});
    expect(drawn).toHaveClass('calendar-block');
    // One hour of axis from 1:00 AM, and a block of the minimum height where the event starts.
    expect(drawn.style.top).toBe(top);
    expect(drawn.style.height).toBe('25%');
    expect(within(grid).getAllByRole('button')).toHaveLength(1);
  });
});

describe('owner calendar lanes for short events',()=>{
  const everyPair=(blocks:HTMLElement[],check:(a:HTMLElement,b:HTMLElement)=>void)=>
    blocks.forEach((a,i)=>blocks.slice(i+1).forEach(b=>check(a,b)));
  it('never lets a block stretched to the minimum height cover the event that follows it',()=>{
    // On a twelve-hour axis a five-minute event is drawn taller than it lasts.
    view(calendar([
      recorded('long','Workshop hold','2030-06-19T08:00:00Z','2030-06-19T20:00:00Z'),
      recorded('a','Quick check A','2030-06-19T09:00:00Z','2030-06-19T09:05:00Z'),
      recorded('b','Quick check B','2030-06-19T09:05:00Z','2030-06-19T09:10:00Z'),
      recorded('c','Quick check C','2030-06-19T09:10:00Z','2030-06-19T09:15:00Z'),
    ],1));
    const blocks=[/Workshop hold/,/Quick check A/,/Quick check B/,/Quick check C/].map(block);
    everyPair(blocks,(a,b)=>expect(covers(a,b)).toBe(false));
    // The minimum height on a long axis is still 3% of it.
    blocks.slice(1).forEach(one=>expect(parseFloat(one.style.height)).toBeCloseTo(3,6));
  });
  it('never draws a block shorter than a quarter of an hour, however short the axis',()=>{
    view(calendar([
      recorded('a','Quick check A','2030-06-19T09:00:00Z','2030-06-19T09:02:00Z'),
      recorded('b','Quick check B','2030-06-19T09:05:00Z','2030-06-19T09:07:00Z'),
    ],1));
    const [a,b]=[block(/Quick check A/),block(/Quick check B/)];
    // One hour of axis. 3% of it is less than the padding and border of a block, so the browser would paint
    // the block taller than its style says. A quarter of an hour is what the block really takes.
    expect(a.style.height).toBe('25%');
    expect(b.style.height).toBe('25%');
    expect(a.style.left).not.toBe(b.style.left);
    expect(covers(a,b)).toBe(false);
  });
  it('keeps every block of a crowded day in its own room, whatever the mix of lengths',()=>{
    // A fixed pseudo-random sequence, so that a failure can be repeated.
    let seed=20300619;
    const next=(below:number)=>{seed=(seed*1103515245+12345)%2147483648;return Math.floor(seed/2147483648*below);};
    const lengths=[1,2,5,10,15,20,30,45,60,90,120,300,720];
    const at=(minute:number)=>new Date(Date.parse('2030-06-19T00:00:00Z')+minute*60000).toISOString();
    for(let round=0;round<25;round++){
      const events=Array.from({length:2+next(14)},(_,i)=>{
        const start=next(1440);
        return recorded('r'+i,'Reservation '+i,at(start),at(start+lengths[next(lengths.length)]!));
      });
      const {container,unmount}=view(calendar(events,1));
      const blocks=[...container.querySelectorAll<HTMLButtonElement>('button.calendar-block')];
      expect(blocks).toHaveLength(events.length);
      everyPair(blocks,(a,b)=>expect(covers(a,b),'round '+round+': '+a.dataset.event+' covers '+b.dataset.event).toBe(false));
      for(const one of blocks.map(extent)){
        expect(one.top).toBeGreaterThanOrEqual(-1e-6);
        expect(one.bottom).toBeLessThanOrEqual(100+1e-6);
        expect(one.bottom).toBeGreaterThan(one.top);
      }
      unmount();
    }
  });
  it('keeps a stretched block inside the axis at the end of the day',()=>{
    view(calendar([
      recorded('long','Workshop hold','2030-06-19T00:00:00Z','2030-06-20T00:00:00Z'),
      recorded('late','Late check','2030-06-19T23:55:00Z','2030-06-20T00:00:00Z'),
    ],1));
    const late=extent(block(/Late check/));
    expect(late.top).toBeGreaterThanOrEqual(0);
    expect(late.bottom).toBeLessThanOrEqual(100+1e-6);
    expect(covers(block(/Late check/),block(/Workshop hold/))).toBe(false);
  });
});

describe('owner calendar detail panel state',()=>{
  afterEach(()=>{vi.unstubAllGlobals();});
  const first=recorded('first','First reservation','2030-06-19T09:00:00Z','2030-06-19T10:00:00Z');
  const second=recorded('second','Second reservation','2030-06-19T13:00:00Z','2030-06-19T14:00:00Z');
  const panel=()=>screen.getByRole('dialog',{name:'Selected reservation'});
  const period=()=>screen.getByRole('heading',{name:/^Week of /});
  // jsdom has no matchMedia, so the calendar draws the grid. This stand-in lets a test cross the 768px breakpoint.
  function breakpoint(){
    const listeners=new Set<()=>void>();
    const query={matches:false,
      addEventListener:(_type:string,listener:()=>void)=>{listeners.add(listener);},
      removeEventListener:(_type:string,listener:()=>void)=>{listeners.delete(listener);}};
    vi.stubGlobal('matchMedia',()=>query);
    return (compact:boolean)=>act(()=>{query.matches=compact;[...listeners].forEach(listener=>listener());});
  }

  it('moves focus to the new heading when another event is chosen while the panel is open',()=>{
    view(calendar([first,second]));
    press(block(/First reservation/));
    expect(within(panel()).getByRole('heading',{name:'First reservation'})).toHaveFocus();
    press(block(/Second reservation/));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(within(panel()).getByRole('heading',{name:'Second reservation'})).toHaveFocus();
    fireEvent.click(within(panel()).getByRole('button',{name:'Close'}));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(block(/Second reservation/)).toHaveFocus();
  });
  it('takes focus again when another part of the open reservation is pressed',()=>{
    view(calendar([recorded('rental','SUV · two-day rental','2030-06-19T10:00:00Z','2030-06-21T10:00:00Z')]));
    const parts=screen.getAllByRole<HTMLButtonElement>('button',{name:/two-day rental/});
    press(parts[0]!);
    press(parts[1]!);
    expect(within(panel()).getByRole('heading',{name:'SUV · two-day rental'})).toHaveFocus();
    fireEvent.keyDown(panel(),{key:'Escape'});
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(parts[1]).toHaveFocus();
  });
  it('closes the panel when the resource filter no longer lists its event and leaves focus on the filter',()=>{
    const bay3=id(7);
    const twoBays:OwnerInventory={...inventory,resources:[...inventory.resources,{...inventory.resources[0]!,id:bay3,name:'Bay 03'}]};
    const other=recorded('other','Bay 03 reservation','2030-06-19T13:00:00Z','2030-06-19T14:00:00Z',{resourceId:bay3});
    view(OwnerCalendar.parse({...calendar([first,other]),inventory:twoBays}));
    press(block(/First reservation/));
    expect(panel()).toBeInTheDocument();
    const filter=screen.getByRole('combobox',{name:'Resource filter'});
    filter.focus();
    fireEvent.change(filter,{target:{value:bay3}});
    expect(screen.queryByRole('button',{name:/First reservation/})).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(filter).toHaveFocus();
    // The six days without a Bay 03 event say so in the filter's words, under their own date.
    expect(screen.getAllByText('No matching events.')).toHaveLength(6);
    expect(screen.queryByText('No recorded events.')).toBeNull();
    expect(within(screen.getByRole('group',{name:'Thu, Jun 20, 2030'})).getByText('No matching events.')).toBeInTheDocument();
    // The selection was cleared, not hidden: listing the event again does not reopen the panel.
    fireEvent.change(filter,{target:{value:''}});
    expect(block(/First reservation/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('closes the panel when a newer snapshot no longer has its event and keeps focus in the calendar',()=>{
    const update=mount(calendar([first,second]));
    press(block(/First reservation/));
    expect(within(panel()).getByRole('heading',{name:'First reservation'})).toHaveFocus();
    update(calendar([second]));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(period()).toHaveFocus();
  });
  it('shows the current record of the selected event when a newer snapshot still has it',()=>{
    const update=mount(calendar([first,second]));
    press(block(/First reservation/));
    const before=within(panel()).getByRole('heading',{name:'First reservation'});
    update(calendar([{...first,label:'First reservation, renamed'},second]));
    expect(within(panel()).getByRole('heading',{name:'First reservation, renamed'})).toBe(before);
    expect(before).toHaveFocus();
  });
  it('returns focus to the button that now stands for the event when the layout changed while the panel was open',()=>{
    const resize=breakpoint();
    view(calendar([first]));
    const opener=block(/First reservation/);
    expect(opener).toHaveClass('calendar-block');
    press(opener);
    resize(true);
    expect(opener).not.toBeInTheDocument();
    const row=block(/First reservation/);
    expect(row).not.toHaveClass('calendar-block');
    fireEvent.click(within(panel()).getByRole('button',{name:'Close'}));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(row).toHaveFocus();
  });
  it('moves focus to the period heading when no button stands for the closed event any more',()=>{
    const update=mount(calendar([first]));
    press(block(/First reservation/));
    // The event is still listed, but the week now on screen does not contain it.
    update(OwnerCalendar.parse({...calendar([first]),date:'2030-07-10'}));
    expect(screen.queryByRole('button',{name:/First reservation/})).toBeNull();
    fireEvent.click(within(panel()).getByRole('button',{name:'Close'}));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(period()).toHaveFocus();
  });
});
