import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter,Route,Routes,useLocation} from 'react-router-dom';
import {OperatingSettings,ProviderSettingsState,type ProviderSettingsItem} from '@lumin/contracts';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {ConnectedIntegrationsOverview} from './ConnectedIntegrationsOverview';
import {OperatingSettingsPage} from './OperatingSettingsPage';

// Provider records shaped exactly as GET /api/provider-settings returns them after real checks: the API stamps
// checkedAt on every check, so UNKNOWN, ACTION_REQUIRED and DISCONNECTED carry the time of a check that did
// not verify anything (apps/api/src/provider-settings.ts, supabase/migrations/0163_provider_settings.sql).
const tenant='11111111-1111-4111-8111-111111111111';
const checked='2026-01-02T15:04:05.000Z';
const zone='America/Los_Angeles';
const businessTime='Jan 2, 2026, 7:04 AM';
const settingsRead=OperatingSettings.parse({
  tenantId:tenant,status:'active',businessType:'HOUSEKEEPING',revision:7,lastMutationId:'attempt-0000000007',
  lastLocationId:null,name:'Island Tours & Sails',slug:'island-tours',currency:'USD',
  timezone:zone,timezoneLocked:true,email:'sales@example.test',phone:'+12025550105',
  websiteUrl:'https://island.example.test/',locale:'en-US',setupSource:'manual',setupWebsiteUrl:'',
  defaults:null,locations:[],
});
type Row=Omit<ProviderSettingsItem,'revision'>&{revision?:number};
const row=(item:Row):ProviderSettingsItem=>({revision:6,...item});
const state=(rows:Row[])=>ProviderSettingsState.parse({tenantId:tenant,mode:'TEST',intent:null,connections:rows.map(row)});
// Where Wave 2 stands when it opens /integrations: three verified test connections and a disconnected SMS adapter.
const wave2=()=>state([
  {provider:'payment',status:'CONNECTED',accountLabel:'Test account · befa32',checkedAt:checked,expiresAt:null,capabilities:['Test charges','Test payouts']},
  {provider:'calendar',status:'CONNECTED',accountLabel:'Test account · 91c0de',checkedAt:checked,expiresAt:null,capabilities:['Read events','Write events']},
  {provider:'email',status:'CONNECTED',accountLabel:'Test account · 0a0b0c',checkedAt:checked,expiresAt:null,capabilities:['Test email delivery']},
  {provider:'sms',status:'DISCONNECTED',accountLabel:null,checkedAt:checked,expiresAt:null,capabilities:[]},
]);
// A detected revocation, an inconclusive refresh, an expired request and a disconnect.
const attention=()=>state([
  {provider:'payment',status:'ACTION_REQUIRED',accountLabel:'Test account · befa32',checkedAt:checked,expiresAt:null,capabilities:[]},
  {provider:'calendar',status:'UNKNOWN',accountLabel:'Test account · 91c0de',checkedAt:checked,expiresAt:null,capabilities:[]},
  {provider:'email',status:'EXPIRED',accountLabel:null,checkedAt:null,expiresAt:'2026-01-02T15:09:05.000Z',capabilities:[]},
  {provider:'sms',status:'DISCONNECTED',accountLabel:null,checkedAt:checked,expiresAt:null,capabilities:[]},
]);
// A request still waiting for consent and a partial check.
const pending=()=>state([
  {provider:'payment',status:'AUTHORIZING',accountLabel:null,checkedAt:null,expiresAt:'2099-01-02T15:09:05.000Z',capabilities:[]},
  {provider:'calendar',status:'DEGRADED',accountLabel:'Test account · 91c0de',checkedAt:checked,expiresAt:null,capabilities:['Read events']},
  {provider:'email',revision:0,status:'NOT_CONNECTED',accountLabel:null,checkedAt:null,expiresAt:null,capabilities:[]},
  {provider:'sms',status:'DISCONNECTED',accountLabel:null,checkedAt:checked,expiresAt:null,capabilities:[]},
]);

