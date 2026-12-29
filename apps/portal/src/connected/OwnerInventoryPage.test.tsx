import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {type OwnerInventory,type SaveOwnerInventory} from '@lumin/contracts';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {OwnerInventoryPage} from './OwnerInventoryPage';
import {within} from '@testing-library/react';

afterEach(cleanup);
const tenant='41000000-0000-4000-8000-000000000001',id='41000000-0000-4000-8000-000000000002';
const empty:OwnerInventory={tenantId:tenant,businessType:'HOUSEKEEPING',revision:0,currency:'USD',lastMutationId:null,
  lastObjectId:null,services:[],resources:[],categories:[],locations:[]};
function start(data=empty,role='BUSINESS_OWNER',path='/services/new'){
  const inventory=vi.fn<RuntimeClient['settings']['inventory']>().mockResolvedValue(data);
  const saveInventory=vi.fn<RuntimeClient['settings']['saveInventory']>().mockRejectedValue(new SettingsError('unknown'));
  render(<MemoryRouter initialEntries={[path]}>
    <OwnerInventoryPage client={{inventory,saveInventory} as unknown as RuntimeClient['settings']}
      role={role} tenantId={tenant} legacy={()=>null}/>
  </MemoryRouter>);
  return {inventory,saveInventory};
}
const button=(name:string)=>screen.getByRole('button',{name});
const set=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name),{target:{value}});
async function fill(price:string,questions=false){
  await screen.findByRole('heading',{name:'Service setup'});
  if(questions)fireEvent.click(screen.getByRole('checkbox',{name:'Customer questions'}));
  fireEvent.click(button('Continue to details'));
  expect(screen.getByRole('heading',{name:'Fill in details'})).toBeVisible();
  set('Name','  Office clean  ');
  set('Description','Grüße 🌿');
  set('Price',price);
  set('Duration (minutes)','90');
}
describe('owner inventory controls',()=>{
  it.each([['HOUSEKEEPING','JPY','800',800],['JUNK_REMOVAL','KWD','3.507',3507]] as const)(
    'uses the operating profile and currency scale for %s',async(businessType,currency,price,amount)=>{
      const {saveInventory}=start({...empty,businessType,currency});
      await fill(price,true);
      expect(screen.queryByLabelText('Vehicle type 1')).toBeNull();
      expect(screen.queryByLabelText('Guest limit')).toBeNull();
      expect(screen.queryByLabelText('Pricing period')).toBeNull();
      fireEvent.click(button('Add question'));
      set('Question 1','Choose extras');
      set('Question type 1','multi_choice');
      set('Choice 1.1','First');
      set('Choice 1.2','Discard');
      fireEvent.click(button('Add choice 1'));
      set('Choice 1.3','Second');
      fireEvent.click(button('Remove choice 1.2'));
      fireEvent.click(button('Review service'));
      expect(saveInventory).not.toHaveBeenCalled();
      fireEvent.click(button('Save service'));
      expect(saveInventory).toHaveBeenCalledOnce();
      const input:SaveOwnerInventory=saveInventory.mock.calls[0]![1];
      expect(input).toMatchObject({action:'service',revision:0,service:{id:null,name:'Office clean',description:'Grüße 🌿',
        price:amount,mode:'TIME_SLOT_SERVICE',durationMinutes:90,questions:[{kind:'multi_choice',choices:[{label:'First'},{label:'Second'}]}]}});
      await screen.findByRole('alert');
      expect(screen.queryByText('Saved and verified.')).toBeNull();
      expect(screen.queryByText('Save service')).toBeNull();
      expect(button('Reload catalog')).toBeEnabled();
    });
  it.each(['3.001','-1','1e2','0x05','3,50','9999999999999'])('does not send unsupported USD price %s',async price=>{
    const {saveInventory}=start();
    await fill(price);
    fireEvent.click(button('Review service'));
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(saveInventory).not.toHaveBeenCalled();
  });
  it('keeps one request in flight and rejects an existing ID as a creation receipt',async()=>{
    const data={...empty,categories:[{id,name:'Pool',description:'',active:true}]};
    const {saveInventory}=start(data);
    await fill('123.45');
    let finish!:(state:OwnerInventory)=>void;
    saveInventory.mockReturnValue(new Promise(resolve=>{finish=resolve;}));
    fireEvent.click(button('Review service'));
    const submit=button('Save service');
    fireEvent.click(submit);fireEvent.click(submit);
    expect(saveInventory).toHaveBeenCalledOnce();
    expect(submit).toBeDisabled();
    const request=saveInventory.mock.calls[0]![1];
    if(request.action!=='service')throw Error('Expected a service request');
    finish({...data,revision:1,lastMutationId:request.idempotencyKey,lastObjectId:id,
      services:[{...request.service,id}]});
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be verified');
    expect(screen.queryByText('Saved and verified.')).toBeNull();
  });
  it('retains independent prices for ambiguous hyphenated external question and choice IDs',async()=>{
    const questions=[['a-b','c','First',50],['a','b-c','Second',150]] as const;
    const service={id,name:'Test',description:'',active:true,price:500,taxRateBp:0,durationMinutes:30,
      mode:'TIME_SLOT_SERVICE' as const,addons:[],capacity:1,turnaroundMinutes:0,resourceId:null,locationId:null,
      categoryId:null,detailing:null,rental:null,questions:questions.map(([key,child,label,priceDelta])=>({
        id:key,prompt:label,kind:'single_choice' as const,required:true,minQty:0,maxQty:1,unitPrice:0,
        choices:[{id:child,label,priceDelta}]}))};
    const {saveInventory}=start({...empty,services:[service]},'BUSINESS_OWNER','/services/'+id);
    fireEvent.click(await screen.findByRole('button',{name:'Edit'}));
    expect(await screen.findByRole('heading',{name:'Setup'})).toBeVisible();
    fireEvent.click(button('Continue to details'));
    set('Added price 2.1','3.15');
    fireEvent.click(button('Review'));
    fireEvent.click(button('Save service'));
    await screen.findByRole('alert');
    expect(saveInventory.mock.calls[0]?.[1]).toMatchObject({service:{questions:[
      {choices:[{label:'First',priceDelta:50}]},{choices:[{label:'Second',priceDelta:315}]}]}});
  });
  it('blocks staff before reading owner records',()=>{
    const {inventory}=start(empty,'BUSINESS_STAFF');
    expect(screen.getByRole('alert')).toHaveTextContent('Only a business owner');
    expect(inventory).not.toHaveBeenCalled();
  });
  it('keeps a bounded route for missing records',async()=>{
    const {inventory}=start(empty,'BUSINESS_OWNER','/services/'+id);
    await waitFor(()=>expect(inventory).toHaveBeenCalledOnce());
    expect(await screen.findByRole('alert')).toHaveTextContent('not found');
    expect(screen.getByRole('link',{name:'Back to offerings'})).toBeVisible();
    expect(screen.queryByText('Edit')).toBeNull();
  });
});

