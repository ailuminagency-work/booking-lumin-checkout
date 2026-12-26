// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://isolated-test.imported.base44-preview.app/"}
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {App,PortalApplication,PortalModeLoading} from './App';

beforeEach(()=>{
  vi.stubGlobal('navigator',Object.create(window.navigator,{
    locks:{value:{request:(_key:string,run:()=>unknown)=>Promise.resolve().then(run)}},
  }));
  vi.stubEnv('VITE_RUNTIME_ENV','');
  vi.stubEnv('VITE_RUNTIME_MODE','');
  vi.stubEnv('VITE_MODE_OWNER_LOCAL_HARNESS','false');
  vi.stubEnv('VITE_FLOW_LOCAL_HARNESS','false');
});
afterEach(()=>{cleanup();window.history.replaceState(null,'','/');localStorage.clear();vi.unstubAllGlobals();vi.unstubAllEnvs();vi.restoreAllMocks();});

it('opens the isolated designer from the editor without fetching business data',async()=>{
  const transport=vi.spyOn(globalThis,'fetch');
  render(<MemoryRouter><PortalModeLoading><PortalApplication/></PortalModeLoading></MemoryRouter>);
  fireEvent.click(await screen.findByRole('link',{name:'Open Booking Journey'},{timeout:10000}));
  expect(await screen.findByRole('link',{name:'Create a service draft'})).toHaveAttribute('href','/services');
  expect(screen.queryByText(/demo|Example detailing/i)).toBeNull();
  expect(screen.queryByRole('button',{name:/Pay with test provider|Publish/})).toBeNull();
  expect(transport).not.toHaveBeenCalled();
},15000);
it('opens the staging sign-in separately and never restores sample records from old editor links',async()=>{
  const transport=vi.spyOn(globalThis,'fetch');
  const editor=render(<App/>);
  const login=await screen.findByRole('link',{name:/Sign in to the staging Portal/},{timeout:5000});
  expect(login).toHaveAttribute('href','https://booking-lumin-portal-staging-staging.up.railway.app/');
  expect(login).toHaveAttribute('rel','noopener noreferrer');
  editor.unmount();
  window.history.replaceState(null,'','/portal-preview/settings');
  render(<App/>);
  expect(await screen.findByRole('heading',{name:'Services & Prices'})).toBeVisible();
  expect(screen.queryByText(/demo workspace|open portal demo/i)).toBeNull();
  expect(transport).not.toHaveBeenCalled();
});

it('never uses the preview URL as authorization in production',()=>{
  vi.stubEnv('DEV',false);
  window.history.replaceState(null,'','/portal-preview/payments');
  render(<App/>);
  expect(screen.getByRole('alert')).toHaveTextContent('Connected configuration is missing');
  expect(screen.queryByRole('navigation')).toBeNull();
});

it('does not expose a disconnected designer in a production build',()=>{
  vi.stubEnv('DEV',false);
  render(<MemoryRouter initialEntries={['/booking-journey']}><PortalModeLoading><PortalApplication/></PortalModeLoading></MemoryRouter>);
  expect(screen.getByRole('alert')).toHaveTextContent('Connected configuration is missing');
  expect(screen.queryByText('Local demo')).toBeNull();
});