type SettingsClient=RuntimeClient['settings'];
function client(overrides:Partial<SettingsClient>={}){
  const settings={read:vi.fn(async()=>settingsRead),providers:vi.fn(async()=>wave2()),
    save:vi.fn(),changeProvider:vi.fn(),...overrides} as unknown as SettingsClient;
  return {settings,authContextRevision:vi.fn(()=>1)} as unknown as RuntimeClient;
}
// ConnectedPortal remounts the page per pathname; so does this route.
function Keyed({runtime}:{runtime:RuntimeClient}){
  return <OperatingSettingsPage key={useLocation().pathname} client={runtime} tenantId={tenant} role="BUSINESS_OWNER"/>;
}
function page(runtime:RuntimeClient,path='/settings/integrations'){
  return render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="*" element={<Keyed runtime={runtime}/>}/>
  </Routes></MemoryRouter>);
}
const overview=(props:Parameters<typeof ConnectedIntegrationsOverview>[0])=>
  render(<MemoryRouter><ConnectedIntegrationsOverview timezone={zone} {...props}/></MemoryRouter>);
const card=(name:string)=>screen.getByRole('heading',{level:3,name}).closest('.ci-provider') as HTMLElement;
const tableRow=(name:string)=>screen.getByRole('rowheader',{name}).closest('tr') as HTMLElement;
const linkNames=()=>screen.getAllByRole('link').map(link=>link.getAttribute('aria-label')??link.textContent?.trim());

afterEach(()=>{cleanup();vi.restoreAllMocks();});

describe('Production owner settings',()=>{
  it.each(['','/integrations','/payments','/calendar','/notifications'])('skips sandbox and notification capabilities at /settings%s',async section=>{
    const runtime=client({paymentProcessors:vi.fn(),changePaymentProcessor:vi.fn()});
    render(<MemoryRouter initialEntries={['/settings'+section]}>
      <OperatingSettingsPage client={runtime} tenantId={tenant} role="BUSINESS_OWNER" productionOwner paymentsAvailable/>
    </MemoryRouter>);
    if(section){
      expect(screen.getByRole('status')).toHaveTextContent('Provider setup and connection checks are unavailable');
    }else{
      expect(await screen.findByText(/Island Tours & Sails/)).toBeVisible();
      expect(screen.getByRole('link',{name:'Business'})).toHaveAttribute('href','/settings/business');
      for(const name of ['Payments','Calendar','Notifications'])expect(screen.queryByRole('link',{name})).toBeNull();
    }
    if(!section||section==='/payments'||section==='/integrations')
      expect(screen.getByRole('link',{name:'Open payments'})).toHaveAttribute('href','/payments');
    expect(screen.queryByText(/Test mode|Notification planning/)).toBeNull();
    expect(runtime.settings.providers).not.toHaveBeenCalled();
    expect(runtime.settings.paymentProcessors).not.toHaveBeenCalled();
    expect(runtime.settings.changePaymentProcessor).not.toHaveBeenCalled();
  });
});

