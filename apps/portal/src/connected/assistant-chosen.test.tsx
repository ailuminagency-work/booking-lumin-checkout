import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {useSyncExternalStore} from 'react';
import {MemoryRouter,useLocation} from 'react-router-dom';
import {afterEach,expect,it,vi} from 'vitest';
import {AssistantPlace,OwnerCalendar,type OwnerInventory} from '@lumin/contracts';
import type {RuntimeClient} from '@lumin/runtime-client';
import {MediaAssets} from '../pages/MediaAssets';
import {CalendarScheduleEditor} from './CalendarScheduleEditor';
import {OwnerCalendarPage} from './OwnerCalendarPage';
import {assistantPlace,chosenRecord,watchChosen} from './assistant-place';

/** What is chosen on a page and does not stand in its address. */
afterEach(cleanup);
const id=(n:number)=>`7c23294a-64be-4e32-b30a-${String(n).padStart(12,'0')}`,tenant=id(1),bay=id(3),wash=id(4),pier=id(7);
const inventory:OwnerInventory={tenantId:tenant,businessType:'AUTO_DETAILING',revision:4,currency:'USD',lastMutationId:id(5),lastObjectId:bay,categories:[],locations:[],
  services:[{id:wash,name:'Wash',mode:'APPOINTMENT',active:true,price:4500,currency:'USD',durationMinutes:60,turnaroundMinutes:0,capacity:1,resourceIds:[],locationId:null,categoryId:null,rental:null,detailing:null,addOns:[],questions:[],depositAmount:0,taxBasisPoints:0,description:null} as unknown as OwnerInventory['services'][number]],
  resources:[{id:bay,name:'Bay 02',kind:'bay',mode:'exclusive',active:true,maintenance:false,capacity:1,turnaroundMinutes:0,locationId:null,categoryId:null,vehicle:null}]};
const data={tenantId:tenant,timezone:'UTC',revision:7,lastMutationId:id(6),date:'2030-06-19',days:1,now:'2030-06-19T11:00:00Z',defaults:null,events:[],blocks:[],inventory,schedules:[]} as unknown as OwnerCalendar;
let place:AssistantPlace|undefined;
/** Reads it like the panel of the assistant. */
function Probe(){
  const {pathname,search}=useLocation(),chosen=useSyncExternalStore(watchChosen,chosenRecord);
  place=assistantPlace(pathname,search,chosen);
  return null;
}
const at=(path:string,page:JSX.Element)=>render(<MemoryRouter initialEntries={[path]}>{page}<Probe/></MemoryRouter>);

it('names the unit or service that is chosen on Availability, until the page is left',async()=>{
  const client={calendar:vi.fn(async()=>data),saveCalendar:vi.fn(),checkCalendar:vi.fn()} as unknown as RuntimeClient['settings'];
  for(const path of ['/calendar/availability','/settings/availability']){
    const page=<OwnerCalendarPage client={client} tenantId={tenant} role="BUSINESS_OWNER"/>;
    let shown!:ReturnType<typeof at>;
    await act(async()=>{shown=at(path,page);});
    expect(place).toEqual({domain:'availability',record:null});
    const choose=(value:string)=>fireEvent.change(screen.getByLabelText('Schedule for'),{target:{value}});
    choose(bay);
    expect(place).toEqual({domain:'availability',record:{type:'unit',id:bay}});
    // Exactly what the server takes.
    expect(AssistantPlace.parse(place)).toEqual(place);
    choose(wash);
    expect(place).toEqual({domain:'availability',record:{type:'service',id:wash}});
    choose('business');
    expect(place!.record).toBeNull();
    choose(bay);
    shown.rerender(<MemoryRouter initialEntries={[path]}><Probe/></MemoryRouter>);
    expect(place!.record).toBeNull();
    cleanup();
  }
});
it('leaves the service of the address alone where its own schedule is open',()=>{
  at('/services/'+wash+'?section=scheduling',<CalendarScheduleEditor data={data} save={()=>{}} disabled={false} onEdit={()=>{}} serviceId={wash}/>);
  expect(place).toEqual({domain:'availability',record:{type:'service',id:wash}});
  expect(chosenRecord()).toBeNull();
});
it('names the picture that is managed in the Media library, and never one without an id',()=>{
  const assets=[{id:pier,label:'Pier',altText:'Pier',mimeType:'image/png'},{id:'sample-1',label:'Sample',altText:null,mimeType:'image/png'}];
  at('/media',<MediaAssets assets={assets} scope="Test" change={async()=>''}/>);
  expect(place).toEqual({domain:'media',record:null});
  const [first,second]=screen.getAllByRole('button',{name:'Manage'});
  fireEvent.click(first!);
  expect(place).toEqual({domain:'media',record:{type:'picture',id:pier}});
  expect(AssistantPlace.parse(place)).toEqual(place);
  fireEvent.click(second!);
  expect(place!.record).toBeNull();
  fireEvent.click(screen.getAllByRole('button',{name:'Manage'})[0]!);
  fireEvent.click(screen.getByRole('button',{name:'Close'}));
  expect(place!.record).toBeNull();
});