const crew:OwnerInventory['resources'][number]={id,name:'Synthetic crew',kind:'crew',mode:'exclusive',capacity:1,turnaroundMinutes:15,
 active:true,maintenance:false,locationId:null,categoryId:null,vehicle:null};

it('opens the scoped resource record from the list and edits using the existing inventory contract',async()=>{
 const {inventory,saveInventory}=start({...empty,resources:[crew]},'BUSINESS_OWNER','/services/resources');
 fireEvent.click(await screen.findByRole('button',{name:'Open details'}));
 expect(await screen.findByRole('heading',{name:'Synthetic crew'})).toBeVisible();
 expect(screen.getByText('Turnaround 15 minutes')).toBeVisible();
 expect(screen.getByRole('link',{name:'Back to resources'})).toHaveAttribute('href','/services/resources');
 expect(saveInventory).not.toHaveBeenCalled();
 fireEvent.click(button('Edit resource'));
 set('Resource name','Updated crew');
 saveInventory.mockImplementation(async(_,request)=>({...empty,revision:1,lastMutationId:request.idempotencyKey,lastObjectId:id,resources:[{...crew,name:'Updated crew'}]}));
 fireEvent.click(button('Save resource'));
 expect(await screen.findByText('Saved and verified.')).toBeVisible();
 expect(screen.getByRole('heading',{name:'Updated crew'})).toBeVisible();
 expect(inventory).toHaveBeenCalledWith(tenant);
 expect(saveInventory.mock.calls[0]?.[1]).toMatchObject({action:'resource',revision:0,resource:{id,name:'Updated crew'}});
});
it('rejects a missing resource detail and exposes no edit action',async()=>{
 const {saveInventory}=start(empty,'BUSINESS_OWNER','/services/resources/'+id);
 expect(await screen.findByRole('alert')).toHaveTextContent('resource was not found');
 expect(screen.queryByRole('button',{name:'Edit resource'})).toBeNull();
 expect(saveInventory).not.toHaveBeenCalled();
});
it('supports direct scoped resource route reload and denies staff before a read',async()=>{
 const data={...empty,resources:[crew]};
 const result=start(data,'BUSINESS_OWNER','/services/resources/'+id);
 expect(await screen.findByRole('heading',{name:'Synthetic crew'})).toBeVisible();
 expect(result.inventory).toHaveBeenCalledWith(tenant);
 cleanup();
 const denied=start(data,'BUSINESS_STAFF','/services/resources/'+id);
 expect(screen.getByRole('alert')).toHaveTextContent('Only a business owner');
 expect(denied.inventory).not.toHaveBeenCalled();
});