describe('Wave 2 integrations route',()=>{
  it('keeps the Payments, Calendar and Notifications tiles above the overview, with their status text',async()=>{
    page(client());
    const nav=await screen.findByRole('navigation',{name:'Settings sections'});
    expect(await within(nav).findByText('Configured',{selector:'a[aria-label="Calendar"] small'})).toBeTruthy();
    expect(within(nav).getAllByRole('link').map(link=>[link.getAttribute('aria-label'),link.getAttribute('href')])).toEqual([
      ['Payments','/settings/payments'],['Calendar','/settings/calendar'],['Notifications','/settings/notifications'],
    ]);
    // The exact selector Wave 2 waits for: the one link named "Calendar" that contains "Configured".
    const calendar=screen.getByRole('link',{name:'Calendar'});
    expect(within(calendar).getByText('Configured')).toBeTruthy();
    expect(within(nav).getByRole('link',{name:'Notifications'})).toHaveTextContent('Email · Configured / SMS · Disconnected');
    // Tiles first, then the overview; every link on the page has its own name.
    const groups=screen.getByLabelText('Provider connections');
    expect(nav.compareDocumentPosition(groups)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(new Set(linkNames()).size).toBe(linkNames().length);
    expect(screen.getByRole('heading',{level:2,name:'Connection health'})).toBeTruthy();
  });

  it('opens the verified calendar connection from the Calendar tile, as Wave 2 does',async()=>{
    const runtime=client();
    page(runtime);
    const nav=await screen.findByRole('navigation',{name:'Settings sections'});
    await within(nav).findByText('Configured',{selector:'a[aria-label="Calendar"] small'});
    fireEvent.click(screen.getByRole('link',{name:'Calendar'}));
    const region=await screen.findByRole('region',{name:'Calendar provider'});
    expect(region.querySelector('[data-status="CONNECTED"]')).not.toBeNull();
    expect(runtime.settings.changeProvider).not.toHaveBeenCalled();
    expect(runtime.settings.save).not.toHaveBeenCalled();
  });

  it('refreshes the saved read without running checks, and navigates to the register only when enabled',async()=>{
    const runtime=client();
    render(<MemoryRouter initialEntries={['/settings']}>
      <OperatingSettingsPage client={runtime} tenantId={tenant} role="BUSINESS_OWNER" paymentsAvailable/>
    </MemoryRouter>);
    expect(screen.getByRole('link',{name:'Open payments'})).toHaveAttribute('href','/payments');
    expect(screen.getByRole('link',{name:'Review integrations'})).toHaveAttribute('href','/settings/integrations');
    const refresh=await screen.findByRole('button',{name:'Refresh saved settings'});
    vi.mocked(runtime.settings.providers).mockResolvedValueOnce(attention());
    fireEvent.click(refresh);
    expect(await screen.findByText('Action required')).toBeTruthy();
    expect(runtime.settings.read).toHaveBeenCalledTimes(2);
    expect(runtime.settings.providers).toHaveBeenCalledTimes(2);
    expect(runtime.settings.changeProvider).not.toHaveBeenCalled();
    expect(runtime.settings.save).not.toHaveBeenCalled();
    cleanup();
    page(runtime,'/settings/payments');
    expect(await screen.findByRole('link',{name:'Review integrations'})).toBeTruthy();
    expect(screen.queryByRole('link',{name:'Open payments'})).toBeNull();
  });

  it('keeps the available notification planner reachable without provider setup',async()=>{
    const runtime=client({providers:vi.fn(async()=>{throw new SettingsError('unsupported');})});
    page(runtime,'/settings');
    fireEvent.click(await screen.findByRole('link',{name:'Notification planning'}));
    expect(await screen.findByRole('region',{name:'Booking confirmation notification settings'})).toBeVisible();
    expect(screen.queryByRole('button',{name:'Connect'})).toBeNull();
  });

  it('keeps every home tile the Wave 2 navigation selects by name',async()=>{
    page(client(),'/settings');
    const nav=await screen.findByRole('navigation',{name:'Settings sections'});
    for(const label of ['Business','Locations','Booking defaults','Payments','Calendar','Notifications','Website'])
      expect(within(nav).getAllByRole('link',{name:new RegExp('^'+label+'\\b','i')})).toHaveLength(1);
    expect(screen.queryByLabelText('Provider connections')).toBeNull();
  });

  it('hides provider tiles, provider groups and connection health when the workspace has no provider settings',async()=>{
    page(client({providers:vi.fn(async()=>{throw new SettingsError('unsupported');})}));
    expect(await screen.findByText('This capability is unavailable for this workspace.')).toBeTruthy();
    expect(screen.queryByRole('navigation',{name:'Settings sections'})).toBeNull();
    expect(screen.queryByRole('heading',{name:/^(Payments|Calendar|Communications|Connection health)$/})).toBeNull();
    expect(screen.queryByRole('link',{name:/^Open (payment|calendar|notification) settings$/})).toBeNull();
    expect(screen.getByRole('heading',{level:2,name:'Website'})).toBeTruthy();
    expect(screen.getByRole('heading',{level:2,name:'Developer access'})).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Reload settings|Retry|these states come from/);
  });

  it('points to Retry only when the page shows a Retry button',async()=>{
    page(client({providers:vi.fn(async()=>{throw new SettingsError('dependency');})}));
    expect(await screen.findByRole('button',{name:'Retry'})).toBeTruthy();
    expect(screen.getByText(/^No verified connection state is available in this read\. Use Retry above to read it again\.$/)).toBeTruthy();
    expect(screen.getByRole('note').textContent).not.toMatch(/these states come from/);
    cleanup();
    page(client({providers:vi.fn(async()=>{throw new SettingsError('forbidden');})}));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Owner access could not be verified/);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(/^No verified connection state is available in this read\.$/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Reload settings|Retry/);
  });

  it('shows a checking state for the saved website while the settings read is pending',async()=>{
    page(client({read:vi.fn(()=>new Promise<never>(()=>{}))}));
    expect(await screen.findByText('Checking saved settings…')).toBeTruthy();
    expect(screen.queryByText('Not verified in this read')).toBeNull();
  });
});

