import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {OwnerCalendar,type InventoryService,type OwnerInventory} from '@lumin/contracts';
import {compileJourney,defaultJourney,inspectJourney,SaveJourney,type JourneyDocument,type OwnerJourney} from '@lumin/workflow';
import {createRuntimeClient} from '@lumin/runtime-client';
import {OwnerJourneyPage} from './OwnerJourneyPage';
import {BookingJourneyComposerPage} from '../pages/platform/BookingJourneyComposer';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';

const id=(n:number)=>`7c23294a-64be-4e32-b30a-${String(n).padStart(12,'0')}`;
const tenant=id(1),serviceId=id(2),origin='https://booking-lumin-checkout-staging-staging.up.railway.app';
const service:InventoryService={id:serviceId,name:'Synthetic detailing',active:true,description:'',price:10000,taxRateBp:0,
  durationMinutes:60,capacity:1,mode:'CONFIGURABLE_PACKAGE',turnaroundMinutes:0,locationId:null,categoryId:null,resourceId:null,
  addons:[],questions:[],rental:null,detailing:{serviceMode:'Both',serviceArea:'Synthetic area',mobileSurcharge:0,
    vehicles:[{id:'car',label:'Car',multiplierBp:10000}]}};
const inventory:OwnerInventory={tenantId:tenant,businessType:'AUTO_DETAILING',revision:4,currency:'USD',lastMutationId:id(5),
  lastObjectId:serviceId,services:[service],locations:[],resources:[],categories:[]};
const calendar=OwnerCalendar.parse({tenantId:tenant,timezone:'UTC',revision:7,lastMutationId:id(6),date:'2030-06-19',days:7,
  now:'2030-06-19T11:00:00Z',defaults:null,events:[],blocks:[],inventory,schedules:[
    {scope:'business',targetId:null,windows:[{weekday:1,startMinute:480,endMinute:1080}],special:[],policy:null},
    {scope:'service',targetId:serviceId,windows:[],special:[],policy:{leadTimeMinutes:30,horizonDays:30,slotIntervalMinutes:15,
      capacity:1,prepMinutes:0,cleanupMinutes:0,travelMinutes:0}},
  ]});
const button=(name:string)=>screen.getByRole('button',{name});
const tab=(name:string)=>screen.getByRole('tab',{name});
const label=()=>within(screen.getByRole('region',{name:'Step inspector'})).getByRole('textbox',{name:'Label'});
const click=(name:string)=>fireEvent.click(button(name));
const fill=(value:string)=>fireEvent.change(label(),{target:{value}});
afterEach(()=>{cleanup();vi.restoreAllMocks();});

async function start(role='BUSINESS_OWNER',notes=false,initial:JourneyDocument|null=null,entry='/embed?service='+serviceId,context=calendar){
  let snapshot:OwnerJourney={tenantId:tenant,serviceId,timezone:'UTC',inventoryRevision:4,calendarRevision:7,revision:0,
    checkoutOrigin:origin,lastMutationId:null,draft:initial,versions:[],activeVersionId:null,installationId:null,
    issues:initial?inspectJourney(context,initial):[],publishedIssues:[]};
  const trace:string[]=[],writes:SaveJourney[]=[];
  let fault:409|401|undefined;
  const ok=(data:unknown)=>Response.json({ok:true,data});
  const transport:typeof fetch=async (input,opts)=>{
    const url=new URL(String(input));
    if(url.pathname==='/auth/v1/token')return Response.json({access_token:'synthetic-owner-token'});
    if(url.pathname==='/auth/v1/user')return Response.json({id:id(3)});
    expect(url.searchParams.get('tenantId')).toBe(tenant);
    trace.push(`${opts?.method} ${url.pathname}`);
    if(url.pathname==='/api/owner-inventory')return ok(context.inventory);
    if(url.pathname==='/api/owner-journey/validate'){
      const doc=JSON.parse(String(opts?.body)) as JourneyDocument;
      const issues=inspectJourney(context,doc);
      return ok({tenantId:tenant,serviceId,issues,contract:issues.length?null:compileJourney(context,doc)});
    }
    if(url.pathname!=='/api/owner-journey')throw Error('Unexpected fixture request');
    if(opts?.method==='GET')return ok(snapshot);
    const command=SaveJourney.parse(JSON.parse(String(opts?.body)));
    writes.push(command);
    if(fault)return new Response(null,{status:fault});
    expect(command.revision).toBe(snapshot.revision);
    expect(command.inventoryRevision).toBe(4);
    expect(command.calendarRevision).toBe(7);
    snapshot={...snapshot,revision:snapshot.revision+1,lastMutationId:command.idempotencyKey};
    if(command.action==='save'){
      snapshot.draft=command.document;
      snapshot.issues=inspectJourney(context,command.document);
    }
    else if(command.action==='publish'){
      const doc=snapshot.draft!;
      const version={document:doc,contract:compileJourney(context,doc),publishedAt:'2030-06-19T11:00:00Z',
        revision:snapshot.revision,versionId:id(snapshot.revision+10)};
      snapshot={...snapshot,activeVersionId:version.versionId,versions:[version,...snapshot.versions],installationId:id(9)};
    }else snapshot.activeVersionId=command.versionId;
    return ok(snapshot);
  };
  const client=createRuntimeClient({url:'https://identity.example.test',publishableKey:'sb_publishable_fixture',tenantId:tenant,
    bookingApiOrigin:'https://api.example.test'},transport);
  await client.signIn('owner@example.test','fixture');
  if(!HTMLDialogElement.prototype.showModal){
    Object.defineProperties(HTMLDialogElement.prototype,{
      showModal:{configurable:true,value:function(this:HTMLDialogElement){this.setAttribute('open','');}},
      close:{configurable:true,value:function(this:HTMLDialogElement){this.removeAttribute('open');}},
    });
  }
  render(<MemoryRouter initialEntries={[entry+(notes?'&notes=1':'')]}>
    <OwnerJourneyPage client={client.settings} tenantId={tenant} role={role} edits={new Map()}/>
  </MemoryRouter>);
  return {trace,writes,read:()=>snapshot,fail:(status:typeof fault)=>{fault=status;}};
}

