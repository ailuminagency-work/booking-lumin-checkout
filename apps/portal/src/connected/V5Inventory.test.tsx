import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {MemoryRouter,useLocation} from 'react-router-dom';
import {afterEach,expect,it,vi} from 'vitest';
import type {InventoryService,OwnerInventory} from '@lumin/contracts';
import {defaultJourney,type OwnerJourney} from '@lumin/workflow';
import type {RuntimeClient} from '@lumin/runtime-client';
import {bookingFormPath,inventoryOfferings} from './offering-selection';
import {RAILWAY_STAGING_CHECKOUT_ORIGIN} from './stagingCheckoutOrigin';
import {inventoryPreview} from './V5Inventory';
import {step,useStudioSource} from './V5Sources';
import {V5Studio} from './V5Studio';
import {readServiceCovers} from './JourneyAppearanceEditor';

vi.mock('./JourneyAppearanceEditor',()=>({readServiceCovers:vi.fn(async()=>new Map())}));
const id=(n:number)=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const tenant=id(1);
const service:InventoryService={id:id(2),name:'Window cleaning',active:true,description:'Ground floor',price:6500,taxRateBp:0,
  durationMinutes:60,capacity:1,mode:'TIME_SLOT_SERVICE',turnaroundMinutes:0,locationId:null,categoryId:null,resourceId:null,
  addons:[{id:'polish',name:'Polish',price:520}],questions:[],rental:null,detailing:null};
const inactive={...service,id:id(3),active:false,name:'Seasonal cleaning'};
const inventory:OwnerInventory={tenantId:tenant,businessType:'HOUSEKEEPING',revision:4,currency:'USD',lastMutationId:id(5),
  lastObjectId:service.id,services:[inactive,service],locations:[],resources:[],categories:[]};
const saved:OwnerJourney={tenantId:tenant,serviceId:service.id,timezone:'UTC',inventoryRevision:4,calendarRevision:7,revision:2,
  checkoutOrigin:RAILWAY_STAGING_CHECKOUT_ORIGIN,lastMutationId:id(4),draft:{...defaultJourney(service),arrangement:{layout:'single'}},
  versions:[],activeVersionId:null,installationId:null,issues:[],publishedIssues:[]};
function Original(){
  useStudioSource('guided',{services:[{id:id(8),name:'Previous service'}],selected:id(8),steps:[step('service','Service selection')],
    revision:1,url:RAILWAY_STAGING_CHECKOUT_ORIGIN+'/checkout/flow/'+id(9)});
  return <h2>Earlier publisher</h2>;
}
function Location(){return <output data-testid="location">{useLocation().search}</output>;}
function start(path='/embed',response=saved,rows=inventory,journeyEnabled=true){
  const settings={inventory:vi.fn(async()=>rows),journey:vi.fn(async()=>response)};
  const bookingAppearance=vi.fn<RuntimeClient['bookingAppearance']>(async(_t,write)=>({revision:write?1:0,design:write?.design??null,themes:[]}));
  const client={settings,bookingAppearance,authContextRevision:()=>1} as unknown as RuntimeClient;
  render(<MemoryRouter initialEntries={[path]}><Location/>
    <V5Studio initial="guided" client={client} tenantId={tenant} inventoryEnabled journeyEnabled={journeyEnabled}><Original/></V5Studio>
  </MemoryRouter>);
  return {...settings,bookingAppearance};
}
const choose=(value:string)=>fireEvent.change(screen.getByLabelText('Service'),{target:{value}});
afterEach(()=>{cleanup();vi.clearAllMocks();});