describe('Provider states the API returns',()=>{
  it('labels a check that did not verify as a check, never as the last verification',()=>{
    overview({providers:attention()});
    for(const name of ['Payment','Calendar','SMS']){
      const provider=card(name);
      expect(within(provider).getByText(/^Last check ·/)).toBeTruthy();
      expect(within(provider).queryByText(/^Last verified/)).toBeNull();
      // The fixed adapter capability list is labelled as what the test adapter checks, not as part of the read.
      expect(within(provider).getByText('Test adapter checks')).toBeTruthy();
      expect(within(provider).queryByText('Capability scope')).toBeNull();
      expect(within(provider).getAllByText(businessTime)).toHaveLength(2);
      const cell=within(tableRow(name)).getAllByRole('cell').at(-1)!;
      // The "Last verified" column says the state is not verified and gives the check time separately.
      expect(within(cell).getByText('Not verified')).toBe(cell);
      expect(cell).toHaveTextContent('Not verified Last check · '+businessTime+' PST');
    }
    expect(within(card('Calendar')).getByText('Verification was inconclusive. Check again before relying on this connection.')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Last verified · Jan/);
  });

  it('names an expired request as expired and a pending one as expiring',()=>{
    overview({providers:attention()});
    const email=card('Email');
    expect(within(email).getByText('Request expired at')).toBeTruthy();
    expect(within(email).queryByText(/Authorization expires|Request expires at/)).toBeNull();
    expect(within(email).getByText(/^Last verified ·/)).toHaveTextContent('Last verified · Not verified');
    cleanup();
    overview({providers:pending()});
    const payment=card('Payment');
    expect(within(payment).getByText('Request expires at')).toBeTruthy();
    expect(within(payment).queryByText('Request expired at')).toBeNull();
  });

  it('keeps Last verified for connected and degraded checks, in the business timezone with its zone named',()=>{
    overview({providers:pending()});
    const calendar=card('Calendar');
    expect(within(calendar).getByText(/^Last verified ·/)).toHaveTextContent('Last verified · '+businessTime+' PST');
    const cell=within(tableRow('Calendar')).getAllByRole('cell').at(-1)!;
    expect(within(cell).getByText(businessTime)).toHaveAttribute('dateTime',checked);
    expect(cell).toHaveTextContent(businessTime+' PST');
    expect(cell).not.toHaveTextContent('Not verified');
    expect(within(tableRow('SMS')).getAllByRole('cell').at(-1)).toHaveTextContent('Not verified Last check');
  });

  it('names the device zone when the business timezone is not known or not valid',()=>{
    const local=new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'short'}).format(new Date(checked));
    const localZone=new Intl.DateTimeFormat('en-US',{timeZoneName:'short'}).formatToParts(new Date(checked))
      .find(part=>part.type==='timeZoneName')?.value;
    expect(localZone).toBeTruthy();
    for(const timezone of [undefined,'Not/A_Zone']){
      overview({providers:wave2(),timezone});
      const cell=within(tableRow('Payment')).getAllByRole('cell').at(-1)!;
      expect(within(cell).getByText(local)).toHaveAttribute('dateTime',checked);
      expect(cell.textContent?.replace(/\s+/g,' ')).toBe((local+' '+localZone).replace(/\s+/g,' '));
      cleanup();
    }
  });

  it('presents the saved website as a saved address with the installation caveat',()=>{
    overview({providers:wave2(),websiteUrl:settingsRead.websiteUrl});
    const website=screen.getByRole('heading',{level:2,name:'Website'}).closest('article') as HTMLElement;
    expect(within(website).getByText('Saved website address')).toBeTruthy();
    expect(within(website).getByText('https://island.example.test/')).toBeTruthy();
    expect(website.textContent).toMatch(/Domain verification and booking form installation have not been checked here/);
    expect(website.textContent).not.toMatch(/Booking form address|setup source/i);
    expect(within(website).getByRole('link',{name:'Open website settings'})).toHaveAttribute('href','/settings/domains');
  });

  it('does not say the states came from a read that returned nothing',()=>{
    overview({providers:undefined,unavailable:'retry'});
    expect(screen.getByRole('note').textContent).toMatch(/^Test mode · no provider state has been read for this business\./);
    expect(screen.getByRole('note').textContent).toMatch(/No live provider account is connected, verified or changed from this page/);
    expect(document.querySelectorAll('time')).toHaveLength(0);
  });
});
