// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://isolated-test.imported.base44-preview.app/"}
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {PortalApplication,PortalModeLoading} from './App';

beforeEach(()=>{
  vi.stubEnv('VITE_RUNTIME_ENV','');
  vi.stubEnv('VITE_RUNTIME_MODE','');
  vi.stubEnv('VITE_MODE_OWNER_LOCAL_HARNESS','false');
  vi.stubEnv('VITE_FLOW_LOCAL_HARNESS','false');
});
afterEach(()=>{cleanup();vi.unstubAllEnvs();vi.restoreAllMocks();});

it('opens the isolated designer from the editor without fetching business data',async()=>{
  const transport=vi.spyOn(globalThis,'fetch');
  render(<MemoryRouter><PortalModeLoading><PortalApplication/></PortalModeLoading></MemoryRouter>);
  fireEvent.click(screen.getByRole('link',{name:'Open Booking Journey'}));
  expect(await screen.findByLabelText('Add photos',{}, {timeout:5000})).toBeVisible();
  expect(screen.getByText('Local demo')).toBeVisible();
  expect(screen.queryByRole('button',{name:/Pay with test provider|Publish/})).toBeNull();
  expect(transport).not.toHaveBeenCalled();
});
it('does not expose a disconnected designer in a production build',()=>{
  vi.stubEnv('DEV',false);
  render(<MemoryRouter initialEntries={['/booking-journey']}><PortalModeLoading><PortalApplication/></PortalModeLoading></MemoryRouter>);
  expect(screen.getByRole('alert')).toHaveTextContent('Connected configuration is missing');
  expect(screen.queryByText('Local demo')).toBeNull();
});
