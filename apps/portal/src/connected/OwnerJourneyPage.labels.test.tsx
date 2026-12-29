import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {OwnerCalendar,type InventoryService,type OwnerInventory} from '@lumin/contracts';
import {ChangeWebsite,compileJourney,defaultJourney,inspectJourney,type JourneyDocument,type OwnerJourney,type WebsiteWorkspace} from '@lumin/workflow';
import {encodeAppearance} from '@lumin/flow-ui/src/v5-codec';
import {defaultAppearance} from '@lumin/flow-ui/src/v5-appearance';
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
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllEnvs();});

/** The composer for an offering whose saved draft is published, so every control under test can be reached. */
async function start(link=false,design:string|null=null,appearanceTenant=tenant){
  const published:JourneyDocument=defaultJourney(service);
  const version={versionId:id(12),revision:2,publishedAt:'2030-06-19T11:00:00Z',contract:compileJourney(calendar,published),document:published};
  const snapshot:OwnerJourney={tenantId:tenant,serviceId,timezone:'UTC',inventoryRevision:4,calendarRevision:7,revision:2,
    checkoutOrigin:origin,lastMutationId:null,draft:published,versions:[version],activeVersionId:version.versionId,installationId:id(9),
    issues:[],publishedIssues:[]};
  const ok=(data:unknown)=>Response.json({ok:true,data});
  const reads:unknown[]=[],writes:ChangeWebsite[]=[];
  let website:WebsiteWorkspace={tenantId:tenant,serviceId,revision:0,lastMutationId:null,profile:null,installation:null,health:'UNKNOWN',issues:[]};
  const transport:typeof fetch=async (input,opts)=>{
    const url=new URL(String(input));
    if(url.pathname==='/auth/v1/token')return Response.json({access_token:'synthetic-owner-token'});
    if(url.pathname==='/auth/v1/user')return Response.json({id:id(3)});
    if(url.pathname==='/rest/v1/rpc/booking_appearance'){
      reads.push(JSON.parse(String(opts?.body)));
      return Response.json({tenantId:appearanceTenant,revision:design?1:0,design,themes:[],mutationId:design?id(14):null});
    }
    expect(url.searchParams.get('tenantId')).toBe(tenant);
    if(url.pathname==='/api/owner-inventory')return ok(inventory);
    if(url.pathname==='/api/owner-journey/validate'){
      const doc=JSON.parse(String(opts?.body)) as JourneyDocument;
      const issues=inspectJourney(calendar,doc);
      return ok({tenantId:tenant,serviceId,issues,contract:issues.length?null:compileJourney(calendar,doc)});
    }
    if(url.pathname==='/api/website-adaptation'){
      if(opts?.method==='POST'){
        const change=ChangeWebsite.parse(JSON.parse(String(opts.body)));
        writes.push(change);
        website={...website,revision:website.revision+1,lastMutationId:change.idempotencyKey,
          ...(change.action==='save'?{profile:change.profile}:{installation:{installationId:change.installationId,
            versionId:change.versionId,siteId:id(20),origin:website.profile!.origin,compatibility:1}})};
      }else expect(url.searchParams.get('serviceId')).toBe(serviceId);
      return ok(website);
    }
    if(url.pathname==='/api/owner-journey'&&opts?.method==='GET')return ok(snapshot);
    throw Error('Unexpected fixture request');
  };
  const client=createRuntimeClient({url:'https://identity.example.test',publishableKey:'sb_publishable_fixture',tenantId:tenant,
    bookingApiOrigin:'https://api.example.test'},transport);
  await client.signIn('owner@example.test','fixture');
  render(<MemoryRouter initialEntries={[link?'/booking-journey?view=website&service='+serviceId:'/embed?service='+serviceId]}>
    <OwnerJourneyPage client={client.settings} tenantId={tenant} role="BUSINESS_OWNER" edits={new Map()}/>
  </MemoryRouter>);
  if(link&&import.meta.env.VITE_WEBSITE_ADAPTATION_STAGING==='true')await screen.findByLabelText('Website origin');
  else await screen.findByRole('tab',{name:'Journey Builder'});
  return {reads,writes};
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

it('applies only supported V5 style fields on explicit review, then installs the exact published version',async()=>{
  vi.stubEnv('VITE_WEBSITE_ADAPTATION_STAGING','true');
  const style=encodeAppearance({...defaultAppearance,font:'Lato',accent:'#005533',buttonRadius:26,fieldStyle:'filled'},id(22));
  const {reads,writes}=await start(true,style);
  expect(combobox('Offering')).toHaveValue(serviceId);
  expect(reads).toEqual([]);
  const host='https://pilot.example.test';
  fireEvent.change(screen.getByLabelText('Website origin'),{target:{value:host}});
  fireEvent.click(button('Use saved Booking Form style'));
  await screen.findByText(/Review the proposed color/);
  expect(reads).toEqual([{p_tenant:tenant,p_expected_revision:null,p_design:null,p_name:null,p_mutation:null}]);
  expect(screen.getByLabelText('Primary color')).toHaveValue('#005533');
  expect(screen.getByLabelText('Body font')).toHaveValue('Lato');
  expect(screen.getByLabelText('Website origin')).toHaveValue(host);
  expect(writes).toEqual([]);
  expect(button('Install preview')).toBeDisabled();
  fireEvent.click(button('Save style'));
  await screen.findByText('Style saved.');
  expect(writes).toEqual([expect.objectContaining({action:'save',serviceId,profile:expect.objectContaining({
    origin:host,primary:'#005533',radius:24,button:'pill',input:'filled',headingFont:'Lato',card:'raised',motion:'subtle',
  })})]);
  expect(JSON.stringify(writes)).not.toContain(id(22));
  fireEvent.click(button('Install preview'));
  const code=await screen.findByLabelText('Installation code') as HTMLTextAreaElement;
  expect(writes[1]).toMatchObject({action:'install',serviceId,installationId:id(9),versionId:id(12)});
  expect(code.value).toContain(origin+'/journey-embed.js');
  expect(code.value).toContain(id(20));
  expect(code.value).not.toContain(style);
  expect(screen.queryByLabelText('Test booking installation code')).toBeNull();
  fireEvent.click(button('Back to journey'));
  expect(await screen.findByRole('link',{name:'Booking Form'})).toHaveAttribute('href','/embed?service='+serviceId);
});

it.each([
  [null,tenant,/Save a design in Booking Form first/],
  ['#bl5-invalid',tenant,/Could not verify the saved Booking Form style/],
  [encodeAppearance(defaultAppearance),id(30),/Could not verify the saved Booking Form style/],
] as const)('keeps website values on missing, invalid or cross-business appearance %#',async(design,owner,message)=>{
  vi.stubEnv('VITE_WEBSITE_ADAPTATION_STAGING','true');
  const {writes}=await start(true,design,owner);
  fireEvent.click(button('Use saved Booking Form style'));
  await screen.findByText(message);
  expect(screen.getByLabelText('Primary color')).toHaveValue('#203451');
  expect(writes).toEqual([]);
});

it('honors the website feature gate on a direct installation link',async()=>{
  vi.stubEnv('VITE_WEBSITE_ADAPTATION_STAGING','false');
  const {reads,writes}=await start(true);
  expect(screen.queryByRole('region',{name:'Website adaptation'})).toBeNull();
  expect(combobox('Offering')).toHaveValue(serviceId);
  expect(reads).toEqual([]);
  expect(writes).toEqual([]);
});
