import {afterEach,expect,it} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {ConnectedEditorsPreview} from './ConnectedEditorsPreview';
import {previewClient,previewTenant,previewService} from './connected-preview-data';
afterEach(cleanup);
const renderAt=(path:string)=>render(<MemoryRouter initialEntries={[path]}><ConnectedEditorsPreview/></MemoryRouter>);
it('opens the actual current Services catalog and same-ID quick access, not the demo catalog',async()=>{
  renderAt('/');
  const offering=await screen.findByRole('heading',{name:'Harbor guest suite'});
  const card=within(offering.closest('article')!);
  expect(screen.getByRole('note',{name:'Visual preview boundary'})).toBeVisible();
  fireEvent.click(card.getByRole('button',{name:'Quick access'}));
  const quick=within(card.getByRole('navigation',{name:'Harbor guest suite quick access'}));
  expect(quick.getByRole('link',{name:'Booking Journey'})).toHaveAttribute('href','/services/'+previewService+'?tab=journey');
  fireEvent.click(quick.getByRole('link',{name:'Booking Journey'}));
  expect(await screen.findByRole('heading',{name:'How should customers book?'})).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Edit manually in journey map'}));
  expect(await screen.findByRole('region',{name:'Journey canvas'})).toBeVisible();
});
it('keeps the isolated preview distinct and reports the filtered catalog size',async()=>{
  renderAt('/services');
  expect(await screen.findByRole('heading',{name:'Harbor guest suite'})).toBeVisible();
  expect(screen.queryByText('Connected workspace')).toBeNull();
  expect(screen.getByRole('note',{name:'Visual preview boundary'})).toHaveTextContent('Sample data only');
  fireEvent.change(screen.getByRole('searchbox',{name:'Search catalog'}),{target:{value:'move-out'}});
  expect(screen.getByText('1 of 2 offerings')).toBeInTheDocument();
  expect(screen.queryByRole('heading',{name:'Harbor guest suite'})).toBeNull();
});
it('renders the actual V5 editor against the same offering, with pricing and appearance controls',async()=>{
  renderAt('/embed?service='+previewService);
  expect(await screen.findByRole('heading',{name:'Harbor guest suite'})).toBeVisible();
  expect(screen.getByLabelText('Service')).toHaveValue(previewService);
  expect(screen.getByRole('complementary',{name:'Appearance controls'})).toBeVisible();
  expect(screen.getAllByText('$65.00').length).toBeGreaterThan(0);
  expect(screen.getAllByRole('link',{name:'Booking Journey'}).some(link=>link.getAttribute('href')==='/booking-journey?service='+previewService)).toBe(true);
});
it('fails every connected write closed and never substitutes another service or tenant',async()=>{
  const settings=previewClient.settings;
  await expect(settings.inventory('unrelated')).rejects.toMatchObject({kind:'forbidden'});
  await expect(settings.journey(previewTenant,'unrelated')).rejects.toMatchObject({kind:'unsupported'});
  for(const operation of ['saveInventory','saveCalendar','saveJourney','saveMedia','checkCalendar'] as const){
    await expect((settings[operation] as (...args:unknown[])=>Promise<unknown>)(previewTenant,{})).rejects.toMatchObject({kind:'unsupported'});
  }
  await expect(previewClient.bookingAppearance(previewTenant,{revision:0,design:'test'})).rejects.toMatchObject({kind:'unsupported'});
  expect((await settings.inventory(previewTenant)).services[0]?.id).toBe(previewService);
});
