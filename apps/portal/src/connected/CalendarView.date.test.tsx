import {useEffect} from 'react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MemoryRouter,Route,Routes,useLocation,useNavigate} from 'react-router-dom';
import {OwnerCalendar,type OwnerInventory} from '@lumin/contracts';
import type {RuntimeClient} from '@lumin/runtime-client';
import {DATE_SETTLE_MS} from '../pages/platform/shared';
import {OwnerCalendarPage} from './OwnerCalendarPage';

// The connected calendar page draws a new calendar for every date, "Calendar date" field included, after reading
// that date from the backend. These tests drive the real page with a fake backend and count what it is asked.
afterEach(()=>{cleanup();vi.useRealTimers();});
const id=(n:number)=>`7c23294a-64be-4e32-b30a-${String(n).padStart(12,'0')}`;
const tenant=id(1),bay=id(3);
const inventory:OwnerInventory={tenantId:tenant,businessType:'AUTO_DETAILING',revision:4,currency:'USD',lastMutationId:id(5),
  lastObjectId:bay,services:[],resources:[{id:bay,name:'Bay 02',kind:'bay',mode:'exclusive',active:true,maintenance:false,
    capacity:1,turnaroundMinutes:0,locationId:null,categoryId:null,vehicle:null}],locations:[],categories:[]};
const snapshot=(date:string,days:1|7)=>OwnerCalendar.parse({tenantId:tenant,timezone:'UTC',revision:7,lastMutationId:id(6),
  date,days,now:'2030-06-19T11:00:00Z',defaults:null,events:[],blocks:[],inventory,schedules:[]});

/** Every location the router rendered, in order: one entry per URL change. */
let visited:string[]=[];
function Harness(){
  const location=useLocation(),navigate=useNavigate();
  useEffect(()=>{visited.push(location.pathname+location.search);},[location]);
  return <p>
    <button type="button" onClick={()=>navigate(-1)}>test back</button>
    <button type="button" onClick={()=>navigate(1)}>test forward</button>
  </p>;
}
/** Backend reads answer at once unless a test holds them. */
function backend(){
  let held=false;
  const waiting:(()=>void)[]=[];
  const calendar=vi.fn((_tenant:string,date:string|null,days:1|7)=>new Promise<OwnerCalendar>(resolve=>{
    const answer=()=>resolve(snapshot(date??'2030-06-19',days));
    if(held)waiting.push(answer);else answer();
  }));
  return {calendar,hold(){held=true;},release(){held=false;waiting.splice(0).forEach(answer=>answer());},
    client:{calendar,saveCalendar:vi.fn(),checkCalendar:vi.fn()} as unknown as RuntimeClient['settings']};
}
/** Renders the page. The first read is answered inside act(), so the calendar it draws has run its effects. */
async function renderCalendar(path='/calendar?date=2030-06-19'){
  visited=[];
  const server=backend();
  server.hold();
  render(<MemoryRouter initialEntries={['/elsewhere',path]} initialIndex={1}>
    <Routes>
      <Route path="/calendar" element={<OwnerCalendarPage client={server.client} tenantId={tenant} role="BUSINESS_OWNER"/>}/>
      <Route path="*" element={<h1>Somewhere else</h1>}/>
    </Routes>
    <Harness/>
  </MemoryRouter>);
  await act(async()=>{server.release();});
  return server;
}
const field=()=>screen.findByLabelText<HTMLInputElement>('Calendar date');
const period=(name:string)=>screen.findByRole('heading',{level:2,name});
const readDates=(server:ReturnType<typeof backend>)=>server.calendar.mock.calls.map(([,date,days])=>date+'/'+days);

/**
 * One key press as Chrome reports it on a date input: keydown, then input/change only when the key changed the
 * control's value, then keyup.
 */
function press(input:HTMLInputElement,key:string,value?:string){
  fireEvent.keyDown(input,{key});
  if(value!==undefined)fireEvent.change(input,{target:{value}});
  fireEvent.keyUp(input,{key});
}
/**
 * 12/24/2030 typed over 06/19/2030, as Chrome reports it: every key that changes a part reports a complete date,
 * first for unintended months and days and then for years that are not finished.
 */
