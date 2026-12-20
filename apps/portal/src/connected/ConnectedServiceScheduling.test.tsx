import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {OwnerCalendar,type InventoryService,type OwnerInventory} from '@lumin/contracts';
import type {RuntimeClient} from '@lumin/runtime-client';
import {OwnerInventoryPage} from './OwnerInventoryPage';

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