it('reviews exact fare reductions for the version about to be published or restored',async()=>{
  const tour:InventoryService={...service,name:'Sunset tour',mode:'SCHEDULED_CAPACITY',detailing:null,
    resourceId:id(20),locationId:id(21)};
  const schedule=OwnerCalendar.parse({...calendar,inventory:{...inventory,businessType:'TOURS_EXPERIENCES',
    services:[tour],locations:[{id:id(21),name:'Harbor',active:true}],resources:[{
      id:id(20),name:'Boat',locationId:id(21),active:true,maintenance:false,vehicle:null,categoryId:null,
      kind:'vessel',mode:'pooled',capacity:1,turnaroundMinutes:0}]}});
  const initial:JourneyDocument={...defaultJourney(tour),promotion:{serviceId,currency:'USD',kind:'fixed',
    enabled:true,value:1275,startsOn:'2030-06-19',endsOn:'2030-06-21'}};
  const {read}=await start('BUSINESS_OWNER',false,initial,undefined,schedule);
  await screen.findByRole('tab',{name:'Journey Builder'});
  click('Publish');
  const fixed=/Enabled · USD\s12\.75 off per booking · Departures from 2030-06-19 through 2030-06-21/;
  expect(await screen.findByRole('dialog')).toHaveTextContent(fixed);
  click('Confirm publication');await screen.findByText('Journey published and verified.');
  const version=read().activeVersionId!;
  fireEvent.click(tab('Settings'));
  fireEvent.change(screen.getByLabelText('Discount type'),{target:{value:'percentage'}});
  fireEvent.change(screen.getByLabelText('Percentage off'),{target:{value:'20.25'}});
  fireEvent.click(screen.getByLabelText('Enable on publication'));
  click('Apply promotion to draft');
  click('Save draft');await screen.findByText('Draft saved and verified.');
  click('Publish');
  expect(await screen.findByRole('dialog')).toHaveTextContent('Disabled · 20.25% off the tour fare');
  click('Confirm publication');await screen.findByText('Journey published and verified.');
  fireEvent.click(tab('Version History'));
  fireEvent.change(screen.getByLabelText('Published version'),{target:{value:version}});
  click('Rollback');
  expect(await screen.findByRole('dialog')).toHaveTextContent(fixed);
},15000);

it('saves and publishes an inquiry separately from the unchanged reservation template',async()=>{
  const {read}=await start();
  const toggle=await screen.findByRole('checkbox',{name:'Collect quote requests only'});
  fireEvent.click(toggle);
  click('Save draft');await screen.findByText('Draft saved and verified.');
  expect(read().draft?.inquiryOnly).toBe(true);
  expect(read().draft?.steps).toEqual(defaultJourney(service).steps);
  click('Preview');
  const preview=await screen.findByRole('dialog',{name:'Preview'});
  expect(within(preview).getByRole('button',{name:'Request a quote'})).toBeDisabled();
  expect(within(preview).queryByText('Review booking')).toBeNull();
  click('Close preview');
  click('Publish');await screen.findByText(/Quote requests only ·/);
  click('Confirm publication');await screen.findByText('Journey published and verified.');
  expect(read().versions[0]?.contract.inquiryOnly).toBe(true);
  fireEvent.click(toggle);
  expect(screen.getByRole('region',{name:'Journey canvas'})).toBeVisible();
  expect(read().draft?.inquiryOnly).toBe(true);
});