function typeDecember24(input:HTMLInputElement){
  press(input,'1','2030-01-19');
  press(input,'2','2030-12-19');
  press(input,'2','2030-12-02');
  press(input,'4','2030-12-24');
  press(input,'2','0002-12-24');
  press(input,'0','0020-12-24');
  press(input,'3','0203-12-24');
  press(input,'0','2030-12-24');
}
const rest=(ms:number)=>act(()=>new Promise<void>(done=>setTimeout(done,ms)));

describe('connected calendar: typing a date',()=>{
  it('moves once, on Enter, to the date that was typed, without reading the dates on the way',async()=>{
    const server=await renderCalendar();
    const input=await field();
    expect(input).toHaveValue('2030-06-19');
    input.focus();
    typeDecember24(input);
    // Still being typed: the field shows it and the calendar has not moved or read anything, even after a pause.
    expect(input).toHaveValue('2030-12-24');
    await rest(DATE_SETTLE_MS+100);
    expect(visited).toEqual(['/calendar?date=2030-06-19']);
    expect(readDates(server)).toEqual(['2030-06-19/1']);
    expect(screen.getByRole('heading',{level:2,name:'Wed, Jun 19, 2030'})).toBeInTheDocument();
    fireEvent.keyDown(input,{key:'Enter'});
    await period('Tue, Dec 24, 2030');
    expect(visited).toEqual(['/calendar?date=2030-06-19','/calendar?date=2030-12-24']);
    expect(readDates(server)).toEqual(['2030-06-19/1','2030-12-24/1']);
    // The calendar was drawn anew. Its field shows the date and has the focus the redraw took from the old one.
    const redrawn=await field();
    expect(redrawn).not.toBe(input);
    expect(redrawn).toHaveValue('2030-12-24');
    await waitFor(()=>expect(redrawn).toHaveFocus());
  });

  it('moves once when the owner leaves the field, and keeps the keyboard in the field',async()=>{
    const server=await renderCalendar();
    const input=await field();
    input.focus();
    typeDecember24(input);
    // A blur that hands the focus to nothing, such as a click on no control.
    fireEvent.blur(input);
    await period('Tue, Dec 24, 2030');
    expect(visited).toEqual(['/calendar?date=2030-06-19','/calendar?date=2030-12-24']);
    expect(readDates(server)).toEqual(['2030-06-19/1','2030-12-24/1']);
    const redrawn=await field();
    await waitFor(()=>expect(redrawn).toHaveFocus());
    expect(document.activeElement).not.toBe(document.body);
  });

  it('moves once for arrow-key steps, when they are confirmed',async()=>{
    const server=await renderCalendar();
    const input=await field();
    input.focus();
    for(const value of ['2030-06-20','2030-06-21','2030-06-22'])press(input,'ArrowUp',value);
    await rest(DATE_SETTLE_MS+100);
    expect(visited).toHaveLength(1);
    fireEvent.keyDown(input,{key:'Enter'});
    await period('Sat, Jun 22, 2030');
    expect(visited).toEqual(['/calendar?date=2030-06-19','/calendar?date=2030-06-22']);
    expect(readDates(server)).toEqual(['2030-06-19/1','2030-06-22/1']);
  });

  it('moves at once, and only once, for a date chosen without the keyboard',async()=>{
    const server=await renderCalendar();
    const input=await field();
    // The picker, or a test driver that sets the whole value, reports one change and no keys.
    fireEvent.change(input,{target:{value:'2030-06-20'}});
    expect(visited).toEqual(['/calendar?date=2030-06-19','/calendar?date=2030-06-20']);
    await period('Thu, Jun 20, 2030');
    expect(readDates(server)).toEqual(['2030-06-19/1','2030-06-20/1']);
    expect(await field()).toHaveValue('2030-06-20');
  });

  it('keeps the seven-day view and the resource filter',async()=>{
    const server=await renderCalendar('/calendar?date=2030-06-19&view=week&resource='+bay);
    const input=await field();
    input.focus();
    typeDecember24(input);
    fireEvent.keyDown(input,{key:'Enter'});
    await period('Week of Tue, Dec 24, 2030');
    expect(visited.at(-1)).toBe('/calendar?date=2030-12-24&view=week&resource='+bay);
    expect(readDates(server)).toEqual(['2030-06-19/7','2030-12-24/7']);
    expect(screen.getByRole('combobox',{name:'Resource filter'})).toHaveValue(bay);
  });

  it('puts the date on screen back when the field is left with a date the calendar cannot show',async()=>{
    const server=await renderCalendar();
    const input=await field();
    input.focus();
    press(input,'0','');
    press(input,'0','');
    press(input,'0','');
    press(input,'2','0002-06-19');
    fireEvent.keyDown(input,{key:'Enter'});
    expect(input).toHaveValue('2030-06-19');
    press(input,'Backspace','');
    fireEvent.blur(input);
    expect(input).toHaveValue('2030-06-19');
    await rest(DATE_SETTLE_MS+100);
    expect(visited).toEqual(['/calendar?date=2030-06-19']);
    expect(readDates(server)).toEqual(['2030-06-19/1']);
  });

  it('does nothing when the date typed is the one on screen',async()=>{
    const server=await renderCalendar();
    const input=await field();
    input.focus();
    press(input,'1','2030-01-19');
    press(input,'6','2030-06-19');
    fireEvent.keyDown(input,{key:'Enter'});
    fireEvent.blur(input);
    expect(visited).toHaveLength(1);
    expect(readDates(server)).toHaveLength(1);
  });

  it('keeps the label, accessible name and date range of the field',async()=>{
    await renderCalendar();
    const input=await field();
    expect(input).toHaveAttribute('aria-label','Calendar date');
    expect(input).toHaveAttribute('type','date');
    expect(input).toHaveAttribute('min','1900-01-01');
    expect(input).toHaveAttribute('max','9998-12-31');
    expect(input.closest('label')).toHaveTextContent(/^Calendar date$/);
  });
});

