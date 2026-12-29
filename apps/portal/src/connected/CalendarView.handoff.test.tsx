import {useEffect} from 'react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MemoryRouter,Route,Routes,useLocation,useNavigate} from 'react-router-dom';
import {OwnerCalendar,type OwnerInventory} from '@lumin/contracts';
import type {RuntimeClient} from '@lumin/runtime-client';
import {OwnerCalendarPage} from './OwnerCalendarPage';

// A date typed in "Calendar date" is applied when the owner leaves the field. The calendar is then drawn anew for that
// date, so the control the owner left the field for is replaced too. These tests drive the real page with a fake
// backend and check where the focus goes, and what a control used right after leaving the field does.
// Every read is answered inside act(), which also runs the effects of the calendar it draws, before focus is checked.
afterEach(()=>{cleanup();events=[];});
const id=(n:number)=>`7c23294a-64be-4e32-b30a-${String(n).padStart(12,'0')}`;
const tenant=id(1),bay=id(3);
const inventory:OwnerInventory={tenantId:tenant,businessType:'AUTO_DETAILING',revision:4,currency:'USD',lastMutationId:id(5),
  lastObjectId:bay,services:[],resources:[{id:bay,name:'Bay 02',kind:'bay',mode:'exclusive',active:true,maintenance:false,
    capacity:1,turnaroundMinutes:0,locationId:null,categoryId:null,vehicle:null}],locations:[],categories:[]};
/** The events of the business. Each read returns all of them; the calendar draws those of the days it shows. */
let events:OwnerCalendar['events']=[];
const snapshot=(date:string,days:1|7)=>OwnerCalendar.parse({tenantId:tenant,timezone:'UTC',revision:7,lastMutationId:id(6),
  date,days,now:'2030-06-19T11:00:00Z',defaults:null,events,blocks:[],inventory,schedules:[]});

/** Every location the router rendered, in order. */
let visited:string[]=[];
function Harness(){
  const location=useLocation(),navigate=useNavigate();
  useEffect(()=>{visited.push(location.pathname+location.search);},[location]);
  return <p>
    <button type="button" onClick={()=>navigate(-1)}>test back</button>
    <button type="button">somewhere else</button>
  </p>;
}
/** Backend reads wait until the test answers them. */
function backend(){
  const waiting:(()=>void)[]=[];
  const calendar=vi.fn((_tenant:string,date:string|null,days:1|7)=>new Promise<OwnerCalendar>(resolve=>{
    waiting.push(()=>resolve(snapshot(date??'2030-06-19',days)));
  }));
  return {calendar,answer:()=>act(async()=>{waiting.splice(0).forEach(answer=>answer());}),
    client:{calendar,saveCalendar:vi.fn(),checkCalendar:vi.fn()} as unknown as RuntimeClient['settings']};
}
async function renderCalendar(path='/calendar?date=2030-06-19'){
  visited=[];
  const server=backend();
  render(<MemoryRouter initialEntries={['/elsewhere',path]} initialIndex={1}>
    <Routes>
      <Route path="/calendar" element={<OwnerCalendarPage client={server.client} tenantId={tenant} role="BUSINESS_OWNER"/>}/>
      <Route path="*" element={<h1>Somewhere else</h1>}/>
    </Routes>
    <Harness/>
  </MemoryRouter>);
  await server.answer();
  return server;
}
const field=()=>screen.getByLabelText<HTMLInputElement>('Calendar date');
const button=(name:string|RegExp)=>screen.getByRole('button',{name});
const filter=()=>screen.getByRole('combobox',{name:'Resource filter'});
/** The heading of the period on screen: its name ends with the year. */
const heading=()=>screen.getByRole('heading',{level:2,name:/\d{4}$/});
const readDates=(server:ReturnType<typeof backend>)=>server.calendar.mock.calls.map(([,date,days])=>date+'/'+days);

/** 12/24/2030 typed over 06/19/2030 the way Chrome reports it: each key that changes a part reports a whole date. */
function typeDecember24(){
  const input=field();
  input.focus();
  for(const [key,value] of [['1','2030-01-19'],['2','2030-12-19'],['2','2030-12-02'],['4','2030-12-24'],['2','0002-12-24'],
    ['0','0020-12-24'],['3','0203-12-24'],['0','2030-12-24']] as const){
    fireEvent.keyDown(input,{key});
    fireEvent.change(input,{target:{value}});
    fireEvent.keyUp(input,{key});
  }
  expect(input).toHaveValue('2030-12-24');
  return input;
}
/** The owner moves the focus with Tab or Shift+Tab, or with a click on no control at all. */
const moveFocus=(to:HTMLElement)=>act(()=>{to.focus();});
/**
 * A mouse click as a browser delivers it: the press moves the focus to the control, which leaves the field and applies
 * the date typed there, and the click follows before React has drawn that date.
 */
const clickRightAway=(target:HTMLElement)=>act(()=>{target.focus();fireEvent.click(target);});