it('opens arrangement proposals first on the composer entry without changing the saved journey',async()=>{
  const {writes}=await start('BUSINESS_OWNER',false,null,'/booking-journey?view=arrange&service='+serviceId);
  expect(await screen.findByRole('heading',{name:'How should customers book?'})).toBeVisible();
  click('Edit manually in journey map');
  expect(await screen.findByRole('region',{name:'Journey canvas'})).toBeVisible();
  expect(writes).toHaveLength(0);
});

it('saves a conditional draft, requires review before publication, and restores an immutable version through readback',async()=>{
  const {trace,writes,read}=await start();
  await screen.findByRole('tab',{name:'Journey Builder'});
  expect(screen.getByRole('combobox',{name:/^Offering$/})).toHaveAttribute('aria-label','Offering');
  expect(label()).toHaveAttribute('aria-label','Label');
  click('+ Add step');click('Add question');
  expect(screen.getByRole('combobox',{name:/^Show when$/})).toHaveAttribute('aria-label','Show when');
  expect(button('Save draft')).toBeDisabled();
  fill('Where should we park?');
  fireEvent.change(screen.getByLabelText('Show when'),{target:{value:'mobile'}});
  expect(within(screen.getByRole('region',{name:'Journey canvas'})).getAllByText('Mobile visit?')).toHaveLength(2);
  expect(button('Publish')).toBeDisabled();
  click('Save draft');
  await screen.findByText('Draft saved and verified.');
  expect(trace.slice(-2)).toEqual(['POST /api/owner-journey','GET /api/owner-journey']);
  expect(read().draft?.steps.find(s=>s.kind==='question')?.condition).toEqual({field:'location',op:'eq',value:'mobile'});
  expect(read().activeVersionId).toBeNull();
  click('Preview');
  expect(await screen.findByRole('dialog',{name:'Preview'})).toBeVisible();
  click('Close preview');
  expect(writes).toHaveLength(1);
  click('Publish');
  const review=await screen.findByRole('dialog',{name:'Publish this form?'});
  const reviewedSteps=within(review).getByRole('list',{name:'Validated steps'});
  expect(within(reviewedSteps).getAllByRole('listitem')).toHaveLength(read().draft!.steps.length);
  expect(within(reviewedSteps).getByText('Where should we park?').closest('li')).toHaveTextContent('Mobile visit');
  expect(trace.at(-1)).toBe('POST /api/owner-journey/validate');
  click('Cancel');
  expect(writes).toHaveLength(1);
  click('Publish');await screen.findByRole('dialog');click('Confirm publication');
  await screen.findByText('Journey published and verified.');
  const first=read().versions[0]!;
  fill('Where should we meet?');
  click('Save draft');await screen.findByText('Draft saved and verified.');
  click('Publish');await screen.findByRole('dialog');click('Confirm publication');
  await screen.findByText('Journey published and verified.');
  fireEvent.click(tab('Version History'));
  expect(screen.getByRole('combobox',{name:/^Published version$/})).toHaveAttribute('aria-label','Published version');
  fireEvent.change(screen.getByLabelText('Published version'),{target:{value:first.versionId}});
  click('View published version');
  expect(await screen.findByRole('dialog',{name:'Published version'})).toBeVisible();
  click('Close preview');
  click('Rollback');click('Confirm rollback');await screen.findByText('Rollback verified.');
  expect(read().activeVersionId).toBe(first.versionId);
  expect(read().versions[1]).toEqual(first);
  expect(read().draft?.steps.find(s=>s.kind==='question')?.label).toBe('Where should we meet?');
}, 15000);