describe('connected calendar: history and focus after a date is chosen',()=>{
  it('adds one history entry per date, so Back returns to the date before, without moving focus into the field',async()=>{
    const server=await renderCalendar();
    const input=await field();
    input.focus();
    typeDecember24(input);
    fireEvent.keyDown(input,{key:'Enter'});
    await period('Tue, Dec 24, 2030');
    const back=screen.getByRole('button',{name:'test back'});
    back.focus();
    // The calendar Back returns to is drawn inside act(), effects included, before focus is checked.
    server.hold();
    fireEvent.click(back);
    await act(async()=>{server.release();});
    await period('Wed, Jun 19, 2030');
    expect(await field()).toHaveValue('2030-06-19');
    expect(back).toHaveFocus();
    fireEvent.click(back);
    expect(await screen.findByRole('heading',{name:'Somewhere else'})).toBeVisible();
    expect(readDates(server)).toEqual(['2030-06-19/1','2030-12-24/1','2030-06-19/1']);
  });

  it('leaves focus where the owner put it while the new date was loading',async()=>{
    const server=await renderCalendar();
    const input=await field();
    input.focus();
    typeDecember24(input);
    server.hold();
    fireEvent.keyDown(input,{key:'Enter'});
    expect(await screen.findByText('Loading your calendar…')).toBeInTheDocument();
    const elsewhere=screen.getByRole('button',{name:'test forward'});
    elsewhere.focus();
    await act(async()=>{server.release();});
    await period('Tue, Dec 24, 2030');
    expect(elsewhere).toHaveFocus();
    expect(await field()).not.toHaveFocus();
  });

  it('does not take focus for the buttons that move the calendar',async()=>{
    await renderCalendar();
    await field();
    fireEvent.click(screen.getByRole('button',{name:'Next'}));
    await period('Thu, Jun 20, 2030');
    // The redrawn calendar has handed the focus to the button that moved it, not to the field.
    await waitFor(()=>expect(screen.getByRole('button',{name:'Next'})).toHaveFocus());
    expect(await field()).not.toHaveFocus();
    expect(visited.at(-1)).toBe('/calendar?date=2030-06-20');
  });
});
