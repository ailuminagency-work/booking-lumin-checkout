import {afterEach,expect,it} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {InventoryService,OwnerInventory} from '@lumin/contracts';
import {defaultJourney,type JourneyStep} from '@lumin/workflow';
import {JourneyStepDetails} from './JourneyStepDetails';

const id=(n:number)=>'6fe056ac-7f0e-45e6-b5af-'+String(n).padStart(12,'0');
const service=InventoryService.parse({
  id:id(2),name:'Detail',description:'',mode:'CONFIGURABLE_PACKAGE',active:true,price:15000,taxRateBp:0,
  durationMinutes:90,capacity:1,turnaroundMinutes:0,resourceId:id(3),categoryId:null,locationId:id(4),
  addons:[{name:'Paint Protection',id:'paint',price:4000}],rental:null,questions:[],
  detailing:{serviceMode:'Both',serviceArea:'Palm Beach',mobileSurcharge:0,vehicles:[{id:'suv',label:'SUV',multiplierBp:12500}]},
});
const inventory=OwnerInventory.parse({
  tenantId:id(1),businessType:'AUTO_DETAILING',currency:'USD',revision:1,lastMutationId:id(5),lastObjectId:id(2),
  services:[service],categories:[],locations:[{id:id(4),name:'Palm Beach',active:true}],
  resources:[{id:id(3),name:'North bay',active:true,maintenance:true,locationId:id(4),categoryId:null,
    kind:'bay',mode:'exclusive',capacity:1,turnaroundMinutes:0,vehicle:null}],
});
afterEach(cleanup);
function view(kind:JourneyStep['kind'],catalog=inventory){
  const current=catalog.services[0]!;
  const step=defaultJourney(current).steps.find(s=>s.kind===kind)!;
  return <JourneyStepDetails service={current} step={step} inventory={catalog}/>;
}

it('shows the selected price input and resource status without calculating the quote',()=>{
  const {rerender,container}=render(view('service'));
  fireEvent.click(screen.getByText('Pricing effects'));
  fireEvent.click(screen.getByText('Resources'));
  expect(screen.getByText(/Package price · USD\s*150\.00/)).toBeVisible();
  expect(screen.getByText(/North bay · Exclusive · In maintenance/)).toBeVisible();
  expect(screen.getByText(/Location · Palm Beach/)).toBeVisible();
  rerender(view('vehicle'));
  expect(screen.getByText('SUV · 1.25×')).toBeVisible();
  expect(container).not.toHaveTextContent('187.50');
  rerender(view('addons'));
  expect(screen.getByText(/Paint Protection · USD\s*40\.00/)).toBeVisible();
  expect(container).not.toHaveTextContent('SUV');
  rerender(view('location'));
  expect(screen.getByText(/Mobile surcharge · USD\s*0\.00/)).toBeVisible();
});

it('honors the catalog currency and binds quantity pricing to its field',()=>{
  const updated=OwnerInventory.parse({...inventory,currency:'KWD',services:[{...service,questions:[
    {id:'bags',prompt:'Bags',kind:'quantity',required:false,choices:[],unitPrice:1234,minQty:0,maxQty:5},
  ]}]});
  render(view('catalog',updated));
  expect(screen.getByText(/KWD\s*1\.234 per unit · 0–5 units/)).toBeInTheDocument();
});

it('distinguishes a pooled guest rate from a private slot price',()=>{
  function tour(shared:boolean){
    return OwnerInventory.parse({...inventory,businessType:'TOURS_EXPERIENCES',currency:'JPY',
      resources:[{...inventory.resources[0],kind:'vessel',mode:shared?'pooled':'exclusive',capacity:shared?20:1}],
      services:[{...service,mode:shared?'SCHEDULED_CAPACITY':'EXCLUSIVE_RESOURCE_SLOT',detailing:null,capacity:12}]});
  }
  const {rerender}=render(view('guests',tour(true)));
  expect(screen.getByText(/JPY\s*15,000 per guest/)).toBeInTheDocument();
  expect(screen.getByText('Catalog guest limit · 12')).toBeInTheDocument();
  rerender(view('guests',tour(false)));
  expect(screen.getByText(/Private booking · JPY\s*15,000 per slot/)).toBeInTheDocument();
  expect(screen.queryByText(/per guest/)).toBeNull();
});

it('shows the rental rate, deposit and category without promising a specific unit',()=>{
  const rental=OwnerInventory.parse({...inventory,businessType:'VEHICLE_RENTAL',resources:[],
    categories:[{id:id(6),name:'Luxury SUV',active:true,description:''}],
    services:[{...service,mode:'DATE_RANGE_RESOURCE',detailing:null,categoryId:id(6),resourceId:null,
      rental:{periodMinutes:90,minPeriods:1,maxPeriods:5,depositAmount:1000}}]});
  render(view('pickup_date',rental));
  expect(screen.getByText(/USD\s*150\.00 per 90-minute period/)).toBeInTheDocument();
  expect(screen.getByText(/Deposit · USD\s*10\.00/)).toBeInTheDocument();
  expect(screen.getByText('Category · Luxury SUV')).toBeInTheDocument();
  expect(screen.queryByText(/North bay/)).toBeNull();
});

it('does not show stale prices or resources when the selection is missing',()=>{
  render(<JourneyStepDetails service={{...service,id:id(7)}} step={defaultJourney(service).steps[0]!} inventory={inventory}/>);
  expect(screen.getByRole('alert')).toHaveTextContent('Refresh the offering');
  expect(screen.queryByText(/North bay|USD/)).toBeNull();
});
