import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,render,screen,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {OperatingSettings,ProviderSettingsState,type ProviderKey,type ProviderSettingsItem} from '@lumin/contracts';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {ConnectedIntegrationsOverview} from './ConnectedIntegrationsOverview';
import {OperatingSettingsPage} from './OperatingSettingsPage';

const tenant='11111111-1111-4111-8111-111111111111';
const now='2026-01-02T15:04:05.000Z';
const settingsRead=OperatingSettings.parse({
  tenantId:tenant,status:'active',businessType:'HOUSEKEEPING',revision:1,lastMutationId:'attempt-0000000001',
  lastLocationId:null,name:'Verified business',slug:'verified-business',currency:'USD',
  timezone:'America/Los_Angeles',timezoneLocked:false,email:'',phone:'+12025550101',
  websiteUrl:'https://example.test/book',locale:'en-US',setupSource:null,setupWebsiteUrl:'',
  defaults:null,locations:[],
});

function connections(patch:Partial<Record<ProviderKey,Partial<ProviderSettingsItem>>>={}){
  const base:Record<ProviderKey,ProviderSettingsItem>={
    payment:{provider:'payment',revision:3,status:'CONNECTED',accountLabel:'Test account · befa32',checkedAt:now,
      expiresAt:null,capabilities:['Test charges','Test payouts']},
    calendar:{provider:'calendar',revision:1,status:'ACTION_REQUIRED',accountLabel:'Test account · 91c0de',
      checkedAt:null,expiresAt:null,capabilities:[]},
    email:{provider:'email',revision:0,status:'NOT_CONNECTED',accountLabel:null,checkedAt:null,expiresAt:null,capabilities:[]},
    sms:{provider:'sms',revision:0,status:'NOT_CONNECTED',accountLabel:null,checkedAt:null,expiresAt:null,capabilities:[]},
  };
  return ProviderSettingsState.parse({tenantId:tenant,mode:'TEST',intent:null,
    connections:ProviderSettingsState.shape.connections.element.array().parse(
      (['payment','calendar','email','sms'] as const).map(key=>({...base[key],...patch[key]})))});
}

function overview(props:{providers?:ProviderSettingsState;websiteUrl?:string}={}){
  return render(<MemoryRouter><ConnectedIntegrationsOverview
    providers={'providers' in props?props.providers:connections()}
    timezone={settingsRead.timezone}
    websiteUrl={'websiteUrl' in props?props.websiteUrl:settingsRead.websiteUrl}/></MemoryRouter>);
}

type SettingsClient=RuntimeClient['settings'];
function fakeClient(overrides:Partial<SettingsClient>={}){
  const settings={read:vi.fn(async()=>settingsRead),providers:vi.fn(async()=>connections()),
    save:vi.fn(),changeProvider:vi.fn(),...overrides} as unknown as SettingsClient;
  return {settings,writes:settings};
}
function page(client:RuntimeClient,path='/settings/integrations',role='BUSINESS_OWNER'){
  return render(<MemoryRouter initialEntries={[path]}>
    <OperatingSettingsPage client={client} tenantId={tenant} role={role}/>
  </MemoryRouter>);
}
afterEach(()=>{cleanup();vi.restoreAllMocks();});

it('groups provider cards in the required order and keeps Website and Developer access separate',()=>{
  overview();
  const groups=screen.getByLabelText('Provider connections');
  const headings=within(groups).getAllByRole('heading',{level:2}).map(h=>h.textContent);
  expect(headings).toEqual(['Payments','Calendar','Communications','Website','Developer access']);
  expect(within(groups).getByRole('heading',{level:3,name:'Payment'})).toBeTruthy();
  expect(within(groups).getByRole('heading',{level:3,name:'Email'})).toBeTruthy();
  expect(within(groups).getByRole('heading',{level:3,name:'SMS'})).toBeTruthy();
  expect(screen.getByText('No developer access capability or connection is available in this workspace. Nothing can be configured here.')).toBeTruthy();
});