describe('connected calendar: leaving "Calendar date" after typing a date',()=>{
  it('gives the focus to the Resource filter when the owner tabs on to it',async()=>{
    const server=await renderCalendar();
    const input=typeDecember24();
    const old=filter();
    moveFocus(old);
    await server.answer();
    expect(heading()).toHaveTextContent('Tue, Dec 24, 2030');
    expect(visited).toEqual(['/calendar?date=2030-06-19','/calendar?date=2030-12-24']);
    expect(readDates(server)).toEqual(['2030-06-19/1','2030-12-24/1']);
    expect(input).not.toBeInTheDocument();
    expect(filter()).not.toBe(old);
    await waitFor(()=>expect(filter()).toHaveFocus());
  });

  it('gives the focus to Next when the owner tabs back to it',async()=>{
    const server=await renderCalendar();
    typeDecember24();
    moveFocus(button('Next'));
    await server.answer();
    expect(heading()).toHaveTextContent('Tue, Dec 24, 2030');
    await waitFor(()=>expect(button('Next')).toHaveFocus());
  });

  it('gives the focus to the period heading when the control the owner left for is not in the new view',async()=>{
    events=[{id:'only-today',kind:'confirmed',start:'2030-06-19T10:00:00Z',end:'2030-06-19T11:00:00Z',serviceId:null,
      resourceId:bay,bookingId:null,quantity:1,label:'Signature detail'}];
    const server=await renderCalendar();
    typeDecember24();
    moveFocus(button(/Signature detail/));
    await server.answer();
    expect(heading()).toHaveTextContent('Tue, Dec 24, 2030');
    expect(screen.queryByRole('button',{name:/Signature detail/})).toBeNull();
    await waitFor(()=>expect(heading()).toHaveFocus());
  });

  it('gives the focus to the same event when the new view still shows it',async()=>{
    events=[{id:'long-rental',kind:'confirmed',start:'2030-06-19T10:00:00Z',end:'2030-12-25T10:00:00Z',serviceId:null,
      resourceId:bay,bookingId:null,quantity:1,label:'SUV rental'}];
    const server=await renderCalendar();
    const old=button(/SUV rental/);
    typeDecember24();
    moveFocus(old);
    await server.answer();
    expect(heading()).toHaveTextContent('Tue, Dec 24, 2030');
    const redrawn=button(/SUV rental/);
    expect(redrawn).not.toBe(old);
    await waitFor(()=>expect(redrawn).toHaveFocus());
  });

  it('leaves the focus on the control outside the calendar the owner moved to',async()=>{
    const server=await renderCalendar();
    typeDecember24();
    const outside=button('somewhere else');
    moveFocus(outside);
    await server.answer();
    expect(heading()).toHaveTextContent('Tue, Dec 24, 2030');
    expect(outside).toHaveFocus();
  });

  it('gives the focus back to the date field when the redraw replaces the link the owner moved to',async()=>{
    const server=await renderCalendar();
    typeDecember24();
    const link=screen.getByRole('link',{name:'Bookings'});
    moveFocus(link);
    await server.answer();
    expect(heading()).toHaveTextContent('Tue, Dec 24, 2030');
    expect(link).not.toBeInTheDocument();
    // The focus never stays on the page body: the field the owner left takes it.
    await waitFor(()=>expect(field()).toHaveFocus());
  });
});

describe('connected calendar: a control clicked right after typing a date',()=>{
  // The click means "from the date I just entered", whether or not React has drawn that date yet.
  it.each([
    ['Next','Wed, Dec 25, 2030','/calendar?date=2030-12-25','2030-12-25/1','/calendar?date=2030-12-24'],
    ['Previous','Mon, Dec 23, 2030','/calendar?date=2030-12-23','2030-12-23/1','/calendar?date=2030-12-24'],
    ['Week','Week of Tue, Dec 24, 2030','/calendar?date=2030-12-24&view=week','2030-12-24/7','/calendar?date=2030-12-24'],
    ['Day','Tue, Dec 24, 2030','/calendar?date=2030-12-24','2030-12-24/1','/calendar?date=2030-06-19'],
    ['Refresh calendar','Tue, Dec 24, 2030','/calendar?date=2030-12-24','2030-12-24/1','/calendar?date=2030-06-19'],
  ])('%s goes on from the typed date and keeps the focus',async(name,shown,to,read,back)=>{
    const server=await renderCalendar();
    typeDecember24();
    clickRightAway(button(name));
    await server.answer();
    expect(heading()).toHaveTextContent(new RegExp('^'+shown+'$'));
    expect(visited).toEqual(['/calendar?date=2030-06-19',to]);
    // Only the calendar that is shown is read.
    expect(readDates(server)).toEqual(['2030-06-19/1',read]);
    expect(field()).toHaveValue(to.slice(15,25));
    await waitFor(()=>expect(button(name)).toHaveFocus());
    // Back returns to the date before, which is the typed one when the click moved on from it.
    fireEvent.click(button('test back'));
    await server.answer();
    expect(visited.at(-1)).toBe(back);
  });

  it('Today shows today when the typed date was not drawn yet, and keeps the focus',async()=>{
    const server=await renderCalendar('/calendar');
    typeDecember24();
    const today=button('Today');
    clickRightAway(today);
    await server.answer();
    expect(heading()).toHaveTextContent(/^Wed, Jun 19, 2030$/);
    expect(visited).toEqual(['/calendar','/calendar']);
    expect(readDates(server)).toEqual(['null/1']);
    // The calendar on screen stayed, and its field shows its date again.
    expect(field()).toHaveValue('2030-06-19');
    expect(today).toHaveFocus();
  });
});
