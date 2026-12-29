import {Profiler,useEffect} from 'react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MemoryRouter,Route,Routes,useLocation,useNavigate} from 'react-router-dom';
import {OwnerCalendar,type OwnerInventory} from '@lumin/contracts';
import type {RuntimeClient} from '@lumin/runtime-client';
import {OwnerCalendarPage} from './OwnerCalendarPage';

// The connected calendar page draws a new calendar for every date and view, and again for every reload, so the
// control the owner pressed is replaced while the next view loads. These tests drive the real page with a fake
// backend and check where keyboard focus ends up afterwards.
// React may run a calendar's effects in a later task than the one that drew it. So that a test presses a control only
// once the calendar is in place, effects included, the first read is answered inside act(), which runs them.
afterEach(cleanup);
const id=(n:number)=>`7c23294a-64be-4e32-b30a-${String(n).padStart(12,'0')}`;
const tenant=id(1),bay=id(3),today='2030-06-19';
const inventory:OwnerInventory={tenantId:tenant,businessType:'AUTO_DETAILING',revision:4,currency:'USD',lastMutationId:id(5),
  lastObjectId:bay,services:[],resources:[{id:bay,name:'Bay 02',kind:'bay',mode:'exclusive',active:true,maintenance:false,
    capacity:1,turnaroundMinutes:0,locationId:null,categoryId:null,vehicle:null}],locations:[],categories:[]};
const snapshot=(date:string,days:1|7)=>OwnerCalendar.parse({tenantId:tenant,timezone:'UTC',revision:7,lastMutationId:id(6),
  date,days,now:today+'T11:00:00Z',defaults:null,events:[],blocks:[],inventory,schedules:[]});

/** Every location the router rendered, in order: one entry per navigation. */
let visited:string[]=[];
/** The browser's own Back and Forward: they move through history without focusing anything on the page. */
let go:(delta:number)=>void=()=>{};
function Harness(){
  const location=useLocation(),navigate=useNavigate();
  go=delta=>{navigate(delta);};
  useEffect(()=>{visited.push(location.pathname+location.search);},[location]);
  return <p>
    <button type="button" onClick={()=>navigate(-1)}>test back</button>
    <button type="button">somewhere else</button>
  </p>;
}
/** Backend reads answer at once unless a test holds them. */
function backend(){
  let held=false;
  const waiting:(()=>void)[]=[];
  const calendar=vi.fn((_tenant:string,date:string|null,days:1|7)=>new Promise<OwnerCalendar>(resolve=>{
    const answer=()=>resolve(snapshot(date??today,days));
    if(held)waiting.push(answer);else answer();
  }));
  return {calendar,hold(){held=true;},release(){held=false;waiting.splice(0).forEach(answer=>answer());},
    client:{calendar,saveCalendar:vi.fn(),checkCalendar:vi.fn()} as unknown as RuntimeClient['settings']};
}
/** Renders the page. `onCommit` is called each time React commits it, before the effects of that commit run. */
async function renderCalendar(path:string,onCommit?:()=>void){
  visited=[];
  const server=backend();
  server.hold();
  const page=<OwnerCalendarPage client={server.client} tenantId={tenant} role="BUSINESS_OWNER"/>;
  render(<MemoryRouter initialEntries={['/elsewhere',path]} initialIndex={1}>
    <Routes>
      <Route path="/calendar" element={onCommit?<Profiler id="calendar" onRender={onCommit}>{page}</Profiler>:page}/>
      <Route path="*" element={<h1>Somewhere else</h1>}/>
    </Routes>
    <Harness/>
  </MemoryRouter>);
  await act(async()=>{server.release();});
  return server;
}
const control=(name:string)=>screen.getByRole('button',{name});
const period=(name:string|RegExp)=>screen.findByRole('heading',{level:2,name});
const reads=(server:ReturnType<typeof backend>)=>server.calendar.mock.calls.map(([,date,days])=>(date??'today')+'/'+days);
/** Presses a control the way a keyboard user does: it has focus, then it is activated. */
function press(name:string){
  const button=control(name);
  button.focus();
  fireEvent.click(button);
  return button;
}