it('previews, edits and reopens an arrangement on the same service without changing the published journey',async()=>{
  const {trace,writes,read}=await start();
  await screen.findByRole('tab',{name:'Journey Builder'});
  click('Save draft');await screen.findByText('Draft saved and verified.');
  click('Publish');await screen.findByRole('dialog');click('Confirm publication');
  await screen.findByText('Journey published and verified.');
  const original=structuredClone(read());
  const beforeComparison=trace.length;
  click('Arrange with AI');
  fireEvent.change(screen.getByLabelText('Describe your booking journey'),{target:{value:'Compare arrangements'}});
  click('Suggest arrangements');
  fireEvent.click(await screen.findByRole('radio',{name:'All in one card'}));
  click('Preview arrangement');
  const preview=screen.getByRole('region',{name:'Customer form preview'});
  expect(within(preview).getByTestId('journey-surface')).toBeVisible();
  expect(within(preview).queryByRole('progressbar')).toBeNull();
  click('Close preview');
  click('Use selected arrangement');
  expect(screen.getByRole('combobox',{name:'Layout'})).toHaveValue('single');
  expect(button('Publish')).toBeDisabled();
  fill('Detailing appointment');
  click('Arrange with AI');click('Open journey map');
  expect(label()).toHaveValue('Detailing appointment');
  expect(trace).toHaveLength(beforeComparison);
  expect(read()).toEqual(original);

  click('Validate journey');await screen.findByText('Validation passed.');
  expect(trace.at(-1)).toBe('POST /api/owner-journey/validate');
  click('Save draft');await screen.findByText('Draft saved and verified.');
  expect(trace.slice(-2)).toEqual(['POST /api/owner-journey','GET /api/owner-journey']);
  expect(writes.map(w=>w.action)).toEqual(['save','publish','save']);
  expect(writes.at(-1)).toMatchObject({serviceId,revision:original.revision,document:{serviceId,arrangement:{layout:'single'}}});
  expect(read().draft?.steps).toEqual(original.draft!.steps.map(s=>s.kind==='service'?{...s,label:'Detailing appointment'}:s));
  expect(read().versions).toEqual(original.versions);
  expect(read().activeVersionId).toBe(original.activeVersionId);
  expect(read().installationId).toBe(original.installationId);

  click('Refresh');
  expect(await screen.findByRole('combobox',{name:'Layout'})).toHaveValue('single');
  expect(screen.getByRole('combobox',{name:'Offering'})).toHaveValue(serviceId);
  expect(label()).toHaveValue('Detailing appointment');
  expect(trace.slice(-2)).toEqual(['GET /api/owner-inventory','GET /api/owner-journey']);
  expect(button('Save draft')).toBeDisabled();
},15000);

it('rejects a stale arrangement save and restores the stored layout only on explicit reload',async()=>{
  const initial:JourneyDocument={...defaultJourney(service),arrangement:{layout:'guided'}};
  const {fail,writes,read}=await start('BUSINESS_OWNER',false,initial);
  const layout=await screen.findByRole('combobox',{name:'Layout'});
  fireEvent.change(layout,{target:{value:'single'}});
  fail(409);click('Save draft');
  expect(await screen.findByRole('alert')).toHaveTextContent('Reload and review');
  expect(layout).toHaveValue('single');
  expect(button('Save draft')).toBeDisabled();
  expect(read().draft).toEqual(initial);
  click('Reload journey');
  expect(await screen.findByRole('combobox',{name:'Layout'})).toHaveValue('guided');
  expect(writes).toHaveLength(1);
},10000);

it.each([409,401] as const)('does not report success on a rejected %s save',async status=>{
  const {fail,writes,read}=await start();
  await screen.findByRole('tab',{name:'Journey Builder'});
  fill('My pending label');fail(status);click('Save draft');
  expect(await screen.findByRole('alert')).toHaveTextContent(status===409?'Reload and review':'Your session expired');
  expect(read().draft).toBeNull();expect(writes).toHaveLength(1);
  if(status===409){expect(button('Save draft')).toBeDisabled();expect(button('Reload journey')).toBeEnabled();}
  else expect(screen.queryByRole('region',{name:'Step inspector'})).toBeNull();
});

it('keeps the payment settings exit closed over unsaved changes, then reopens after readback',async()=>{
  const {writes}=await start();
  await screen.findByRole('tab',{name:'Journey Builder'});
  fireEvent.click(screen.getByText('Payments'));
  const manage=()=>screen.queryByRole('link',{name:'Manage payment processors'});
  expect(manage()).toBeTruthy();
  fill('New booking question label');
  expect(manage()).toBeNull();
  expect(screen.getByText(/Save or discard your edits before leaving/)).toBeTruthy();
  click('Save draft');
  await screen.findByText('Draft saved and verified.');
  expect(manage()).toBeTruthy();
  expect(writes).toHaveLength(1);
});