it('reports provider, capability, state and last verified from the provider read only',()=>{
  overview();
  const table=screen.getByRole('table',{name:'Provider capability state and last verification'});
  expect(within(table).getAllByRole('columnheader').map(cell=>cell.textContent))
    .toEqual(['Provider','Capability','State','Last verified']);
  const rows=within(table).getAllByRole('row').slice(1);
  expect(rows.map(row=>within(row).getAllByRole('rowheader')[0]?.textContent)).toEqual(['Payment','Calendar','Email','SMS']);
  const [payment,calendar,email]=rows as [HTMLElement,HTMLElement,HTMLElement];
  expect(within(payment).getByText('Test charges · Test payouts')).toBeTruthy();
  expect(within(payment).getByText('Connected (test)')).toBeTruthy();
  expect(within(payment).getByText('Jan 2, 2026, 7:04 AM')).toHaveAttribute('dateTime',now);
  expect(within(calendar).getByText('No verified capability')).toBeTruthy();
  expect(within(calendar).getByText('Action required')).toBeTruthy();
  expect(within(calendar).getByText('Not verified')).toBeTruthy();
  expect(within(email).getByText('Not connected')).toBeTruthy();
  // Website and developer access have no provider record and are not invented as rows.
  expect(within(table).queryByText(/website|developer/i)).toBeNull();
});

it('states a test-only scope and never claims a live or healthy connection',()=>{
  overview();
  expect(screen.getByRole('note').textContent).toMatch(/Test mode/);
  expect(screen.getByRole('note').textContent).toMatch(/No live provider account is connected, verified or changed from this page/);
  expect(document.body.textContent).not.toMatch(/connected successfully|provider healthy|live integration|integration is live/i);
});

it.each([
  {status:'EXPIRED',guidance:'Authorization expired. Start a new connection request.'},
  {status:'DEGRADED',guidance:'Some capabilities are unavailable. Check status again or reconnect.'},
  {status:'UNKNOWN',guidance:'Verification was inconclusive. Check again before relying on this connection.'},
  {status:'ACTION_REQUIRED',guidance:'Access needs attention. Reconnect to verify the account again.'},
] as const)('shows the recorded %s state with its existing remediation guidance',({status,guidance})=>{
  overview({providers:connections({payment:{status,capabilities:status==='DEGRADED'?['Test charges']:[],
    checkedAt:status==='DEGRADED'?now:null,
    expiresAt:status==='EXPIRED'?'2026-01-02T15:09:05.000Z':null}})});
  const card=screen.getByRole('heading',{level:3,name:'Payment'}).closest('.ci-provider') as HTMLElement;
  const head=card.querySelector('.ci-provider-head') as HTMLElement;
  expect(within(card).getByText(guidance)).toBeTruthy();
  expect(within(head).getByText(status==='DEGRADED'?'Degraded':status==='UNKNOWN'?'Unknown':
    status==='EXPIRED'?'Expired':'Action required')).toBeTruthy();
  expect(within(card).queryByText(/connected \(test\)/i)).toBeNull();
});

it('keeps the overview read-only with links to the existing settings sections and no inert controls',()=>{
  overview();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.getByRole('link',{name:'Open payment settings'})).toHaveAttribute('href','/settings/payments');
  expect(screen.getByRole('link',{name:'Open calendar settings'})).toHaveAttribute('href','/settings/calendar');
  expect(screen.getByRole('link',{name:'Open notification settings'})).toHaveAttribute('href','/settings/notifications');
  expect(screen.getByRole('link',{name:'Open website settings'})).toHaveAttribute('href','/settings/domains');
  expect(screen.getByText('https://example.test/book')).toBeTruthy();
  expect(screen.getByRole('region',{name:'Connection health table'})).toHaveAttribute('tabindex','0');
  expect(screen.getByRole('link',{name:'Inspect recorded bookings'})).toHaveAttribute('href','/bookings');
  expect(screen.getAllByRole('link')).toHaveLength(5);
});

it('shows details for the surrounding provider record rather than a fixed sample',()=>{
  overview();
  const payment=screen.getByText('View details for Payment').closest('details') as HTMLElement;
  const email=screen.getByText('View details for Email').closest('details') as HTMLElement;
  expect(within(payment).getByText('Test account · befa32')).toBeTruthy();
  expect(within(payment).getByText('Test charges · Test payouts')).toBeTruthy();
  expect(within(email).getByText('Test email delivery')).toBeTruthy();
  expect(within(email).getAllByText('Not verified')).toHaveLength(2);
  expect(within(email).queryByText('Test account · befa32')).toBeNull();
});

