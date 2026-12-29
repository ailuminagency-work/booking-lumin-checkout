import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {InventoryService,toInventoryService,type OwnerInventory} from '@lumin/contracts';
import {defaultJourney,journeyDraftDisplay,type JourneyDocument,type JourneyStep} from '@lumin/workflow';
import {JourneyArrangementPreview} from './JourneyArrangementPreview';
import {JourneyArranger} from './JourneyArranger';
import {JourneyEditor} from './JourneyEditor';
import {createStore} from '../data/mockTenant';
import {journeyOffering} from '../demo-onboarding/demoJourney';

const id=(n:number)=>'7c23294a-64be-4e32-b30a-'+String(n).padStart(12,'0');
const service=InventoryService.parse({id:id(2),name:'Vehicle care',mode:'CONFIGURABLE_PACKAGE',active:true,price:17300,
  taxRateBp:0,durationMinutes:95,description:'',capacity:1,turnaroundMinutes:0,locationId:null,categoryId:null,resourceId:null,
  addons:[{id:'wax',name:'Wax seal',price:2350}],questions:[],rental:null,
  detailing:{serviceMode:'Both',serviceArea:'North shore',mobileSurcharge:1200,vehicles:[{id:'coupe',label:'Coupe',multiplierBp:10000}]}});
const inventory:OwnerInventory={tenantId:id(1),businessType:'AUTO_DETAILING',revision:1,currency:'USD',lastMutationId:id(3),
  lastObjectId:service.id,services:[service],locations:[],resources:[],categories:[]};
const extra:JourneyStep={id:'custom_000000000001',label:'Gate code',required:true,kind:'question',
  condition:{field:'location',op:'eq',value:'mobile'}};
const base=defaultJourney(service);
const props={service,inventory,timezone:'America/Aruba',document:{...base,arrangement:{layout:'single',hideAddons:true},
  steps:base.steps.flatMap(s=>s.kind==='review'?[extra,s]:[s])} satisfies JourneyDocument};
const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
const change=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name),{target:{value}});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});

it('checks the actual package service before accepting a first-step request and restoring its extras',()=>{
  const apply=vi.fn();
  render(<JourneyArranger {...props} startInComposer change={apply} live={false} showLive={vi.fn()}>
    <span>Journey map</span>
  </JourneyArranger>);
  change('Describe your booking journey','Date first');
  click('Suggest arrangements');
  expect(screen.getByRole('alert')).toHaveTextContent(/needs a selection before scheduling/);
  change('Describe your booking journey','Package first. Guided steps with optional add-ons.');
  click('Suggest arrangements');
  expect(screen.getByRole('radio',{name:'Guided steps'})).toBeChecked();
  expect(apply).not.toHaveBeenCalled();
  click('Use selected arrangement');
  expect(apply).toHaveBeenCalledExactlyOnceWith({...props.document,arrangement:{layout:'guided'}});
});

it('leads from the preview to the Booking Form page of the same service',()=>{
  const editor={document:props.document,service,change:vi.fn(),validate:vi.fn(),validationState:'',publicationState:'',canValidate:true,settings:null,history:null};
  const target=()=>screen.getByRole('link',{name:/^Appearance/}).getAttribute('href');
  const {rerender}=render(<JourneyEditor {...editor} inventory={inventory}/>);
  expect(target()).toBe('/embed?service='+service.id);
  // An example of the browser demo is no saved service, so there is none to open.
  rerender(<JourneyEditor {...editor}/>);
  expect(target()).toBe('/embed');
});

it('discards demo-only pickup fields when displaying an inventory-backed journey',()=>{
  render(<JourneyArrangementPreview {...props} demoFields={[{id:'pickup_location',kind:'pickup_location',
    required:true,label:'Demo hotel',condition:null}]}/>);
  expect(screen.getByRole('region',{name:'Customer form preview'})).toBeVisible();
  expect(screen.queryByText('Demo hotel')).toBeNull();
});

it('keeps cart item choices on the service row in a grouped browser demo',()=>{
  const demoService=createStore().services.find(s=>s.name==='Bulk Item Pickup')!;
  const service=journeyOffering(demoService)!;
  const document:JourneyDocument={...defaultJourney(service),arrangement:{layout:'single'}};
  render(<JourneyArrangementPreview {...{service,document,demoService}}/>);
  expect(demoService.items.length).toBeGreaterThan(0);
  for(const item of demoService.items)expect(screen.getByLabelText(item.name)).toBeVisible();
});