it('links only compatible unassigned offerings, verifies the change and stays on the same resource',async()=>{
  const service={id:'41000000-0000-4000-8000-000000000003',name:'Office clean',description:'',active:true,price:500,taxRateBp:0,
    durationMinutes:30,mode:'TIME_SLOT_SERVICE' as const,addons:[],questions:[],capacity:1,turnaroundMinutes:0,resourceId:null,
    locationId:null,categoryId:null,detailing:null,rental:null};
  const data={...empty,resources:[crew],services:[service]};
  const {saveInventory}=start(data,'BUSINESS_OWNER','/services/resources/'+id);
  const choice=await screen.findByRole('combobox',{name:'Eligible offering'});
  expect(button('Link offering')).toBeDisabled();
  fireEvent.change(choice,{target:{value:service.id}});
  saveInventory.mockImplementation(async(_,request)=>({...data,revision:1,lastMutationId:request.idempotencyKey,
    lastObjectId:service.id,services:[{...service,resourceId:id}]}));
  fireEvent.click(button('Link offering'));
  expect(await screen.findByText('Saved and verified.')).toBeVisible();
  expect(saveInventory).toHaveBeenCalledWith(tenant,expect.objectContaining({action:'service',service:{...service,resourceId:id}}));
  expect(screen.getByRole('link',{name:service.name})).toHaveAttribute('href','/services/'+service.id);
  expect(screen.getByRole('link',{name:'Edit requirement'})).toHaveAttribute('href','/services/'+service.id+'/edit');
  expect(screen.queryByText('Link offering')).toBeNull();
  cleanup();
  start({...data,resources:[{...crew,maintenance:true}]},'BUSINESS_OWNER','/services/resources/'+id);
  expect(await screen.findByText(/unavailable for new assignments/)).toBeVisible();
  expect(screen.queryByText('Link offering')).toBeNull();
});

it('does not report an unverified resource receipt as saved',async()=>{
  const {saveInventory}=start({...empty,resources:[crew]},'BUSINESS_OWNER','/services/resources/'+id);
  fireEvent.click(await screen.findByRole('button',{name:'Edit resource'}));
  set('Resource name','New name');
  saveInventory.mockImplementation(async(_,request)=>({...empty,resources:[crew],lastObjectId:id,revision:1,lastMutationId:request.idempotencyKey}));
  fireEvent.click(button('Save resource'));
  expect(await screen.findByRole('alert')).toHaveTextContent('could not be verified');
  expect(screen.queryByText('Saved and verified.')).toBeNull();
});

