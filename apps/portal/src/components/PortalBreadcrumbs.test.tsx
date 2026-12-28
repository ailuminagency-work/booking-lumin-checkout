import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PortalShell } from './Layout';
import { PortalRoutes } from './PortalRoutes';

afterEach(cleanup);
function open(path: string, destinations: string[] = []) {
  render(<MemoryRouter initialEntries={[path]}>
    <PortalShell mode="connected" tenantName="Test" connectedDestinations={destinations}>
      <PortalRoutes mode="connected" bookings={<h1>All bookings</h1>} bookingDetail={<h1>Booking record</h1>} />
    </PortalShell>
  </MemoryRouter>);
}
const breadcrumb = () => screen.getByRole('navigation', { name: 'Breadcrumb' });

it('keeps one readable name per link, a single plain current label and a continuous entrance order', async () => {
  open('/bookings/record-42/?highlight=secret');
  const nav = breadcrumb();
  expect(nav.querySelectorAll(':scope > ol > li')).toHaveLength(3);
  const links = within(nav).getAllByRole('link');
  expect(links.map(a => a.getAttribute('href'))).toEqual(['/', '/bookings']);
  expect(links[0]).toHaveAccessibleName('Home');
  expect(links[1]).toHaveAccessibleName('Bookings');
  expect(nav.querySelectorAll('.bc1-sep[aria-hidden=true] svg')).toHaveLength(2);
  expect(nav.querySelectorAll('.bc1-label[aria-hidden=true] .bc1-char')).toHaveLength(12);
  expect(nav.querySelectorAll('[aria-current]')).toHaveLength(1);
  expect(nav.querySelector('li:last-child > span[aria-current=page]')).toHaveTextContent('Booking details');
  expect(nav).not.toHaveTextContent(/record-42|secret/);
  const pieces = nav.querySelectorAll<HTMLElement>('.bc1-char,.bc1-sep,.bc1-current');
  pieces.forEach((element,i) => expect(element.style.getPropertyValue('--e')).toBe(String(i)));
  await waitFor(() => expect(nav).toHaveClass('bc1-play'));
});

it('replays on a page switch and navigates back immediately without rolling the new current page', async () => {
  open('/');
  await waitFor(() => expect(breadcrumb()).toHaveClass('bc1-play'));
  const rail = within(screen.getByRole('navigation', { name: 'Portal sections' }));
  fireEvent.click(rail.getByRole('link', { name: 'Bookings' }));
  expect(screen.getByRole('heading', { name: 'All bookings' })).toBeVisible();
  await waitFor(() => expect(breadcrumb()).toHaveClass('bc1-play'));
  const home = within(breadcrumb()).getByRole('link', { name: 'Home' });
  fireEvent.mouseDown(home);
  expect(home).toHaveAttribute('data-bc1-locked');
  fireEvent.click(home);
  expect(within(breadcrumb()).queryByRole('link')).toBeNull();
  expect(breadcrumb().querySelector('[aria-current=page]')).toHaveTextContent('Home');
  expect(breadcrumb().querySelector('.bc1-leaving[aria-hidden=true]')).toBeTruthy();
  await waitFor(() => expect(breadcrumb()).toHaveClass('bc1-back'));
  await waitFor(() => expect(breadcrumb().querySelector('.bc1-leaving')).toBeNull());
});

it.each([
  ['/services/sample/edit', 'Edit service', ['/', '/services', '/services/sample']],
  ['/services/resources/sample', 'Resource details', ['/', '/services', '/services/resources']],
  ['/settings/domains', 'Website', ['/', '/settings']],
  ['/calendar/availability', 'Availability', ['/', '/calendar']],
  ['/bookings/legacy', 'Earlier bookings', ['/', '/bookings']],
] as const)('uses real ancestor destinations on %s', (path, label, parents) => {
  open(path, ['/services/resources', '/calendar', '/calendar/availability']);
  expect(within(breadcrumb()).getAllByRole('link').map(a => a.getAttribute('href'))).toEqual(parents);
  expect(breadcrumb().querySelector('[aria-current=page]')).toHaveTextContent(label);
});

it('never exposes a disabled parent', () => {
  open('/customers/record-42');
  expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
});