it('shows the actual service, local appearance and conditions in one card, without any authority or writes',()=>{
  const network=vi.fn(),write=vi.spyOn(Storage.prototype,'setItem');
  vi.stubGlobal('fetch',network);
  render(<JourneyArrangementPreview {...props} appearance={{calendar:'strip',photos:[{src:'data:image/jpeg;base64,YQ==',alt:'Studio'}]}}/>);
  expect(screen.getByRole('img',{name:'Studio'})).toBeVisible();
  expect(screen.getByRole('heading',{level:2,name:service.name})).toBeVisible();
  expect(screen.getByText('America/Aruba · USD · 95 min')).toBeVisible();
  expect(screen.getByRole('group',{name:'Date calendar'})).toHaveAttribute('data-view','strip');
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.queryByLabelText('Wax seal')).toBeNull();
  expect(screen.queryByLabelText('Gate code')).toBeNull();
  change('Service location','mobile');
  expect(screen.getByLabelText('Gate code')).toBeRequired();
  change('Gate code','fictional');
  click('Mobile preview');
  expect(screen.getByRole('region',{name:'Customer form preview'})).toHaveAttribute('data-device','Mobile');
  expect(screen.getByLabelText('Gate code')).toHaveValue('fictional');
  change('Service location','shop');
  change('Service location','mobile');
  expect(screen.getByLabelText('Gate code')).toHaveValue('');
  expect(screen.getByText('Review booking')).toBeVisible();
  expect(screen.queryByText('Confirmation')).toBeNull();
  expect(network).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});

it('paginates visible groups, keeps the date with availability and clears state between proposals',()=>{
  const guided:JourneyDocument={...props.document,arrangement:{layout:'guided',separateQuestions:true}};
  const {rerender}=render(<JourneyArrangementPreview {...props} document={guided}/>);
  expect(screen.getByLabelText('Wax seal')).toBeVisible();
  expect(screen.queryByLabelText('Date')).toBeNull();
  change('Service location','mobile');
  click('Next screen');
  expect(screen.getByText('Screen 2')).toHaveFocus();
  expect(screen.getByLabelText('Date')).toBeVisible();
  expect(screen.getByText('Check availability')).toBeVisible();
  click('Next screen');
  change('Full name','A visitor');
  click('Next screen');
  expect(screen.getByLabelText('Gate code')).toBeRequired();
  click('Previous screen');
  expect(screen.getByLabelText('Full name')).toHaveValue('A visitor');
  click('Next screen');
  click('Next screen');
  expect(screen.getByText('Review booking')).toBeVisible();
  expect(screen.queryByRole('button',{name:'Next screen'})).toBeNull();
  rerender(<JourneyArrangementPreview {...props}/>);
  expect(screen.getByLabelText('Full name')).toHaveValue('');
});

it('uses an inert thumbnail and rejects mismatched service and mixed demo/connected sources',()=>{
  const demoService=toInventoryService(service,inventory.tenantId,inventory.currency)!;
  render(<JourneyArrangementPreview {...props} inventory={undefined} demoService={demoService} compact/>);
  expect(screen.getByTestId('journey-surface').closest('[inert]')).toHaveAttribute('aria-hidden','true');
  expect(screen.queryByRole('button')).toBeNull();
  expect(()=>journeyDraftDisplay({...props,demoService})).toThrow('INVALID_PREVIEW_SCOPE');
  expect(()=>journeyDraftDisplay({...props,inventory:{...inventory,services:[]}})).toThrow('INVALID_PREVIEW_SCOPE');
  expect(()=>journeyDraftDisplay({...props,document:{...base,serviceId:id(4)}})).toThrow('INVALID_PREVIEW_SCOPE');
  expect(()=>journeyDraftDisplay({...props,document:{...base,steps:base.steps.filter(s=>s.kind!=='hold')}})).toThrow('JOURNEY_INVALID');
  const projection=JSON.stringify(journeyDraftDisplay(props));
  expect(projection).not.toContain(inventory.tenantId);
  expect(projection).not.toContain('17300');
  expect(projection).not.toContain('workflow');
});