it('repairs an offering change without losing questions, phone policy or labels, then verifies publication',async()=>{
  // A shop-only offering was changed to mobile and shop. Its old draft lacks
  // the required address step. Resetting every step also loses owner edits.
  const old=defaultJourney({...service,detailing:{...service.detailing!,serviceMode:'Shop',serviceArea:''}});
  old.steps[0]!.label='Choose your detailing package';
  old.steps.find(s=>s.kind==='phone')!.required=true;
  const question={id:'custom_abcdef123456',kind:'question',label:'Do you need parking?',
    required:true,condition:{field:'location',op:'eq',value:'shop'}} as const;
  old.steps.splice(old.steps.findIndex(s=>s.kind==='review'),0,question);
  const {writes,read}=await start('BUSINESS_OWNER',false,old);
  await screen.findByRole('tab',{name:'Journey Builder'});
  expect(button('Publish')).toBeDisabled();
  expect(button('Save draft')).toBeDisabled();
  click('Update required steps');
  expect(screen.queryByRole('button',{name:'Update required steps'})).toBeNull();
  expect(screen.getByText('Unsaved changes')).toBeVisible();
  expect(writes).toHaveLength(0);
  expect(read().draft).toBe(old);
  click('Test Journey');
  await screen.findByText('Validation passed.');
  click('Save draft');
  await screen.findByText('Draft saved and verified.');
  click('Publish');await screen.findByRole('dialog');click('Confirm publication');
  await screen.findByText('Journey published and verified.');
  const steps=read().versions[0]!.document.steps;
  expect(steps[0]!.label).toBe('Choose your detailing package');
  expect(steps.find(s=>s.kind==='phone')!.required).toBe(true);
  expect(steps.find(s=>s.kind==='mobile_address')!.condition).toEqual({field:'location',op:'eq',value:'mobile'});
  expect(steps[steps.findIndex(s=>s.kind==='review')-1]).toEqual(question);
  expect(writes.map(s=>s.action)).toEqual(['save','publish']);
},15000);

it('does not fetch private offering data for staff',async()=>{
  const {trace}=await start('BUSINESS_STAFF');
  expect(screen.getByRole('alert')).toHaveTextContent('Only the business owner');
  expect(trace).toEqual([]);
});

it('opens photos and an interactive calendar directly on the demo map without a booking or payment action',async()=>{
  render(<BookingJourneyComposerPage/>);
  const images=screen.getByLabelText('Add photos');
  expect(images.closest('details')).toHaveAttribute('open');
  await waitFor(()=>expect(images).toBeEnabled());
  click('Month Full calendar');
  const picker=screen.getByRole('group',{name:'Preview date calendar'});
  const today=picker.querySelector('button[aria-current=date]')!;
  fireEvent.click(today);
  expect(today).toHaveAttribute('aria-pressed','true');
  expect(screen.getByLabelText('Choose a date')).not.toHaveValue('');
  click('Week Seven days');
  expect(button('Next week')).toBeEnabled();
  expect(screen.queryByText(/then check availability/i)).toBeNull();
  click('Undo changes');
  expect(screen.queryByRole('group',{name:'Preview date calendar'})).toBeNull();
  expect(screen.queryByRole('button',{name:/Publish|Pay with test provider/})).toBeNull();
});

it('selects each minimap destination by step ID and keeps focus on its canvas node',()=>{
  render(<BookingJourneyComposerPage/>);
  const steps=screen.getByRole('region',{name:'Journey steps'}).querySelectorAll<HTMLElement>('[data-step]');
  const nodes=within(screen.getByRole('region',{name:'Scrollable booking flow'})).getAllByRole('button');
  const inspector=screen.getByRole('region',{name:'Step inspector'});
  for(const index of [steps.length-1,1,0]){
    fireEvent.click(screen.getByText('Minimap'));
    const jump=screen.getByRole('button',{name:new RegExp(`^Jump to step ${index+1}:`)});
    fireEvent.click(jump);
    expect(jump.closest('details')).not.toHaveAttribute('open');
    expect(jump).toHaveAttribute('aria-current','true');
    expect(nodes[index]).toHaveFocus();
    expect(nodes[index]).toHaveAttribute('aria-current','true');
    expect(within(steps[index]!).getByRole('button')).toHaveAttribute('aria-current','true');
    expect(inspector).toHaveAttribute('data-selected-step',steps[index]!.getAttribute('data-step'));
  }
});