it('uses the saved inquiry fields in both previews without simulating the retained booking path',async()=>{
  const inquiry:OwnerJourney={...saved,draft:{...saved.draft!,inquiryOnly:true}};
  const source=inventoryPreview(inventory,service.id,inquiry);
  expect(source.steps.map(s=>s.kind)).toEqual(['request']);
  expect(source.services[0]?.price).toBeUndefined();
  start(bookingFormPath(service.id),inquiry);
  const view=await screen.findByRole('region',{name:'Live preview'});
  expect(within(view).getByLabelText('Maximum budget (USD)')).toBeDisabled();
  expect(within(view).getByRole('button',{name:'Request a quote'})).toBeDisabled();
  expect(within(view).queryByRole('button',{name:/Test journey/})).toBeNull();
  expect(within(within(view).getByLabelText('Preview screen')).getAllByRole('option')).toHaveLength(1);
  expect(within(view).queryByText('$65.00')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Preview'}));
  const full=within(await screen.findByRole('dialog'));
  expect(full.getByRole('button',{name:'Request a quote'})).toBeDisabled();
  expect(full.queryByRole('button',{name:'Simulate payment'})).toBeNull();
  expect(full.getByLabelText('Preferred start date')).toBeDisabled();
});

it('binds the first active inventory ID, saved single card, cover, price, add-on and existing appearance save',async()=>{
  const src='data:image/jpeg;base64,AA==';
  vi.mocked(readServiceCovers).mockResolvedValueOnce(new Map([[service.id,{src,alt:''}]]));
  const api=start();
  expect(await screen.findByText(/Saved journey/)).toBeVisible();
  // The router commits the selection after the inventory response renders.
  await waitFor(()=>expect(screen.getByTestId('location')).toHaveTextContent('?service='+service.id));
  expect(api.journey).toHaveBeenCalledWith(tenant,service.id);
  expect(readServiceCovers).toHaveBeenCalledWith(tenant,[service.id]);
  expect(await screen.findByAltText(service.name)).toHaveAttribute('src',src);
  expect(screen.getByRole('link',{name:'Booking Journey'})).toHaveAttribute('href','/booking-journey?service='+service.id);
  expect(screen.getByLabelText('Service')).toHaveValue(service.id);
  expect(screen.getByText('Step 1 of 1')).toBeInTheDocument();
  expect(screen.getByText('+$5.20')).toBeInTheDocument();
  expect(screen.getAllByText('$65.00').length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button',{name:/Test journey/}));
  fireEvent.click(screen.getByRole('checkbox',{name:/Polish/}));
  fireEvent.click(screen.getByRole('button',{name:'10:00 AM'}));
  expect(screen.getByText('$70.20')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Full name'),{target:{value:'Testing'}});
  fireEvent.change(screen.getByLabelText('Email address'),{target:{value:'test@example.test'}});
  fireEvent.click(screen.getByRole('button',{name:'Simulate payment'}));
  expect(screen.getByText(/No booking, payment or notification was created/)).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Exit test'}));
  fireEvent.click(screen.getByRole('button',{name:'Minimal'}));
  fireEvent.click(screen.getByRole('button',{name:/Save design/}));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Save design'}));
  await screen.findByText('Saved appearance');
  expect(api.bookingAppearance).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('tab',{name:'Install & share'}));
  expect(screen.getByText(/No published journey verified/)).toBeVisible();
  expect(screen.queryByText('Copy link')).toBeNull();
  expect(screen.getByRole('link',{name:/Review and publish/})).toHaveAttribute('href','/booking-journey?service='+service.id);
});

it('allows inactive edits and switches back to the earlier publisher without reusing its installation',async()=>{
  const api=start('/embed?view=legacy',{...saved,serviceId:inactive.id,draft:null});
  expect(await screen.findByRole('heading',{name:'Previous service'})).toBeVisible();
  await screen.findByRole('option',{name:/Seasonal cleaning/});
  expect(api.journey).not.toHaveBeenCalled();
  choose(inactive.id);
  expect(await screen.findByText(/Inactive service/)).toBeVisible();
  expect(screen.getByTestId('location')).toHaveTextContent('?service='+inactive.id);
  expect(api.journey).toHaveBeenCalledWith(tenant,inactive.id);
  choose(id(8));
  expect(screen.getByTestId('location')).toHaveTextContent('?view=legacy');
  fireEvent.click(screen.getByRole('button',{name:'Form setup'}));
  expect(screen.getByRole('heading',{name:'Earlier publisher'})).toBeVisible();
});

it.each([{inventoryRevision:5},{tenantId:id(9)},{serviceId:id(9)},{checkoutOrigin:'https://unapproved.invalid'}])(
  'blocks mismatched journey readback %o',async change=>{
    start(bookingFormPath(service.id),{...saved,...change});
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not match');
    expect(screen.getByRole('button',{name:'Preview'})).toBeDisabled();
    expect(screen.queryByRole('heading',{name:'Earlier publisher'})).toBeNull();
  });

it('never falls through from an unknown offering to the first service and rejects another business',async()=>{
  const api=start(bookingFormPath(id(8)));
  expect(await screen.findByRole('alert')).toHaveTextContent('unavailable in this business');
  expect(api.journey).not.toHaveBeenCalled();
  cleanup();
  const wrong=start('/embed',saved,{...inventory,tenantId:id(9)});
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not verify Services');
  expect(wrong.journey).not.toHaveBeenCalled();
});

it('renders a preview without reading disabled journey APIs or claiming a saved draft',async()=>{
  const api=start(bookingFormPath(service.id),saved,inventory,false);
  await waitFor(()=>expect(screen.getByRole('button',{name:'Preview'})).toBeEnabled());
  expect(api.journey).not.toHaveBeenCalled();
  expect(screen.queryByText(/Saved journey/)).toBeNull();
  expect(screen.queryByRole('link',{name:'Booking Journey'})).toBeNull();
});

it('refreshes an edited service by ID without discarding appearance edits or copying its previous price',async()=>{
  const api=start(bookingFormPath(service.id));
  await screen.findByText(/Saved journey/);
  fireEvent.click(screen.getByRole('button',{name:'Classic'}));
  const updated={...service,name:'Renamed service',price:9400};
  api.inventory.mockResolvedValueOnce({...inventory,revision:5,services:[updated]});
  api.journey.mockResolvedValueOnce({...saved,inventoryRevision:5});
  fireEvent.click(screen.getByRole('button',{name:'Refresh services'}));
  expect(await screen.findByRole('heading',{name:updated.name})).toBeVisible();
  expect(screen.getAllByText('$94.00').length).toBeGreaterThan(0);
  expect(screen.queryByText('$65.00')).toBeNull();
  expect(screen.getByText('Unsaved changes')).toBeVisible();
  expect(api.journey).toHaveBeenLastCalledWith(tenant,service.id);
  expect(api.bookingAppearance).toHaveBeenCalledTimes(1);
});

it('links only to the selected Journey for a published website and never offers an earlier install code',async()=>{
  vi.stubEnv('VITE_WEBSITE_ADAPTATION_STAGING','true');
  try{
    start(bookingFormPath(service.id),{...saved,activeVersionId:id(11),installationId:id(12)});
    await screen.findByText(/Saved journey/);
    fireEvent.click(screen.getByRole('tab',{name:'Install & share'}));
    expect(screen.getByRole('link',{name:/Website & installation/})).toHaveAttribute('href','/booking-journey?service='+service.id+'&view=website');
    expect(screen.queryByText('Copy embed code')).toBeNull();
  }finally{vi.unstubAllEnvs();}
});

it('retains package choices, vehicle multipliers, location charges and address conditions from a saved arrangement',()=>{
  const detail:InventoryService={...service,mode:'CONFIGURABLE_PACKAGE',detailing:{serviceMode:'Both',serviceArea:'City',
    mobileSurcharge:2000,vehicles:[{id:'car',label:'Car',multiplierBp:10000},{id:'van',label:'Van',multiplierBp:12500}]}};
  const rows:OwnerInventory={...inventory,businessType:'AUTO_DETAILING',services:[detail]};
  const draft={...defaultJourney(detail),arrangement:{layout:'single' as const}};
  const view=inventoryPreview(rows,detail.id,{...saved,draft});
  expect(view.services[0]?.description).toContain('$65.00 base price');
  const fields=view.steps[0]!.questions!;
  expect(fields.find(q=>q.id==='package')?.choices?.[0]?.label).toBe(detail.name);
  expect(fields.find(q=>q.id==='vehicle')?.choices?.[1]?.label).toBe('Van × 1.25');
  expect(fields.find(q=>q.id==='location')?.choices?.find(c=>c.id==='mobile')?.price).toBe(2000);
  expect(fields.find(q=>q.id==='mobile_address')?.when).toEqual({id:'location',op:'eq',value:'mobile'});
  expect(view.steps).toHaveLength(1);
});

it('uses authoritative tour capacity and unit rates, honors hidden add-ons and excludes group outlines',()=>{
  const tour:InventoryService={...service,name:'Bridge tour',mode:'SCHEDULED_CAPACITY',capacity:9,resourceId:id(10)};
  const group:InventoryService={...inactive,mode:'RESERVATION_GROUP',price:0,durationMinutes:0,addons:[]};
  const rows={...inventory,services:[tour,group]};
  expect(inventoryOfferings(rows)).toEqual([tour]);
  const draft={...defaultJourney(tour),arrangement:{layout:'guided' as const,hideAddons:true}};
  const view=inventoryPreview(rows,tour.id,{...saved,draft});
  expect(view.services[0]?.price).toBeUndefined();
  expect(view.services[0]?.description).toContain('$65.00 per guest');
  const fields=view.steps.flatMap(s=>s.questions??[]);
  expect(fields.find(q=>q.id==='guests')).toMatchObject({min:1,max:9});
  expect(fields.find(q=>q.id==='addons')).toBeUndefined();
  expect(view.steps.some(s=>s.combinedPayment)).toBe(true);
});