describe('offering readiness checklist',()=>{
  const bayId='41000000-0000-4000-8000-000000000003';
  const bay={id:bayId,name:'Bay 1',active:true,maintenance:false,locationId:null,categoryId:null,kind:'bay' as const,
    mode:'exclusive' as const,capacity:1,turnaroundMinutes:0,vehicle:null};
  // No description: it is optional and must not count against the offering.
  const wash={id,name:'Wash',description:'',active:true,price:500,taxRateBp:0,durationMinutes:30,
    mode:'TIME_SLOT_SERVICE' as const,addons:[],questions:[],capacity:1,turnaroundMinutes:0,resourceId:bayId,
    locationId:null,categoryId:null,detailing:null,rental:null};
  const detailing:OwnerInventory={...empty,businessType:'AUTO_DETAILING'};
  const checklist=()=>within(screen.getByRole('complementary',{name:'Readiness checklist'}));
  const row=(label:string)=>checklist().getByText(label).closest('li')!;
  const open=async(data:OwnerInventory)=>{
    start(data,'BUSINESS_OWNER','/services/'+id);
    await screen.findByRole('complementary',{name:'Readiness checklist'});
  };
  it.each([['under maintenance',{maintenance:true},'maintenance'],['inactive',{active:false},'inactive']] as const)(
    'shows no tick for resource mapping or activation while the bound resource is %s',async(_state,change,flag)=>{
      await open({...detailing,services:[wash],resources:[{...bay,...change}]});
      // The page's own summary reports the resource as blocked, and the checklist agrees with it.
      expect(screen.getByText('Active')).toBeVisible();
      expect(screen.getByText(`Bay 1 (${flag}) · No fixed location`)).toBeVisible();
      expect(row('Resource mapping')).toHaveAttribute('data-state','attention');
      expect(row('Resource mapping')).toHaveTextContent('No eligible resource is available for this service.');
      expect(row('Catalog activation')).toHaveAttribute('data-state','attention');
      expect(row('Catalog activation')).toHaveTextContent('Active, but the catalog reports a blocker');
      expect(checklist().queryByText('Bound resource saved')).toBeNull();
      expect(checklist().queryByText('Active in your catalog')).toBeNull();
    });
  it('ticks resource mapping and catalog activation when the catalog reports nothing blocked, without asking for the optional description',async()=>{
    await open({...detailing,services:[wash],resources:[bay]});
    expect(screen.getByText('Bay 1 · No fixed location')).toBeVisible();
    expect(row('Resource mapping')).toHaveAttribute('data-state','ready');
    expect(row('Resource mapping')).toHaveTextContent('Bay 1 · eligible for this offering');
    expect(row('Catalog activation')).toHaveAttribute('data-state','ready');
    expect(row('Catalog activation')).toHaveTextContent('Active in your catalog');
    expect(row('Pricing')).toHaveAttribute('data-state','ready');
    expect(row('Required details')).toHaveAttribute('data-state','ready');
    expect(row('Required details')).toHaveTextContent('Name saved · description is optional');
    expect(checklist().queryByText(/missing/i)).toBeNull();
    // The catalog flag is named for what it is. Scheduled availability is not derived here.
    expect(checklist().queryByText('Availability')).toBeNull();
    expect(checklist().getAllByRole('listitem').map(item=>item.querySelector('strong')?.textContent)).toEqual(
      ['Required details','Pricing','Resource mapping','Catalog activation']);
  });
  it('reports the catalog rule that blocks activating an offering without its required resource',async()=>{
    const departure={...wash,name:'Sunset cruise',mode:'SCHEDULED_CAPACITY' as const,active:false,resourceId:null,capacity:8};
    await open({...empty,businessType:'TOURS_EXPERIENCES',services:[departure]});
    expect(row('Resource mapping')).toHaveAttribute('data-state','attention');
    expect(row('Resource mapping')).toHaveTextContent('Choose one pooled resource for scheduled capacity.');
    expect(row('Catalog activation')).toHaveAttribute('data-state','attention');
    expect(row('Catalog activation')).toHaveTextContent('Not activated');
  });
  it('does not tick a price, a resource or an activation that a package outline can never have',async()=>{
    const outline={...wash,name:'Island weekend',mode:'RESERVATION_GROUP' as const,active:false,price:0,durationMinutes:0,resourceId:null};
    await open({...empty,businessType:'TOURS_EXPERIENCES',services:[outline]});
    expect(screen.getByText('This package outline cannot be activated.')).toBeVisible();
    expect(checklist().getAllByRole('listitem').map(item=>[item.querySelector('strong')?.textContent,item.getAttribute('data-state')])).toEqual(
      [['Required details','ready'],['Catalog activation','pending']]);
    expect(row('Catalog activation')).toHaveTextContent('Package outlines cannot be activated');
  });
  it('says the same about a saved offering while it is edited',async()=>{
    await open({...detailing,services:[wash],resources:[bay]});
    const rows=()=>checklist().getAllByRole('listitem').map(item=>[item.getAttribute('data-state'),item.querySelector('span')?.textContent]);
    const saved=rows();
    fireEvent.click(button('Edit'));
    expect(screen.getByRole('heading',{name:'Setup'})).toBeVisible();
    expect(rows()).toEqual(saved);
    expect(row('Catalog activation')).toHaveTextContent('Active in your catalog');
  });
  it('claims nothing for an offering that has not been saved',async()=>{
    start({...empty,businessType:'TOURS_EXPERIENCES'});
    await screen.findByRole('heading',{name:'Service setup'});
    expect(checklist().getAllByRole('listitem').map(item=>[item.getAttribute('data-state'),item.querySelector('span')?.textContent])).toEqual(
      Array(4).fill(['pending','Not saved yet']));
  });
});

