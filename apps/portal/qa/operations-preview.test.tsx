import {afterEach,expect,it} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {ConnectedEditorsPreview} from './ConnectedEditorsPreview';
import {previewTenant,previewService} from './connected-preview-data';
import {operationsClient} from './preview-operations';
import {linkedCovers} from '../src/connected/OwnerMediaPage';

const {settings}=operationsClient;
afterEach(cleanup);
function open(path:string){
  render(<MemoryRouter initialEntries={[path]}><ConnectedEditorsPreview operations/></MemoryRouter>);
  return within(screen.getByRole('main'));
}

it('matches the sample event to the booking, with no event outside its day',async()=>{
  const calendar=await settings.calendar(previewTenant,null,1);
  const records=await settings.readOwnerOperations(previewTenant);
  expect(calendar.events[0]?.bookingId).toBe(records.bookings[0]?.id);
  expect((await settings.calendar(previewTenant,'2000-01-01',7)).events).toEqual([]);
  const main=open('/bookings');
  expect(await main.findByText('1 booking')).toBeVisible();
  const search=main.getByRole('searchbox',{name:'Search bookings'});
  fireEvent.change(search,{target:{value:'missing'}});
  expect(main.getByText('No bookings match these filters.')).toBeVisible();
  fireEvent.click(main.getByRole('button',{name:'Clear filters'}));
  expect(search).toHaveFocus();
  fireEvent.click(await main.findByRole('link',{name:'Sample 001'}));
  expect(await main.findByRole('heading',{name:'Sample 001'})).toBeVisible();
});

it('keeps payment setup unavailable but exposes the sample register',async()=>{
  const main=open('/payments');
  expect(main.getByText('Payment settings unavailable')).toBeVisible();
  fireEvent.click(main.getByRole('link',{name:'Transactions'}));
  const links=await main.findAllByRole('link',{name:'Open payment information for Sample 001'});
  const [record]=(await settings.readOwnerOperations(previewTenant)).bookings;
  for(const link of links)expect(link.getAttribute('href')).toContain('/payments/'+record!.paymentId);
  expect(settings.changePaymentProcessor).toBeUndefined();
});

it('resolves only the assigned sample photo and rejects foreign reads and writes',async()=>{
  const ids=(await settings.inventory(previewTenant)).services.map(s=>s.id);
  const covers=await linkedCovers(settings,previewTenant,ids);
  expect([...covers.keys()]).toEqual([previewService]);
  expect(covers.get(previewService)?.src).toMatch(/^data:image\/jpeg;base64,/);
  await expect(settings.mediaContent(previewTenant,'unknown')).rejects.toMatchObject({kind:'unsupported'});
  await expect(settings.mediaContent('other',covers.get(previewService)!.assetId)).rejects.toMatchObject({kind:'forbidden'});
  await expect(settings.readOwnerOperations('other')).rejects.toMatchObject({kind:'forbidden'});
  await expect(settings.saveOwnerOperation()).rejects.toMatchObject({kind:'unsupported'});
  await expect(settings.previewOwnerMove()).rejects.toMatchObject({kind:'unsupported'});
});