it('opens the shared service form from the editor, saves locally and restores on a fresh mount',async()=>{
  const transport=vi.spyOn(globalThis,'fetch');
  const open=()=>render(<MemoryRouter><PortalModeLoading><PortalApplication/></PortalModeLoading></MemoryRouter>);
  const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
  const fill=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name),{target:{value}});
  const page=open();
  expect(await screen.findByRole('heading',{name:'Services & Prices'})).toBeVisible();
  fireEvent.click(await screen.findByRole('button',{name:'Add service'}));
  expect(screen.getByLabelText('Booking mode')).toHaveValue('CONFIGURABLE_PACKAGE');
  expect(screen.queryByText('Date-range rental')).toBeNull();
  fireEvent.click(screen.getByLabelText('Add-ons'));
  click('Continue to details');
  fill('Name','Interior clean');fill('Price','129.50');fill('Duration (minutes)','75');
  fill('Service mode','Shop');fill('Vehicle type 1','Sedan');
  click('Add add-on');fill('Add-on name 1','Seat care');fill('Add-on price 1','18');
  expect(screen.getByLabelText('Live preview')).toHaveTextContent('Seat care');
  click('Remove add-on 1');
  expect(screen.getByLabelText('Live preview')).not.toHaveTextContent('Seat care');
  click('Review service');click('Save service');
  expect(await screen.findByText('Draft saved in this browser.')).toBeVisible();
  fireEvent.click(screen.getByRole('link',{name:'Open draft in Booking Journey'}));
  expect(await screen.findByRole('combobox',{name:'Service draft'})).toHaveDisplayValue('Interior clean');
  expect(await screen.findByLabelText('Add photos',{}, {timeout:5000})).toBeVisible();
  expect(screen.queryByText(/local demo|unavailable in demo/i)).toBeNull();
  expect(screen.queryByText('Example shared tour')).toBeNull();
  page.unmount();open();
  expect(await screen.findByRole('heading',{name:'Interior clean'})).toBeVisible();
  click('Open details');click('Edit');
  expect(screen.getByLabelText('Name')).toHaveValue('Interior clean');
  expect(screen.getByLabelText('Price')).toHaveValue('129.50');
  expect(screen.queryByLabelText('Add-on name 1')).toBeNull();
  expect(transport).not.toHaveBeenCalled();
});

it('never opens a draft from a production service URL',()=>{
  vi.stubEnv('DEV',false);
  render(<MemoryRouter initialEntries={['/services/new']}><PortalModeLoading><PortalApplication/></PortalModeLoading></MemoryRouter>);
  expect(screen.getByRole('alert')).toHaveTextContent('Connected configuration is missing');
  expect(screen.queryByText('Service setup')).toBeNull();
});

it('does not silently overwrite unreadable drafts',async()=>{
  localStorage.setItem('booking-lumin:editor:auto-detailing:v1','bad data');
  render(<MemoryRouter initialEntries={['/services']}><PortalModeLoading><PortalApplication/></PortalModeLoading></MemoryRouter>);
  expect(await screen.findByRole('alert')).toHaveTextContent('Cannot access browser drafts');
  expect(screen.queryByRole('button',{name:'Add service'})).toBeNull();
  expect(localStorage.getItem('booking-lumin:editor:auto-detailing:v1')).toBe('bad data');
});

it('rejects a stale second editor without replacing the first saved draft',async()=>{
  const {draftCatalog,draftId}=await import('./editor-drafts');
  const original=await draftCatalog.inventory(draftId);
  const change=(name:string)=>draftCatalog.saveInventory(draftId,{
    action:'category', revision:original.revision, idempotencyKey:crypto.randomUUID(),
    category:{id:null,name,description:'',active:true},
  });
  await change('Paint care');
  await expect(change('Other')).rejects.toMatchObject({kind:'stale'});
  expect((await draftCatalog.inventory(draftId)).categories.map(x=>x.name)).toEqual(['Paint care']);
});

it('keeps the editor open if the browser runs out of space',async()=>{
  render(<MemoryRouter initialEntries={['/services/categories']}><PortalModeLoading><PortalApplication/></PortalModeLoading></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button',{name:'Add category'}));
  fireEvent.change(screen.getByLabelText('Category name'),{target:{value:'Trim'}});
  vi.spyOn(Storage.prototype,'setItem').mockImplementationOnce(()=>{throw new DOMException('Full','QuotaExceededError');});
  fireEvent.click(screen.getByRole('button',{name:'Save category'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Cannot access browser drafts');
  expect(screen.getByLabelText('Category name')).toHaveValue('Trim');
  fireEvent.click(screen.getByRole('button',{name:'Save category'}));
  expect(await screen.findByText('Draft saved in this browser.')).toBeVisible();
});