describe('offering section navigation',()=>{
  // Existing offerings reopen the three-step builder. Resource edits keep section jumps.
  const openEditor=async(detailing:boolean)=>{
    const service:OwnerInventory['services'][number]={
      id,name:'Example offering',description:'',active:false,price:2500,taxRateBp:0,durationMinutes:30,
      mode:detailing?'CONFIGURABLE_PACKAGE':'SCHEDULED_CAPACITY',addons:[],questions:[],capacity:1,turnaroundMinutes:0,
      resourceId:null,locationId:null,categoryId:null,rental:null,
      detailing:detailing?{serviceMode:'Shop',serviceArea:'',mobileSurcharge:0,
        vehicles:[{id:'compact',label:'Compact',multiplierBp:10000}]}:null,
    };
    start({...empty,businessType:detailing?'AUTO_DETAILING':'TOURS_EXPERIENCES',services:[service]},'BUSINESS_OWNER','/services/'+id);
    fireEvent.click(await screen.findByRole('button',{name:'Edit'}));
    expect(await screen.findByRole('heading',{name:'Setup'})).toBeVisible();
  };
  // jsdom has no layout, so it does not implement scrollIntoView.
  const scroll=vi.fn();
  const sections=()=>within(screen.getByRole('navigation',{name:'Offering sections'}));
  const names=()=>sections().getAllByRole('button').map(item=>item.textContent);
  const jump=(name:string)=>fireEvent.click(sections().getByRole('button',{name}));
  const landed=(name:string|RegExp)=>{
    const target=screen.getByRole('group',{name});
    expect(target).toHaveFocus();
    expect(scroll.mock.instances.at(-1)).toBe(target);
  };
  const prepare=()=>{
    scroll.mockClear();
    Object.defineProperty(Element.prototype,'scrollIntoView',{configurable:true,writable:true,value:scroll});
  };
  afterEach(()=>{delete (Element.prototype as {scrollIntoView?:unknown}).scrollIntoView;});
  it('reopens an existing offering in Setup, Fill in details, and Review',async()=>{
    await openEditor(false);
    expect(screen.getByLabelText('Booking mode')).toHaveValue('SCHEDULED_CAPACITY');
    fireEvent.click(button('Continue to details'));
    expect(screen.getByRole('heading',{name:'Fill in details'})).toBeVisible();
    expect(screen.getByLabelText('Name')).toHaveValue('Example offering');
    expect(screen.getByLabelText('Price')).toHaveValue('25.00');
    fireEvent.click(button('Review'));
    expect(screen.getByRole('heading',{name:'Review'})).toBeVisible();
    expect(screen.getByRole('region',{name:'Review details'})).toHaveTextContent('Example offering');
  });
  it('keeps detailing options on the reopened builder and allocation jumps on a resource',async()=>{
    prepare();
    await openEditor(true);
    expect(screen.getByLabelText('Booking mode')).toHaveValue('CONFIGURABLE_PACKAGE');
    fireEvent.click(button('Continue to details'));
    expect(screen.getByLabelText('Vehicle type 1')).toHaveValue('Compact');
    cleanup();
    start({...empty,businessType:'AUTO_DETAILING'},'BUSINESS_OWNER','/services/resources');
    fireEvent.click(await screen.findByRole('button',{name:'Add resource'}));
    expect(names()).toEqual(['Allocation']);
    jump('Allocation');
    landed('Allocation');
  });
});