describe('connected calendar: the control that redraws the calendar keeps the keyboard',()=>{
  it.each([
    ['Next','/calendar?date=2030-06-19','Thu, Jun 20, 2030','/calendar?date=2030-06-20','2030-06-20/1'],
    ['Previous','/calendar?date=2030-06-19','Tue, Jun 18, 2030','/calendar?date=2030-06-18','2030-06-18/1'],
    ['Week','/calendar?date=2030-06-19','Week of Wed, Jun 19, 2030','/calendar?date=2030-06-19&view=week','2030-06-19/7'],
    ['Day','/calendar?date=2030-06-19&view=week','Wed, Jun 19, 2030','/calendar?date=2030-06-19','2030-06-19/1'],
    ['Today','/calendar?date=2030-06-25','Wed, Jun 19, 2030','/calendar','today/1'],
  ])('%s moves once, and the redrawn calendar gives it the focus back',async(name,from,heading,to,read)=>{
    const server=await renderCalendar(from);
    const pressed=press(name);
    // One navigation per press, as before.
    expect(visited).toEqual([from,to]);
    await period(heading);
    expect(reads(server).slice(1)).toEqual([read]);
    expect(control(name)).not.toBe(pressed);
    await waitFor(()=>expect(control(name)).toHaveFocus());
  });

  it.each([
    ['Today','/calendar'],
    ['Refresh calendar','/calendar?date=2030-06-19'],
  ])('%s reads the calendar again without moving, and focus returns to it',async(name,from)=>{
    const server=await renderCalendar(from);
    const pressed=press(name);
    await waitFor(()=>expect(pressed).not.toBeInTheDocument());
    await waitFor(()=>expect(control(name)).toHaveFocus());
    expect(visited).toEqual([from]);
    expect(server.calendar).toHaveBeenCalledTimes(2);
  });

  it('leaves focus where the owner put it while the next view was loading',async()=>{
    const server=await renderCalendar('/calendar?date=2030-06-19');
    server.hold();
    press('Next');
    expect(await screen.findByText('Loading your calendar…')).toBeInTheDocument();
    const elsewhere=control('somewhere else');
    elsewhere.focus();
    await act(async()=>{server.release();});
    await period('Thu, Jun 20, 2030');
    expect(elsewhere).toHaveFocus();
    expect(control('Next')).not.toHaveFocus();
  });

  it('gives focus to the period heading when the pressed button is disabled in the new view',async()=>{
    await renderCalendar('/calendar?date=1900-01-02');
    press('Previous');
    const heading=await period(/Jan 1, 1900$/);
    expect(control('Previous')).toBeDisabled();
    await waitFor(()=>expect(heading).toHaveFocus());
  });

  it('keeps focus on Day when the calendar already shows that day, without reading it again',async()=>{
    const server=await renderCalendar('/calendar?date=2030-06-19');
    const day=press('Day');
    expect(day).toBeInTheDocument();
    expect(day).toHaveFocus();
    expect(server.calendar).toHaveBeenCalledTimes(1);
  });

  it('does not pull focus into the calendar when Back returns to a date a button moved to',async()=>{
    const server=await renderCalendar('/calendar?date=2030-06-19');
    press('Next');
    await period('Thu, Jun 20, 2030');
    await waitFor(()=>expect(control('Next')).toHaveFocus());
    const back=control('test back');
    back.focus();
    // The calendar Back returns to is drawn inside act(), effects included, before focus is checked.
    server.hold();
    fireEvent.click(back);
    await act(async()=>{server.release();});
    await period('Wed, Jun 19, 2030');
    expect(back).toHaveFocus();
  });

  it('keeps every control name the acceptance suites use',async()=>{
    await renderCalendar('/calendar?date=2030-06-19');
    for(const name of ['Day','Week','Previous','Today','Next','Refresh calendar'])expect(control(name)).toBeInTheDocument();
    expect(screen.getByLabelText('Calendar date')).toBeInTheDocument();
    expect(screen.getByRole('combobox',{name:'Resource filter'})).toBeInTheDocument();
  });
});

