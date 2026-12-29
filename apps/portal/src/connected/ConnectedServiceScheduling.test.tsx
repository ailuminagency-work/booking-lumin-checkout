import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {MemoryRouter,useNavigate} from 'react-router-dom';
import {OwnerCalendar,tourDateClosures,type InventoryService,type OwnerInventory} from '@lumin/contracts';
import type {RuntimeClient} from '@lumin/runtime-client';
import {OwnerInventoryPage} from './OwnerInventoryPage';
import {CalendarScheduleEditor} from './CalendarScheduleEditor';

afterEach(cleanup);

const id=(n:number)=>'41000000-0000-4000-8000-'+String(n).padStart(12,'0');
const tenant=id(1),serviceId=id(2);
const service:InventoryService={id:serviceId,name:'Office clean',description:'',active:true,price:8000,taxRateBp:0,
  durationMinutes:90,capacity:1,mode:'TIME_SLOT_SERVICE',turnaroundMinutes:0,locationId:null,categoryId:null,resourceId:null,
  addons:[],questions:[],rental:null,detailing:null};
const inventory:OwnerInventory={tenantId:tenant,businessType:'HOUSEKEEPING',revision:1,currency:'USD',lastMutationId:id(3),
  lastObjectId:serviceId,services:[service],resources:[],locations:[],categories:[]};
const calendar=OwnerCalendar.parse({tenantId:tenant,timezone:'UTC',revision:2,lastMutationId:id(4),date:'2030-06-19',days:1,
  now:'2030-06-19T11:00:00Z',defaults:null,events:[],blocks:[],inventory,schedules:[
    {scope:'business',targetId:null,windows:[{weekday:1,startMinute:540,endMinute:1020}],special:[],policy:null},
    {scope:'service',targetId:serviceId,windows:[{weekday:2,startMinute:600,endMinute:900}],special:[],
      policy:{leadTimeMinutes:60,horizonDays:14,slotIntervalMinutes:30,capacity:1,prepMinutes:0,cleanupMinutes:0,travelMinutes:0}},
  ]});

