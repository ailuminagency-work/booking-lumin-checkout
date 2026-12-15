import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {OwnerCalendar,type InventoryService,type OwnerInventory} from '@lumin/contracts';
import {compileJourney,defaultJourney,inspectJourney,SaveJourney,type JourneyDocument,type OwnerJourney} from '@lumin/workflow';
import {createRuntimeClient} from '@lumin/runtime-client';
import {OwnerJourneyPage} from './OwnerJourneyPage';
import {BookingJourneyComposerPage} from '../pages/platform/BookingJourneyComposer';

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

async function start(role='BUSINESS_OWNER'){
  let snapshot:OwnerJourney={tenantId:tenant,serviceId,timezone:'UTC',inventoryRevision:4,calendarRevision:7,revision:0,
    checkoutOrigin:origin,lastMutationId:null,draft:null,versions:[],activeVersionId:null,installationId:null,issues:[],publishedIssues:[]};
  const trace:string[]=[],writes:SaveJourney[]=[];
  let fault:409|401|undefined;
  const ok=(data:unknown)=>Response.json({ok:true,data});
  const transport:typeof fetch=async (input,opts)=>{
    const url=new URL(String(input));
    if(url.pathname==='/auth/v1/token')return Response.json({access_token:'synthetic-owner-token'});
    if(url.pathname==='/auth/v1/user')return Response.json({id:id(3)});
    expect(url.searchParams.get('tenantId')).toBe(tenant);
    trace.push(`${opts?.method} ${url.pathname}`);
    if(url.pathname==='/api/owner-inventory')return ok(inventory);
    if(url.pathname==='/api/owner-journey/validate'){
      const doc=JSON.parse(String(opts?.body)) as JourneyDocument;
      const issues=inspectJourney(calendar,doc);
      return ok({tenantId:tenant,serviceId,issues,contract:issues.length?null:compileJourney(calendar,doc)});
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
    if(command.action==='save')snapshot.draft=command.document;
    else if(command.action==='publish'){
      const doc=snapshot.draft!;
      const version={document:doc,contract:compileJourney(calendar,doc),publishedAt:'2030-06-19T11:00:00Z',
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
  render(<MemoryRouter initialEntries={['/embed?service='+serviceId]}>
    <OwnerJourneyPage client={client.settings} tenantId={tenant} role={role} edits={new Map()}/>
  </MemoryRouter>);
  return {trace,writes,read:()=>snapshot,fail:(status:typeof fault)=>{fault=status;}};
}

it('saves a conditional draft, requires review before publication, and restores an immutable version through readback',async()=>{
  const {trace,writes,read}=await start();
  await screen.findByRole('tab',{name:'Journey Builder'});
  expect(screen.getByRole('combobox',{name:'Offering',exact:true})).toHaveAttribute('aria-label','Offering');
  expect(label()).toHaveAttribute('aria-label','Label');
  click('+ Add step');click('Add question');
  expect(screen.getByRole('combobox',{name:'Show when',exact:true})).toHaveAttribute('aria-label','Show when');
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
  expect(screen.getByRole('combobox',{name:'Published version',exact:true})).toHaveAttribute('aria-label','Published version');
  fireEvent.change(screen.getByLabelText('Published version'),{target:{value:first.versionId}});
  click('View published version');
  expect(await screen.findByRole('dialog',{name:'Published version'})).toBeVisible();
  click('Close preview');
  click('Rollback');click('Confirm rollback');await screen.findByText('Rollback verified.');
  expect(read().activeVersionId).toBe(first.versionId);
  expect(read().versions[1]).toEqual(first);
  expect(read().draft?.steps.find(s=>s.kind==='question')?.label).toBe('Where should we meet?');
});

it.each([409,401] as const)('does not report success on a rejected %s save',async status=>{
  const {fail,writes,read}=await start();
  await screen.findByRole('tab',{name:'Journey Builder'});
  fill('My pending label');fail(status);click('Save draft');
  expect(await screen.findByRole('alert')).toHaveTextContent(status===409?'Reload and review':'Your session expired');
  expect(read().draft).toBeNull();expect(writes).toHaveLength(1);
  if(status===409){expect(button('Save draft')).toBeDisabled();expect(button('Reload journey')).toBeEnabled();}
  else expect(screen.queryByRole('region',{name:'Step inspector'})).toBeNull();
});

it('does not fetch private offering data for staff',async()=>{
  const {trace}=await start('BUSINESS_STAFF');
  expect(screen.getByRole('alert')).toHaveTextContent('Only the business owner');
  expect(trace).toEqual([]);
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