it('does not offer the create-only Journey notes handoff while editing',async()=>{
  const service:OwnerInventory['services'][number]={id,name:'Original offering',description:'',active:true,price:2900,
    taxRateBp:0,durationMinutes:45,capacity:1,mode:'TIME_SLOT_SERVICE',turnaroundMinutes:0,locationId:null,categoryId:null,
    resourceId:null,addons:[],questions:[],rental:null,detailing:null};
  const inventory=vi.fn<RuntimeClient['settings']['inventory']>().mockResolvedValue({...empty,revision:3,lastMutationId:id,lastObjectId:id,services:[service]});
  render(<MemoryRouter initialEntries={['/services/'+id+'/edit']}>
    <OwnerInventoryPage client={{inventory,saveInventory:vi.fn()} as unknown as RuntimeClient['settings']}
      role="BUSINESS_OWNER" tenantId={tenant} journeyEnabled legacy={()=>null}/>
  </MemoryRouter>);
  expect(await screen.findByRole('heading',{name:'Setup'})).toBeVisible();
  expect(screen.queryByRole('checkbox',{name:'Prepare a customer notes question in Booking Journey'})).toBeNull();
});

it('saves a changed field back to the same inventory id',async()=>{
  const service:OwnerInventory['services'][number]={id,name:'Original offering',description:'Keep me',active:true,price:2900,
    taxRateBp:250,durationMinutes:45,capacity:1,mode:'TIME_SLOT_SERVICE',turnaroundMinutes:0,locationId:null,categoryId:null,
    resourceId:null,addons:[],questions:[],rental:null,detailing:null};
  const {saveInventory}=start({...empty,revision:3,lastMutationId:id,lastObjectId:id,services:[service]},'BUSINESS_OWNER','/services/'+id+'/edit');
  expect(await screen.findByRole('heading',{name:'Setup'})).toBeVisible();
  fireEvent.click(button('Continue to details'));
  expect(screen.getByLabelText('Name')).toHaveValue('Original offering');
  set('Name','Renamed offering');
  fireEvent.click(button('Review'));
  saveInventory.mockImplementation(async(_tenant,request)=>{
    if(request.action!=='service')throw new Error('Expected a service save');
    const saved={...service,...request.service,id};
    return {...empty,revision:4,lastMutationId:request.idempotencyKey,lastObjectId:id,services:[saved]};
  });
  fireEvent.click(button('Save service'));
  expect(await screen.findByText('Saved and verified.')).toBeVisible();
  expect(screen.getByRole('heading',{level:1,name:'Renamed offering'})).toBeVisible();
  expect(screen.queryByRole('heading',{name:'Setup'})).toBeNull();
  expect(screen.getByText('Keep me')).toBeVisible();
  expect(saveInventory).toHaveBeenCalledOnce();
  expect(saveInventory.mock.calls[0]?.[1]).toMatchObject({action:'service',service:{id,name:'Renamed offering',description:'Keep me',
    price:2900,taxRateBp:250,durationMinutes:45,mode:'TIME_SLOT_SERVICE'}});
});

it.each([['Save service','Renamed offering'],['Cancel','Original offering']])('closes the edit form for good on %s',async(action,title)=>{
  const service:OwnerInventory['services'][number]={id,name:'Original offering',description:'Keep me',active:true,price:2900,
    taxRateBp:250,durationMinutes:45,capacity:1,mode:'TIME_SLOT_SERVICE',turnaroundMinutes:0,locationId:null,categoryId:null,
    resourceId:null,addons:[],questions:[],rental:null,detailing:null};
  const {saveInventory}=start({...empty,revision:3,lastMutationId:id,lastObjectId:id,services:[service]},'BUSINESS_OWNER','/services/'+id+'/edit');
  expect(await screen.findByRole('heading',{name:'Setup'})).toBeVisible();
  fireEvent.click(button('Continue to details'));
  set('Name','Renamed offering');
  fireEvent.click(button('Review'));
  saveInventory.mockImplementation(async(_tenant,request)=>{
    if(request.action!=='service')throw new Error('Expected a service save');
    return {...empty,revision:4,lastMutationId:request.idempotencyKey,lastObjectId:id,services:[{...service,...request.service,id}]};
  });
  // The address changes a moment after the form closes. In between it must not open again.
  const reopened:Node[]=[];
  const note=(records:MutationRecord[])=>records.forEach(record=>record.addedNodes.forEach(node=>{
    if(node instanceof Element&&(node.matches('form')||node.querySelector('form')))reopened.push(node);
  }));
  const watch=new MutationObserver(note);
  watch.observe(document.body,{childList:true,subtree:true});
  fireEvent.click(button(action));
  if(action==='Save service')expect(await screen.findByText('Saved and verified.')).toBeVisible();
  await waitFor(()=>expect(document.querySelector('form')).toBeNull());
  expect(screen.getByRole('heading',{level:1,name:title})).toBeVisible();
  note(watch.takeRecords());watch.disconnect();
  expect(reopened).toEqual([]);
  expect(saveInventory).toHaveBeenCalledTimes(action==='Cancel'?0:1);
});