describe('connected calendar: a control used before React has run the effects of the calendar it is in',()=>{
  // In a browser React can run a calendar's effects in a later task than the one that drew it, and a quick press can
  // land in between. Here the press happens while React commits the calendar, so it always lands before its effects.
  it.each([
    ['Next','Thu, Jun 20, 2030',['/calendar?date=2030-06-20'],['2030-06-19/1','2030-06-20/1']],
    ['Refresh calendar','Wed, Jun 19, 2030',[],['2030-06-19/1','2030-06-19/1']],
  ])('%s still gets the focus back from the calendar drawn for it',async(name,heading,moves,read)=>{
    let pressed:HTMLElement|undefined;
    const server=await renderCalendar('/calendar?date=2030-06-19',()=>{
      const button=pressed?null:screen.queryByRole('button',{name});
      if(!button)return;
      pressed=button;
      button.focus();
      // A plain DOM click, since act() cannot be entered while React is committing.
      button.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));
    });
    expect(pressed).toBeDefined();
    expect(pressed).not.toBeInTheDocument();
    await period(heading);
    expect(visited).toEqual(['/calendar?date=2030-06-19',...moves]);
    expect(reads(server)).toEqual(read);
    await waitFor(()=>expect(control(name)).toHaveFocus());
  });
});

describe('connected calendar: a word for a calendar that was never drawn',()=>{
  // The browser's Back and Forward leave nothing on the page focused, so a word left over would be free to move focus.
  it('is not used when Back and Forward return to the date a button moved to while it was loading',async()=>{
    const server=await renderCalendar('/calendar?date=2030-06-19');
    server.hold();
    press('Next');
    expect(screen.getByText('Loading your calendar…')).toBeInTheDocument();
    expect(document.activeElement).toBe(document.body);
    act(()=>go(-1));
    act(()=>go(1));
    await act(async()=>{server.release();});
    await period('Thu, Jun 20, 2030');
    expect(visited).toEqual(['/calendar?date=2030-06-19','/calendar?date=2030-06-20','/calendar?date=2030-06-19','/calendar?date=2030-06-20']);
    expect(reads(server)).toEqual(['2030-06-19/1','2030-06-20/1','2030-06-19/1','2030-06-20/1']);
    expect(document.activeElement).toBe(document.body);
  });

  it('is not used when Back and Forward return to the calendar that was being read again',async()=>{
    const server=await renderCalendar('/calendar?date=2030-06-19');
    server.hold();
    press('Refresh calendar');
    expect(screen.getByText('Loading your calendar…')).toBeInTheDocument();
    act(()=>go(-1));
    expect(screen.getByRole('heading',{level:1,name:'Somewhere else'})).toBeInTheDocument();
    act(()=>go(1));
    await act(async()=>{server.release();});
    await period('Wed, Jun 19, 2030');
    expect(visited).toEqual(['/calendar?date=2030-06-19','/elsewhere','/calendar?date=2030-06-19']);
    expect(reads(server)).toEqual(['2030-06-19/1','2030-06-19/1','2030-06-19/1']);
    expect(document.activeElement).toBe(document.body);
  });

  it('is used by the calendar of the same visit once a failed read is retried',async()=>{
    const server=await renderCalendar('/calendar?date=2030-06-19');
    server.calendar.mockRejectedValueOnce(new Error('offline'));
    press('Next');
    const retry=await screen.findByRole('button',{name:'Retry'});
    expect(screen.getByRole('alert')).toHaveTextContent('We could not verify the schedule.');
    press('Retry');
    await period('Thu, Jun 20, 2030');
    expect(retry).not.toBeInTheDocument();
    await waitFor(()=>expect(control('Next')).toHaveFocus());
  });
});