it('renders unavailable connection state without inventing a table or provider verdict',()=>{
  overview({providers:undefined,websiteUrl:undefined});
  expect(screen.getAllByText(/No verified connection state is available in this read/).length).toBeGreaterThan(0);
  expect(screen.queryByRole('table')).toBeNull();
  expect(document.querySelectorAll('[data-status]')).toHaveLength(0);
  expect(screen.getByText('Not verified in this read')).toBeTruthy();
  expect(screen.getByRole('link',{name:'Open website settings'})).toHaveAttribute('href','/settings/domains');
});

it('shows a checking state, not an unavailable verdict, while the provider read is pending',()=>{
  render(<MemoryRouter><ConnectedIntegrationsOverview busy timezone={settingsRead.timezone}/></MemoryRouter>);
  expect(screen.getAllByText(/Checking this provider…/)).toHaveLength(4);
  expect(screen.getByText('Checking recorded connection health…')).toBeTruthy();
  expect(screen.queryByText(/No verified connection state/)).toBeNull();
  expect(screen.queryByRole('table')).toBeNull();
  expect(document.querySelectorAll('[data-status]')).toHaveLength(0);
});

it('reads current settings and provider state on the integrations route without any write',async()=>{
  const {settings,writes}=fakeClient();
  page({settings,authContextRevision:vi.fn(()=>1)} as unknown as RuntimeClient);
  expect(await screen.findByRole('heading',{level:1,name:'Integrations'})).toBeTruthy();
  expect(await screen.findByRole('heading',{level:2,name:'Connection health'})).toBeTruthy();
  expect(settings.read).toHaveBeenCalledTimes(1);
  expect(settings.providers).toHaveBeenCalledTimes(1);
  expect(settings.read).toHaveBeenCalledWith(tenant);
  expect(settings.providers).toHaveBeenCalledWith(tenant);
  expect(writes.save).not.toHaveBeenCalled();
  expect(writes.changeProvider).not.toHaveBeenCalled();
  expect(await screen.findByText('Verified business · America/Los_Angeles')).toBeTruthy();
});

it('an unavailable provider read shows the existing denial and no invented connection health',async()=>{
  const {settings}=fakeClient({providers:vi.fn(async()=>{throw new SettingsError('unsupported');})});
  page({settings,authContextRevision:vi.fn(()=>1)} as unknown as RuntimeClient);
  expect(await screen.findByText('This capability is unavailable for this workspace.')).toBeTruthy();
  expect(screen.queryByRole('table')).toBeNull();
  expect(document.querySelectorAll('[data-status]')).toHaveLength(0);
  expect(screen.getByRole('link',{name:'Open website settings'})).toBeTruthy();
});

it('a failed provider read offers the existing retry and keeps the last verdict hidden',async()=>{
  const {settings}=fakeClient({providers:vi.fn(async()=>{throw new SettingsError('dependency');})});
  page({settings,authContextRevision:vi.fn(()=>1)} as unknown as RuntimeClient);
  expect(await screen.findByRole('button',{name:'Retry'})).toBeTruthy();
  expect(screen.queryByText('Connected (test)')).toBeNull();
  expect(screen.queryByRole('table')).toBeNull();
});

it('keeps the owner-only guard and reads nothing for staff or a missing business',()=>{
  const staff=fakeClient(),missing=fakeClient();
  page({settings:staff.settings} as unknown as RuntimeClient,'/settings/integrations','BUSINESS_STAFF');
  expect(screen.getByRole('alert').textContent).toMatch(/Only a business owner/);
  expect(staff.settings.read).not.toHaveBeenCalled();
  expect(staff.settings.providers).not.toHaveBeenCalled();
  cleanup();
  render(<MemoryRouter initialEntries={['/settings/integrations']}>
    <OperatingSettingsPage client={{settings:missing.settings} as unknown as RuntimeClient} tenantId="" role="BUSINESS_OWNER"/>
  </MemoryRouter>);
  expect(missing.settings.providers).not.toHaveBeenCalled();
});

it('keeps the plain settings overview on the home route',async()=>{
  const {settings}=fakeClient();
  page({settings} as unknown as RuntimeClient,'/settings');
  expect(await screen.findByRole('navigation',{name:'Settings sections'})).toBeTruthy();
  expect(screen.queryByRole('heading',{level:2,name:'Connection health'})).toBeNull();
});