it('keeps typing in the selected question when the inspector opens before the next frame',()=>{
  render(<BookingJourneyComposerPage/>);
  click('Add question');
  fill('Original question');
  const steps=screen.getByRole('region',{name:'Journey steps'});
  const row=within(steps).getByRole('button',{name:/Original question/});
  const frames:FrameRequestCallback[]=[];
  const raf=vi.spyOn(window,'requestAnimationFrame').mockImplementation(cb=>frames.push(cb));
  try{
    row.focus();
    fireEvent.click(row);
    const input=label();
    input.focus();
    fireEvent.change(input,{target:{value:''}});
    for(const frame of frames.splice(0))frame(1);
    expect(input).toHaveFocus();
    fill('Where should we park?');
    click('Add note');
    fill('Bring your keys');
    click('Move up');
    click('Move down');
    fireEvent.click(within(steps).getByRole('button',{name:/Where should we park/}));
    expect(label()).toHaveValue('Where should we park?');
  }finally{raf.mockRestore();}
});

it('keeps list and canvas selection aligned while using keyboard tabs and reordering only custom steps',async()=>{
  render(<BookingJourneyComposerPage/>);
  const builder=tab('Journey Builder');builder.focus();fireEvent.keyDown(builder,{key:'ArrowRight'});
  expect(tab('Step Library')).toHaveFocus();
  click('Add question');fill('First question');click('Duplicate');fill('Second question');
  click('Move up');
  const steps=screen.getByRole('region',{name:'Journey steps'});
  expect(within(steps).getAllByRole('button').filter(el=>el.textContent?.includes('question')).map(el=>el.textContent)).toEqual([
    expect.stringContaining('Second question'),expect.stringContaining('First question'),
  ]);
  const canvas=screen.getByRole('region',{name:'Scrollable booking flow'});
  fireEvent.click(within(canvas).getByRole('button',{name:/First question/}));
  expect(label()).toHaveValue('First question');
  expect(within(steps).getByRole('button',{name:/First question/})).toHaveAttribute('aria-current','true');
  click('Remove');expect(within(steps).queryByRole('button',{name:/First question/})).toBeNull();
  click('Test Journey');await waitFor(()=>expect(screen.getByText(/Local structure check passed/)).toBeVisible());
  expect(screen.queryByRole('button',{name:'Publish'})).toBeNull();
  expect(defaultJourney(service).steps.some(s=>s.kind==='mobile_address')).toBe(true);
});

it('minimap selects the actual step without writing, and reset zoom reflects its real local behavior',async()=>{
 const {writes}=await start();
 await screen.findByRole('tab',{name:'Journey Builder'});
 const canvas=screen.getByRole('region',{name:'Journey canvas'});
 const reset=within(canvas).getByRole('button',{name:'Reset zoom'});
 expect(reset).toBeDisabled();
 click('Zoom in');expect(within(canvas).getByText('125%')).toBeVisible();
 expect(reset).toBeEnabled();fireEvent.click(reset);
 expect(within(canvas).getByText('100%')).toBeVisible();expect(reset).toBeDisabled();
 const details=canvas.querySelector('details')!;
 fireEvent.click(within(details).getByText('Minimap'));
 const jump=within(canvas).getAllByRole('button',{name:/Jump to step/})[1]!;
 const target=jump.getAttribute('aria-label')!.split(': ')[1]!;
 fireEvent.click(jump);
 expect(jump).toHaveAttribute('aria-current','true');
 expect(label()).toHaveValue(target);
 expect(within(screen.getByRole('region',{name:'Journey steps'})).getAllByRole('button')[2]).toHaveAttribute('aria-current','true');
 expect(writes).toHaveLength(0);
 expect(button('Validate journey')).toBeEnabled();
});

// Earlier published forms must stay reachable from every state of the page, through exactly one link.
const earlierForms=()=>screen.getAllByRole('link',{name:'Earlier forms'});
function renderPage(settings:Partial<RuntimeClient['settings']>,path='/embed?service='+serviceId){
  render(<MemoryRouter initialEntries={[path]}>
    <OwnerJourneyPage client={settings as RuntimeClient['settings']} tenantId={tenant} role="BUSINESS_OWNER" edits={new Map()}/>
  </MemoryRouter>);
}

it('links to the earlier forms while the offering is still loading',()=>{
  renderPage({inventory:()=>new Promise<OwnerInventory>(()=>{})});
  expect(screen.getByRole('status')).toHaveTextContent('Loading your offering and form');
  expect(earlierForms()).toHaveLength(1);
  expect(earlierForms()[0]).toHaveAttribute('href','/embed/legacy');
});

it('links to the earlier forms when the offering cannot be read',async()=>{
  renderPage({inventory:()=>Promise.reject(new SettingsError('dependency'))});
  expect(await screen.findByRole('alert')).toHaveTextContent('We could not verify the booking form');
  expect(button('Retry')).toBeEnabled();
  expect(earlierForms()).toHaveLength(1);
  expect(earlierForms()[0]).toHaveAttribute('href','/embed/legacy');
});