describe('service setup by operating profile',()=>{
  it('hides ineligible rental units and carries the exact ATV and pickup site into review',async()=>{
    const site='41000000-0000-4000-8000-000000000011',away='41000000-0000-4000-8000-000000000012';
    const unit={...crew,kind:'atv' as const,name:'ATV 1',locationId:site};
    const {saveInventory}=start({...empty,businessType:'VEHICLE_RENTAL',
      locations:[{id:site,name:'Harbor',active:true},{id:away,name:'Hills',active:true}],
      resources:[unit,{...unit,id:'41000000-0000-4000-8000-000000000013',name:'ATV 2',locationId:away},
        {...unit,id:'41000000-0000-4000-8000-000000000014',name:'ATV 3',maintenance:true}]});
    expect(await screen.findByRole('heading',{name:'Service setup'})).toHaveFocus();
    const mode=screen.queryByLabelText('Booking mode');
    if(mode)set('Booking mode','DATE_RANGE_RESOURCE');
    fireEvent.click(button('Continue to details'));
    expect(screen.getByLabelText('Location')).toHaveFocus();
    set('Location',site);
    const units=within(screen.getByLabelText('Required resource'));
    expect(units.getByRole('option',{name:'ATV 1'})).toBeVisible();
    expect(units.queryByRole('option',{name:'ATV 2'})).toBeNull();
    expect(units.queryByRole('option',{name:'ATV 3'})).toBeNull();
    expect(screen.queryByText(/staff|technician|crew/i)).toBeNull();
    set('Required resource',id);fireEvent.click(button('Continue to details'));
    expect(screen.getByRole('heading',{name:'Fill in details'})).toHaveFocus();
    expect(screen.queryByRole('combobox',{name:'Required resource'})).toBeNull();
    expect(screen.queryByRole('spinbutton',{name:'Guest limit'})).toBeNull();
    set('Name','Island ride');set('Price','125');set('Maximum periods','4');
    fireEvent.click(button('Review service'));
    const review=screen.getByRole('region',{name:'Review details'});
    expect(review).toHaveTextContent('ATV 1');
    expect(review).toHaveTextContent('Harbor');
    expect(saveInventory).not.toHaveBeenCalled();
    fireEvent.click(button('Save service'));
    await screen.findByRole('alert');
    expect(saveInventory.mock.calls[0]?.[1]).toMatchObject({action:'service',service:{
      mode:'DATE_RANGE_RESOURCE',name:'Island ride',resourceId:id,locationId:site,price:12500,
      rental:{periodMinutes:1440,minPeriods:1,maxPeriods:4},capacity:1,detailing:null,
    }});
  });
  it('excludes disabled sections, unresolved questions and their stale prices from preview and the save body',async()=>{
    const {saveInventory}=start();
    await screen.findByRole('heading',{name:'Service setup'});
    const toggle=(name:string)=>fireEvent.click(screen.getByRole('checkbox',{name}));
    toggle('Add-ons');toggle('Customer questions');
    fireEvent.click(button('Continue to details'));
    set('Name','Office');set('Price','40');set('Duration (minutes)','60');
    set('Description','Omit this description');
    fireEvent.click(button('Add add-on'));set('Add-on name 1','Windows');set('Add-on price 1','19');
    fireEvent.click(button('Add question'));set('Question 1','Unfinished question');
    const preview=screen.getByRole('complementary',{name:'Live preview'});
    expect(preview).toHaveTextContent('Windows');
    expect(preview).toHaveTextContent('Unfinished question');
    fireEvent.click(button('Back'));
    toggle('Add-ons');toggle('Customer questions');toggle('Service description');
    fireEvent.click(button('Continue to details'));
    fireEvent.click(button('Review service'));
    const summary=screen.getByRole('complementary',{name:'Service summary'});
    expect(summary).not.toHaveTextContent(/Omit this description|Windows|Unfinished question/);
    fireEvent.click(button('Save service'));
    await screen.findByRole('alert');
    expect(saveInventory.mock.calls[0]?.[1]).toMatchObject({action:'service',service:{
      name:'Office',description:'',price:4000,questions:[],addons:[],
    }});
  });
});