describe('connected selected-service scheduling',()=>{
  it('saves inclusive package dates in the business timezone and reopens both limits as one edit',()=>{
    const data=OwnerCalendar.parse({...calendar,timezone:'America/New_York',inventory:{...inventory,businessType:'TOURS_EXPERIENCES',
      services:[{...service,mode:'SCHEDULED_CAPACITY',durationMinutes:2880,active:false}]}});
    const save=vi.fn();
    const editor=(value:OwnerCalendar)=><MemoryRouter><CalendarScheduleEditor data={value} save={save} disabled={false}
      onEdit={()=>{}} serviceId={serviceId}/></MemoryRouter>;
    const view=render(editor(data));
    fireEvent.click(screen.getByLabelText('Limit package dates'));
    fireEvent.change(screen.getByLabelText('First package date'),{target:{value:'2030-11-02'}});
    fireEvent.change(screen.getByLabelText('Last package date'),{target:{value:'2030-11-04'}});
    fireEvent.click(screen.getByRole('button',{name:'Save schedule'}));
    const next={start:'2030-11-02T04:00:00.000Z',end:'2030-11-05T05:00:00.000Z'};
    expect(save.mock.calls[0]?.[0]).toMatchObject({action:'schedule',tourDates:{previous:null,next},schedule:{targetId:serviceId}});
    const blocks=tourDateClosures(serviceId,next).map((b,i)=>({...b,id:id(10+i)}));
    view.rerender(editor({...data,revision:5,blocks:blocks.reverse()}));
    expect(screen.getByLabelText('First package date')).toHaveValue('2030-11-02');
    expect(screen.getByLabelText('Last package date')).toHaveValue('2030-11-04');
    expect(screen.queryByRole('button',{name:'Remove block'})).toBeNull();
    fireEvent.click(screen.getByLabelText('Limit package dates'));
    fireEvent.click(screen.getByRole('button',{name:'Save schedule'}));
    expect(save.mock.calls[1]?.[0]).toMatchObject({tourDates:{previous:[id(10),id(11)],next:null}});
  });
  it('composes the existing schedule editor for the selected service',async()=>{
    const read=vi.fn<RuntimeClient['settings']['inventory']>().mockResolvedValue(inventory);
    const load=vi.fn<RuntimeClient['settings']['calendar']>().mockResolvedValue(calendar);
    const save=vi.fn<RuntimeClient['settings']['saveCalendar']>().mockResolvedValue({...calendar,revision:3,lastMutationId:id(5)});
    render(<MemoryRouter initialEntries={['/services/'+serviceId+'?section=scheduling']}>
      <OwnerInventoryPage role="BUSINESS_OWNER" tenantId={tenant} legacy={()=>null} calendarEnabled
        client={{inventory:read,saveInventory:vi.fn(),calendar:load,saveCalendar:save} as unknown as RuntimeClient['settings']}/>
    </MemoryRouter>);
    const scheduling=await screen.findByRole('region',{name:'Scheduling'});
    expect(await screen.findByText('Schedule for Office clean')).toBeVisible();
    expect(scheduling).toHaveTextContent('Hours and limits');
    expect(scheduling).toHaveTextContent('Closures and maintenance');
    expect(scheduling).toHaveTextContent('Scheduling for this service is shown here.');
    expect(screen.queryByRole('link',{name:'Open Availability'})).toBeNull();
    expect(screen.getByRole('link',{name:'Open Calendar'})).toBeVisible();
    expect(screen.getByLabelText('Tuesday')).toBeChecked();
    fireEvent.click(screen.getByRole('button',{name:'Save schedule'}));
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]?.[1]).toMatchObject({action:'schedule',schedule:{scope:'service',targetId:serviceId}});
  });
  it('lists and removes only this service’s blocks',async()=>{
    const other=id(6),businessBlock=id(7),serviceBlock=id(8);
    const blocked=OwnerCalendar.parse({...calendar,blocks:[
      {id:businessBlock,scope:'business',targetId:null,kind:'closure',start:'2030-06-20T16:00:00Z',end:'2030-06-20T18:00:00Z',label:'Business closure'},
      {id:serviceBlock,scope:'service',targetId:serviceId,kind:'closure',start:'2030-06-21T16:00:00Z',end:'2030-06-21T18:00:00Z',label:'Office closure'},
      {id:other,scope:'service',targetId:id(9),kind:'closure',start:'2030-06-22T16:00:00Z',end:'2030-06-22T18:00:00Z',label:'Other closure'},
    ],inventory:{...inventory,services:[service,{...service,id:id(9),name:'Other clean'}]}});
    const read=vi.fn<RuntimeClient['settings']['inventory']>().mockResolvedValue(blocked.inventory);
    const load=vi.fn<RuntimeClient['settings']['calendar']>().mockResolvedValue(blocked);
    const save=vi.fn<RuntimeClient['settings']['saveCalendar']>().mockResolvedValue({...blocked,revision:3,lastMutationId:id(5)});
    render(<MemoryRouter initialEntries={['/services/'+serviceId]}>
      <OwnerInventoryPage role="BUSINESS_OWNER" tenantId={tenant} legacy={()=>null} calendarEnabled
        client={{inventory:read,saveInventory:vi.fn(),calendar:load,saveCalendar:save} as unknown as RuntimeClient['settings']}/>
    </MemoryRouter>);
    expect(await screen.findByText('Office closure')).toBeVisible();
    expect(screen.queryByText('Business closure')).toBeNull();
    expect(screen.queryByText('Other closure')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Remove block'}));
    expect(save.mock.calls[0]?.[1]).toMatchObject({action:'remove',blockId:serviceBlock});
  });
  it('does not offer a schedule editor for a package outline',async()=>{
    const outline:InventoryService={...service,name:'Island weekend',mode:'RESERVATION_GROUP',active:false,price:0,durationMinutes:0};
    const read=vi.fn<RuntimeClient['settings']['inventory']>().mockResolvedValue({...inventory,services:[outline]});
    const load=vi.fn<RuntimeClient['settings']['calendar']>();
    render(<MemoryRouter initialEntries={['/services/'+serviceId]}>
      <OwnerInventoryPage role="BUSINESS_OWNER" tenantId={tenant} legacy={()=>null} calendarEnabled
        client={{inventory:read,saveInventory:vi.fn(),calendar:load,saveCalendar:vi.fn()} as unknown as RuntimeClient['settings']}/>
    </MemoryRouter>);
    const scheduling=await screen.findByRole('region',{name:'Scheduling'});
    expect(scheduling).toHaveTextContent('A package outline has no schedule');
    expect(screen.queryByRole('heading',{name:'Hours and limits'})).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });
  it('keeps package outline setup when the journey query is present',async()=>{
    const outline:InventoryService={...service,name:'Island weekend',mode:'RESERVATION_GROUP',active:false,price:0,durationMinutes:0};
    const read=vi.fn<RuntimeClient['settings']['inventory']>().mockResolvedValue({...inventory,services:[outline]});
    render(<MemoryRouter initialEntries={['/services/'+serviceId+'?tab=journey']}>
      <OwnerInventoryPage role="BUSINESS_OWNER" tenantId={tenant} legacy={()=>null} journeyEnabled
        client={{inventory:read,saveInventory:vi.fn(),journey:vi.fn(),saveJourney:vi.fn(),validateJourney:vi.fn()} as unknown as RuntimeClient['settings']}/>
    </MemoryRouter>);
    expect(await screen.findByRole('region',{name:'Scheduling'})).toHaveTextContent('A package outline has no schedule');
    expect(screen.getByRole('button',{name:'Edit'})).toBeVisible();
    expect(screen.queryByRole('link',{name:'Booking Journey'})).toBeNull();
    expect(screen.queryByRole('link',{name:/Open Booking Journey/})).toBeNull();
    expect(screen.queryByRole('heading',{name:'Booking Journey Composer'})).toBeNull();
  });
  it('opens a read-only preview that leaves Setup editing and scheduling closed',async()=>{
    const read=vi.fn<RuntimeClient['settings']['inventory']>().mockResolvedValue(inventory);
    const load=vi.fn<RuntimeClient['settings']['calendar']>().mockResolvedValue(calendar);
    const save=vi.fn<RuntimeClient['settings']['saveCalendar']>();
    render(<MemoryRouter initialEntries={['/services/'+serviceId+'?preview=1']}>
      <OwnerInventoryPage role="BUSINESS_OWNER" tenantId={tenant} legacy={()=>null} calendarEnabled journeyEnabled
        client={{inventory:read,saveInventory:vi.fn(),calendar:load,saveCalendar:save,journey:vi.fn(),saveJourney:vi.fn(),validateJourney:vi.fn()} as unknown as RuntimeClient['settings']}/>
    </MemoryRouter>);
    const preview=await screen.findByRole('region',{name:'Read-only preview'});
    expect(screen.getByRole('heading',{name:'Office clean'})).toBeVisible();
    expect(preview).toHaveTextContent('Read-only preview. This does not create a booking, hold a time, or take a payment.');
    expect(preview).toHaveTextContent('$80.00');
    expect(screen.getByRole('link',{name:'Preview'})).toHaveAttribute('aria-current','page');
    expect(screen.getByRole('link',{name:'Open Booking Form'})).toHaveAttribute('href','/embed?service='+serviceId);
    expect(screen.getByRole('link',{name:'Open Booking Journey'})).toHaveAttribute('href','/services/'+serviceId+'?tab=journey');
    expect(screen.queryByRole('button',{name:'Edit'})).toBeNull();
    expect(screen.queryByRole('region',{name:'Scheduling'})).toBeNull();
    expect(screen.queryByRole('button',{name:'Save schedule'})).toBeNull();
    expect(load).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
  it('keeps the read-only preview after Setup, Edit, and Back',async()=>{
    const read=vi.fn<RuntimeClient['settings']['inventory']>().mockResolvedValue(inventory);
    function Back(){const navigate=useNavigate();return <button type="button" onClick={()=>navigate(-1)}>Go back</button>;}
    render(<MemoryRouter initialEntries={['/services/'+serviceId+'?preview=1']}>
      <Back/>
      <OwnerInventoryPage role="BUSINESS_OWNER" tenantId={tenant} legacy={()=>null}
        client={{inventory:read,saveInventory:vi.fn()} as unknown as RuntimeClient['settings']}/>
    </MemoryRouter>);
    expect(await screen.findByRole('region',{name:'Read-only preview'})).toBeVisible();
    fireEvent.click(screen.getByRole('link',{name:'Setup'}));
    fireEvent.click(await screen.findByRole('button',{name:'Edit'}));
    expect(await screen.findByRole('heading',{name:'Setup'})).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Go back'}));
    expect(await screen.findByRole('region',{name:'Read-only preview'})).toBeVisible();
    expect(screen.queryByRole('button',{name:'Save service'})).toBeNull();
    expect(screen.queryByRole('heading',{name:'Setup'})).toBeNull();
  });
  it('closes the service editor when Back restores the scheduling query',async()=>{
    const read=vi.fn<RuntimeClient['settings']['inventory']>().mockResolvedValue(inventory);
    function Back(){const navigate=useNavigate();return <button type="button" onClick={()=>navigate(-1)}>Go back</button>;}
    render(<MemoryRouter initialEntries={['/services/'+serviceId+'?section=scheduling']}>
      <Back/>
      <OwnerInventoryPage role="BUSINESS_OWNER" tenantId={tenant} legacy={()=>null}
        client={{inventory:read,saveInventory:vi.fn()} as unknown as RuntimeClient['settings']}/>
    </MemoryRouter>);
    expect(await screen.findByRole('region',{name:'Scheduling'})).toBeVisible();
    fireEvent.click(screen.getByRole('link',{name:'Setup'}));
    fireEvent.click(await screen.findByRole('button',{name:'Edit'}));
    expect(await screen.findByRole('heading',{name:'Setup'})).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Go back'}));
    expect(await screen.findByRole('region',{name:'Scheduling'})).toBeVisible();
    expect(screen.getByText('Scheduling for this service is shown here.')).toBeVisible();
    expect(screen.queryByRole('button',{name:'Save service'})).toBeNull();
    expect(screen.queryByRole('heading',{name:'Setup'})).toBeNull();
  });
  it('closes the service editor when Back restores a package outline query',async()=>{
    const outline:InventoryService={...service,name:'Island weekend',mode:'RESERVATION_GROUP',active:false,price:0,durationMinutes:0};
    const read=vi.fn<RuntimeClient['settings']['inventory']>().mockResolvedValue({...inventory,services:[outline]});
    function Back(){const navigate=useNavigate();return <button type="button" onClick={()=>navigate(-1)}>Go back</button>;}
    render(<MemoryRouter initialEntries={['/services/'+serviceId+'?tab=journey']}>
      <Back/>
      <OwnerInventoryPage role="BUSINESS_OWNER" tenantId={tenant} legacy={()=>null} journeyEnabled
        client={{inventory:read,saveInventory:vi.fn(),journey:vi.fn(),saveJourney:vi.fn(),validateJourney:vi.fn()} as unknown as RuntimeClient['settings']}/>
    </MemoryRouter>);
    expect(await screen.findByRole('region',{name:'Scheduling'})).toHaveTextContent('A package outline has no schedule');
    fireEvent.click(screen.getByRole('link',{name:'Setup'}));
    fireEvent.click(await screen.findByRole('button',{name:'Edit'}));
    expect(await screen.findByRole('heading',{name:'Setup'})).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Go back'}));
    expect(await screen.findByRole('button',{name:'Edit'})).toBeVisible();
    expect(screen.queryByRole('button',{name:'Save service'})).toBeNull();
    expect(screen.getByRole('region',{name:'Scheduling'})).toHaveTextContent('A package outline has no schedule');
  });
  it('keeps a package outline preview without a journey editor',async()=>{
    const outline:InventoryService={...service,name:'Island weekend',mode:'RESERVATION_GROUP',active:false,price:0,durationMinutes:0};
    const read=vi.fn<RuntimeClient['settings']['inventory']>().mockResolvedValue({...inventory,services:[outline]});
    render(<MemoryRouter initialEntries={['/services/'+serviceId+'?preview=1']}>
      <OwnerInventoryPage role="BUSINESS_OWNER" tenantId={tenant} legacy={()=>null} journeyEnabled
        client={{inventory:read,saveInventory:vi.fn(),journey:vi.fn(),saveJourney:vi.fn(),validateJourney:vi.fn()} as unknown as RuntimeClient['settings']}/>
    </MemoryRouter>);
    const preview=await screen.findByRole('region',{name:'Read-only preview'});
    expect(screen.getByRole('heading',{name:'Island weekend'})).toBeVisible();
    expect(preview).toHaveTextContent('This package outline cannot be activated.');
    expect(screen.getByRole('link',{name:'Open Booking Form'})).toHaveAttribute('href','/embed');
    expect(screen.queryByRole('link',{name:'Open Booking Journey'})).toBeNull();
    expect(screen.queryByRole('button',{name:'Edit'})).toBeNull();
    expect(screen.queryByRole('heading',{name:'Booking Journey Composer'})).toBeNull();
  });
  it('keeps the Availability link until the calendar editor is enabled',async()=>{
    const read=vi.fn<RuntimeClient['settings']['inventory']>().mockResolvedValue(inventory);
    render(<MemoryRouter initialEntries={['/services/'+serviceId]}>
      <OwnerInventoryPage role="BUSINESS_OWNER" tenantId={tenant} legacy={()=>null}
        client={{inventory:read,saveInventory:vi.fn()} as unknown as RuntimeClient['settings']}/>
    </MemoryRouter>);
    const scheduling=await screen.findByRole('region',{name:'Scheduling'});
    expect(scheduling).toHaveTextContent('stay on Availability');
    expect(screen.getByRole('link',{name:'Open Availability'})).toHaveAttribute('href','/calendar/availability');
    expect(screen.queryByRole('heading',{name:'Hours and limits'})).toBeNull();
  });
});