it('links to the earlier forms when there is no individual offering yet',async()=>{
  renderPage({inventory:async()=>({...inventory,services:[]})},'/embed');
  expect(await screen.findByText(/Add an individual offering to start a journey/)).toBeVisible();
  expect(earlierForms()).toHaveLength(1);
  expect(earlierForms()[0]).toHaveAttribute('href','/embed/legacy');
});

it('shows exactly one Earlier forms link on every composer tab and after the session expires',async()=>{
  const {fail}=await start();
  await screen.findByRole('tab',{name:'Journey Builder'});
  for(const name of ['Journey Builder','Step Library','Settings','Version History','Journey Builder']){
    fireEvent.click(tab(name));
    const links=earlierForms();
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href','/embed/legacy');
    // The Settings tab shows the composer's own link. Everywhere else it is the page-level link.
    expect(links[0]!.closest('[role=tabpanel]')!==null).toBe(name==='Settings');
  }
  fill('My pending label');
  fireEvent.click(tab('Settings'));
  expect(earlierForms()).toHaveLength(1);
  fail(401);click('Save draft');
  expect(await screen.findByRole('alert')).toHaveTextContent('Your session expired');
  expect(screen.queryByRole('tab')).toBeNull();
  expect(earlierForms()).toHaveLength(1);
  expect(earlierForms()[0]).toHaveAttribute('href','/embed/legacy');
});

it('offers no rollback or installation control before a version is published and blocks Refresh while dirty',async()=>{
  vi.stubEnv('VITE_WEBSITE_ADAPTATION_STAGING','true');
  try{
    await start();
    await screen.findByRole('tab',{name:'Journey Builder'});
    expect(button('Refresh')).toBeEnabled();
    expect(screen.getByRole('combobox',{name:'Offering'})).toBeEnabled();
    fill('Unsaved label');
    expect(button('Refresh')).toBeDisabled();
    expect(screen.getByRole('combobox',{name:'Offering'})).toBeDisabled();
    expect(screen.queryByRole('button',{name:'Website & installation'})).toBeNull();
    fireEvent.click(tab('Version History'));
    expect(screen.getByText('No published versions yet.')).toBeVisible();
    expect(screen.queryByRole('button',{name:'Rollback'})).toBeNull();
    fireEvent.click(tab('Journey Builder'));
    expect(label()).toHaveValue('Unsaved label');
  }finally{vi.unstubAllEnvs();}
});

it('keeps Rollback, Refresh and Website & installation unusable while the draft has unsaved changes',async()=>{
  vi.stubEnv('VITE_WEBSITE_ADAPTATION_STAGING','true');
  try{
    const {trace,writes,read}=await start();
    await screen.findByRole('tab',{name:'Journey Builder'});
    // Publish two versions so that a rollback target other than the current publication exists.
    click('Save draft');await screen.findByText('Draft saved and verified.');
    click('Publish');await screen.findByRole('dialog');click('Confirm publication');
    await screen.findByText('Journey published and verified.');
    const first=read().versions[0]!;
    fill('Second edition');
    click('Save draft');await screen.findByText('Draft saved and verified.');
    click('Publish');await screen.findByRole('dialog');click('Confirm publication');
    await screen.findByText('Journey published and verified.');
    expect(read().versions).toHaveLength(2);
    const current=read().activeVersionId;
    expect(current).not.toBe(first.versionId);
    const guarded=['Rollback','Refresh','Website & installation'];
    // With a saved draft and the older version selected, all three are available.
    fireEvent.click(tab('Version History'));
    fireEvent.change(screen.getByLabelText('Published version'),{target:{value:first.versionId}});
    for(const name of guarded)expect(button(name)).toBeEnabled();
    // One unsaved edit takes all three away. Only the edit changed.
    fireEvent.click(tab('Journey Builder'));
    fill('Unsaved edition');
    expect(screen.getByText('Unsaved changes')).toBeVisible();
    fireEvent.click(tab('Version History'));
    expect(screen.getByLabelText('Published version')).toHaveValue(first.versionId);
    const requests=trace.length,saves=writes.length;
    for(const name of guarded){
      expect(button(name)).toBeDisabled();
      fireEvent.click(button(name));
    }
    expect(screen.getByText('Save or discard your changes before restoring a version or managing the installation.')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('region',{name:'Website adaptation'})).toBeNull();
    expect(tab('Version History')).toHaveAttribute('aria-selected','true');
    expect(trace).toHaveLength(requests);
    expect(writes).toHaveLength(saves);
    expect(read().activeVersionId).toBe(current);
    // Choosing the other version after the edit, as the browser acceptance does, changes nothing.
    fireEvent.change(screen.getByLabelText('Published version'),{target:{value:current}});
    fireEvent.change(screen.getByLabelText('Published version'),{target:{value:first.versionId}});
    expect(button('Rollback')).toBeDisabled();
    // Discarding the edit gives them back.
    fireEvent.click(tab('Settings'));click('Discard changes');
    fireEvent.click(tab('Version History'));
    for(const name of guarded)expect(button(name)).toBeEnabled();
  }finally{vi.unstubAllEnvs();}
// Two full save-and-publish rounds: leave room for a busy machine.
},15000);


