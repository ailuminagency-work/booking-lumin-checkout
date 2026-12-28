import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalShell } from './Layout';

const show = () => render(<MemoryRouter initialEntries={['/services']}>
  <PortalShell mode="connected" tenantName={'A long business name '.repeat(12)}>
    <h1>Services</h1>
  </PortalShell>
</MemoryRouter>);

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

it('starts compact, retains only the pin preference and can return to compact mode', () => {
  localStorage.removeItem('lumin:sidebar:pinned');
  const { unmount } = show();
  const pin = screen.getByRole('button', { name: 'Pin sidebar' });
  expect(pin).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('title', 'Home');
  fireEvent.click(pin);
  expect(localStorage.getItem('lumin:sidebar:pinned')).toBe('1');
  unmount();
  show();
  const restored = screen.getByRole('button', { name: 'Pin sidebar' });
  expect(restored).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(restored);
  expect(localStorage.getItem('lumin:sidebar:pinned')).toBeNull();
});

it('skips to the workspace without changing the current route', () => {
  show();
  expect(fireEvent.click(screen.getByRole('link', { name: 'Skip to content' }))).toBe(false);
  expect(screen.getByRole('main')).toHaveFocus();
  expect(screen.getByRole('link', { name: 'Services' })).toHaveAttribute('aria-current', 'page');
});

it('dismisses an expanded keyboard rail until the pointer leaves', () => {
  show();
  const link = screen.getByRole('link', { name: 'Services' });
  link.focus();
  fireEvent.keyDown(link, { key: 'Escape' });
  expect(screen.getByRole('main')).toHaveFocus();
  const rail = screen.getByRole('banner');
  expect(rail).toHaveAttribute('data-hover-dismissed', 'true');
  fireEvent.pointerLeave(rail);
  expect(rail).toHaveAttribute('data-hover-dismissed', 'false');
});

it('keeps the pin usable when storage is blocked', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw Error('blocked'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error('blocked'); });
  show();
  const pin = screen.getByRole('button', { name: 'Pin sidebar' });
  fireEvent.click(pin);
  expect(pin).toHaveAttribute('aria-pressed', 'true');
});

it('opens the drawer at the active destination and returns focus on Escape', async () => {
  show();
  const menu = screen.getByRole('button', { name: 'Menu' });
  fireEvent.click(menu);
  const services = screen.getByRole('link', { name: 'Services' });
  await waitFor(() => expect(services).toHaveFocus());
  fireEvent.keyDown(services, { key: 'Escape' });
  expect(menu).toHaveFocus();
});
