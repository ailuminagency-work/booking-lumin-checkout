import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {OwnerCalendar,type InventoryService,type OwnerInventory} from '@lumin/contracts';
import {compileJourney,defaultJourney,inspectJourney,type JourneyDocument,type OwnerJourney} from '@lumin/workflow';
import {createRuntimeClient} from '@lumin/runtime-client';
import {OwnerJourneyPage} from './OwnerJourneyPage';

// The Wave 5 browser acceptance finds four selects with Playwright's getByLabel(name,{exact:true}): the Offering select
// (in the composer and in the website view), Published version and Show when. Each sits inside its <label>, and in
// Chromium that label's text includes the select's option text ("OfferingSynthetic detailing"), so the exact name
// exists only through the select's own aria-label. Testing Library's getByLabelText and getByRole still find the
// select without it, so these tests check the attribute itself. Setup as in OwnerJourneyPage.test.tsx.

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
const combobox=(name:string)=>screen.getByRole('combobox',{name});
afterEach(()=>{cleanup();vi.restoreAllMocks();});

/** The composer for an offering whose saved draft is published, so every control under test can be reached. */
async function start(){
  const published:JourneyDocument=defaultJourney(service);
  const version={versionId:id(12),revision:2,publishedAt:'2030-06-19T11:00:00Z',contract:compileJourney(calendar,published),document:published};
  const snapshot:OwnerJourney={tenantId:tenant,serviceId,timezone:'UTC',inventoryRevision:4,calendarRevision:7,revision:2,
    checkoutOrigin:origin,lastMutationId:null,draft:published,versions:[version],activeVersionId:version.versionId,installationId:id(9),
    issues:[],publishedIssues:[]};
  const ok=(data:unknown)=>Response.json({ok:true,data});
  const transport:typeof fetch=async (input,opts)=>{
    const url=new URL(String(input));
    if(url.pathname==='/auth/v1/token')return Response.json({access_token:'synthetic-owner-token'});
    if(url.pathname==='/auth/v1/user')return Response.json({id:id(3)});
    expect(url.searchParams.get('tenantId')).toBe(tenant);
    if(url.pathname==='/api/owner-inventory')return ok(inventory);
    if(url.pathname==='/api/owner-journey/validate'){
      const doc=JSON.parse(String(opts?.body)) as JourneyDocument;
      const issues=inspectJourney(calendar,doc);
      return ok({tenantId:tenant,serviceId,issues,contract:issues.length?null:compileJourney(calendar,doc)});
    }
    // The website view reads its own settings; this fixture has none to give, which leaves the view's controls in place.
    if(url.pathname==='/api/website-adaptation')return new Response(null,{status:503});
    if(url.pathname==='/api/owner-journey'&&opts?.method==='GET')return ok(snapshot);
    throw Error('Unexpected fixture request');
  };
  const client=createRuntimeClient({url:'https://identity.example.test',publishableKey:'sb_publishable_fixture',tenantId:tenant,
    bookingApiOrigin:'https://api.example.test'},transport);
  await client.signIn('owner@example.test','fixture');
  render(<MemoryRouter initialEntries={['/embed?service='+serviceId]}>
    <OwnerJourneyPage client={client.settings} tenantId={tenant} role="BUSINESS_OWNER" edits={new Map()}/>
  </MemoryRouter>);
  await screen.findByRole('tab',{name:'Journey Builder'});
}

/** The select carries the exact name itself; its label's own text would not give that name (it includes the options). */
function expectOwnName(select:HTMLElement,name:string){
  expect(select.tagName).toBe('SELECT');
  expect(select).toHaveAttribute('aria-label',name);
  expect(select.closest('label')?.textContent).not.toBe(name);
}

it('names the composer Offering select itself',async()=>{
  await start();
  expectOwnName(combobox('Offering'),'Offering');
});

it('names the Published version select itself',async()=>{
  await start();
  fireEvent.click(tab('Version History'));
  expectOwnName(combobox('Published version'),'Published version');
});

it('names the Show when select of a custom step itself',async()=>{
  await start();
  fireEvent.click(button('+ Add step'));fireEvent.click(button('Add question'));
  const inspector=screen.getByRole('region',{name:'Step inspector'});
  expectOwnName(within(inspector).getByRole('combobox',{name:'Show when'}),'Show when');
});

it('names the Offering select of the website view itself',async()=>{
  vi.stubEnv('VITE_WEBSITE_ADAPTATION_STAGING','true');
  try{
    await start();
    fireEvent.click(button('Website & installation'));
    const select=combobox('Offering');
    expect(select).toBeDisabled();
    expectOwnName(select,'Offering');
  }finally{vi.unstubAllEnvs();}
});