it('opens direct authoring from the builder and stores the edited question only through the owner API',async()=>{
  const {writes,read}=await start();
  await screen.findByRole('tab',{name:'Journey Builder'});
  click('Add question');fill('Access instructions');
  fireEvent.click(screen.getByRole('checkbox',{name:'Required'}));
  expect(within(screen.getByRole('region',{name:'Scrollable booking flow'})).getByRole('button',{name:/Access instructions/})).toBeVisible();
  expect(writes).toHaveLength(0);
  click('Save draft');await screen.findByText('Draft saved and verified.');
  expect(read().draft?.steps.find(s=>s.kind==='question')).toMatchObject({label:'Access instructions',required:true});
});
it('rejects malformed, foreign and server-invalid journey files and imports a validated same-offering draft without writing',async()=>{
  const {writes,read,trace}=await start();
  await screen.findByRole('tab',{name:'Journey Builder'});
  const summary=screen.getByText('Import or export journey JSON');
  // jsdom does not toggle details with a synthetic click.
  summary.closest('details')!.open=true;
  const file=screen.getByLabelText('Import journey JSON');
  const upload=(content:string,name='journey.json')=>fireEvent.change(file,{target:{files:[new File([content],name,{type:'application/json'})]}});
  upload('not JSON');
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not read a valid journey JSON file');
  upload(JSON.stringify({...defaultJourney(service),serviceId:id(99)}));
  expect(await screen.findByRole('alert')).toHaveTextContent('different offering');
  const original=defaultJourney(service),invalid={...original,steps:original.steps.filter(s=>s.kind!=='payment')};
  upload(JSON.stringify(invalid));
  expect(await screen.findByRole('alert')).toHaveTextContent('Import rejected by journey validation');
  expect(writes).toHaveLength(0);expect(read().draft).toBeNull();
  const changed={...original,steps:original.steps.map(s=>s.kind==='service'?{...s,label:'Imported journey label'}:s)};
  upload(JSON.stringify(changed));
  await screen.findByText('Imported journey validated. Review it, then Save draft to store your changes.');
  expect(label()).toHaveValue('Imported journey label');
  expect(file).toBeDisabled();expect(writes).toHaveLength(0);
  expect(trace.filter(v=>v==='POST /api/owner-journey/validate')).toHaveLength(2);
  click('Save draft');await screen.findByText('Draft saved and verified.');
  expect(read().draft).toEqual(changed);expect(writes).toHaveLength(1);
});

it('offers a single optional notes question before review and saves only on request',async()=>{
  const {writes,read}=await start('BUSINESS_OWNER',true);
  await screen.findByText(/Customer notes added to this draft/);
  expect(writes).toHaveLength(0);
  expect(read().draft).toBeNull();
  click('Save draft');
  await screen.findByText('Draft saved and verified.');
  const steps=read().draft!.steps;
  const index=steps.findIndex(step=>step.kind==='review');
  expect(steps.filter(step=>step.kind==='question')).toHaveLength(1);
  expect(steps[index-1]).toMatchObject({kind:'question',required:false,label:'Anything else we should know?'});
  expect(writes).toHaveLength(1);
});
it('keeps an existing journey intact when a notes link is reopened',async()=>{
  const initial=defaultJourney(service);
  const {writes,read}=await start('BUSINESS_OWNER',true,initial);
  await screen.findByText(/Your existing journey was kept/);
  expect(read().draft).toEqual(initial);
  expect(button('Save draft')).toBeDisabled();
  expect(writes).toHaveLength(0);
});
it('does not ask for a journey when inventory belongs to a different account',async()=>{
  const journey=vi.fn();
  renderPage({inventory:async()=>({...inventory,tenantId:id(84)}),journey});
  expect(await screen.findByRole('alert')).toHaveTextContent('Only the business owner');
  expect(journey).not.toHaveBeenCalled();
});
