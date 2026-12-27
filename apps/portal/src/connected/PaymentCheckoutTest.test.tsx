import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PortalProvider } from '../components/PortalProvider';
import { createStore, demoContext } from '../data/mockTenant';
import { defaultJourneyFor, saveJourney } from '../demo-onboarding/demoJourney';
import { PaymentCheckoutTest } from './PaymentCheckoutTest';

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const network = vi.fn();
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('fetch', network);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  expect(network).not.toHaveBeenCalled();
});

async function demo(store = createStore()) {
  render(<PortalProvider store={store}><PaymentCheckoutTest demo onClose={vi.fn()} /></PortalProvider>);
  await screen.findByLabelText('Service');
}

async function run(scenario = 'default') {
  const store = createStore();
  const revision = store.getVersion();
  const write = vi.spyOn(Storage.prototype, 'setItem');
  await demo(store);
  change('Checkout scenario', scenario);
  click('Run test');
  expect(screen.getByRole('heading', { name: 'Standard Consultation' })).toBeVisible();
  click('Continue');
  return () => {
    expect(store.getVersion()).toBe(revision);
    expect(write).not.toHaveBeenCalled();
  };
}

function reachPayment() {
  click('10:00 AM');
  click('Continue');
  click('Continue');
  click('Simulate hold');
  click('Continue');
  expect(screen.getByText('Enter your full name.')).toBeVisible();
  change('Full name', 'Test Visitor');
  change('Email address', 'visitor@example.test');
  click('Continue');
  click('Continue');
  expect(screen.getByText('No payment details are collected.')).toBeVisible();
  expect(screen.queryByRole('textbox')).toBeNull();
}

it('uses the glass booking form, validates details and lets a fresh simulation start without creating records', async () => {
  const untouched = await run();
  expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  reachPayment();
  click('Simulate payment');
  expect(screen.getByText('Simulation complete')).toBeVisible();
  expect(screen.getByText('Example only. No booking, payment or notification was created.')).toBeVisible();
  expect(screen.queryByRole('link')).toBeNull();
  click('Start over');
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');
  untouched();
});

it('shows a declined simulation and only retries a known simulated failure', async () => {
  const untouched = await run('declined');
  reachPayment();
  expect(screen.getByRole('alert')).toHaveTextContent('No booking was confirmed');
  expect(screen.queryByText('Simulation complete')).toBeNull();
  click('Retry test payment');
  expect(screen.getByText('Simulation complete')).toBeVisible();
  untouched();
});

it('blocks an unknown outcome without a confirmation or retry', async () => {
  const untouched = await run('pending');
  reachPayment();
  click('Simulate payment');
  expect(screen.getByRole('alert')).toHaveTextContent('The booking is unconfirmed');
  expect(screen.getByRole('alert')).toHaveFocus();
  expect(screen.getByText('Unknown')).toBeVisible();
  expect(screen.getByText('Blocked')).toBeVisible();
  expect(screen.queryByText('Example confirmation')).toBeNull();
  expect(screen.queryByRole('button', { name: /retry|start over|simulate payment/i })).toBeNull();
  untouched();
});

it('invalidates an expired selection and requires a time before continuing', async () => {
  const untouched = await run('expired');
  click('10:00 AM');
  click('Continue');
  click('Continue');
  expect(screen.getByRole('alert')).toHaveTextContent('hold expired');
  click('Choose another time');
  expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  untouched();
});

it('blocks unavailable sample times', async () => {
  const untouched = await run('no-availability');
  expect(screen.getByText(/No appointments available/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  untouched();
});

it('previews a single-card saved draft and respects hidden options during the field simulation', async () => {
  const store = createStore();
  const service = store.services.find(s => s.name === 'Premium Detail Package' && s.tenantId === demoContext.tenantId)!;
  expect(saveJourney({ ...defaultJourneyFor(service)!, arrangement: { layout: 'single', hideAddons: true } })).toBe(true);
  const write = vi.spyOn(Storage.prototype, 'setItem');
  await demo(store);
  change('Service', service.id);
  expect(screen.getByText('Saved demo draft')).toBeVisible();
  click('Preview journey layout');
  expect(screen.getByRole('button', { name: 'Back to test setup' })).toHaveFocus();
  const preview = within(screen.getByRole('region', { name: 'Customer form preview' }));
  expect(preview.getByLabelText('Vehicle size')).toBeVisible();
  expect(preview.queryByLabelText('Ceramic top coat')).toBeNull();
  click('Back to test setup');
  click('Run test');
  click('Continue');
  expect(screen.getByText('Choose an option to continue.')).toBeVisible();
  change('Vehicle size', 'c-compact');
  click('Continue');
  expect(screen.getByRole('group', { name: 'Sample appointment times' })).toBeVisible();
  expect(screen.queryByText('Add-ons')).toBeNull();
  expect(write).not.toHaveBeenCalled();
});

it('keeps saved labels, suppresses unsupported totals, and resets all answers on a service change', async () => {
  const store = createStore();
  const own = store.services.filter(s => s.tenantId === demoContext.tenantId);
  const detail = own.find(s => s.name === 'Premium Detail Package')!;
  const simple = own.find(s => s.name === 'Standard Consultation')!;
  const draft = defaultJourneyFor(detail)!;
  expect(saveJourney({ ...draft, steps: draft.steps.map(s =>
    s.kind === 'catalog' ? { ...s, label: 'Choose a vehicle size' } : s) })).toBe(true);
  await demo(store);
  change('Service', detail.id);
  click('Run test');
  change('Choose a vehicle size', 'c-suv');
  click('Continue');
  expect(screen.getByRole('checkbox', { name: /Ceramic top coat/ })).toBeVisible();
  expect(screen.queryByText('Preview subtotal')).toBeNull();
  change('Service', simple.id);
  change('Service', detail.id);
  click('Run test');
  expect(screen.getByLabelText('Choose a vehicle size')).toHaveValue('');
});

it('never substitutes appointment fields for cart items or rentals and scopes the service list', async () => {
  const store = createStore();
  const own = store.services.filter(s => s.tenantId === demoContext.tenantId && s.active);
  await demo(store);
  expect(within(screen.getByLabelText('Service')).getAllByRole('option')).toHaveLength(own.length);
  for (const service of own.filter(s => s.archetype === 'cart' || s.archetype === 'rental')) {
    change('Service', service.id);
    expect(screen.queryByRole('button', { name: 'Run test' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Preview journey layout' })).toBeEnabled();
  }
});

it('blocks an obsolete saved journey and leaves the draft intact', async () => {
  const store = createStore();
  const service = store.services.find(s => s.name === 'Standard Consultation' && s.tenantId === demoContext.tenantId)!;
  const draft = defaultJourneyFor(service)!;
  expect(saveJourney({ ...draft, steps: draft.steps.filter(s => s.kind !== 'payment') })).toBe(true);
  const write = vi.spyOn(Storage.prototype, 'setItem');
  await demo(store);
  expect(screen.getByRole('alert')).toHaveTextContent('Check the service');
  expect(screen.queryByRole('button', { name: 'Run test' })).toBeNull();
  expect(write).not.toHaveBeenCalled();
});

it('handles an empty active catalog without inventing a sample service', async () => {
  const store = createStore();
  store.services = store.services.filter(s => s.tenantId !== demoContext.tenantId);
  await demo(store);
  expect(screen.getByLabelText('Service')).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Run test' })).toBeNull();
});

it('keeps connected access gated and links only to existing readback and Booking Form when allowed', () => {
  const close = vi.fn();
  const read = vi.spyOn(Storage.prototype, 'getItem');
  const { rerender } = render(<MemoryRouter><PaymentCheckoutTest demo={false} onClose={close} /></MemoryRouter>);
  expect(screen.getByText('Provider test unavailable')).toBeVisible();
  expect(screen.queryByRole('link')).toBeNull();
  rerender(<MemoryRouter><PaymentCheckoutTest demo={false} onClose={close} canPreviewBookingForm canReadRecords /></MemoryRouter>);
  expect(screen.getByRole('link', { name: 'Open Booking Form' })).toHaveAttribute('href', '/embed');
  const records = screen.getByRole('link', { name: 'Check existing transactions' });
  expect(records).toHaveAttribute('href', '/payments?tab=transactions');
  expect(screen.queryByLabelText('Service')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Run test' })).toBeNull();
  fireEvent.click(records);
  expect(close).toHaveBeenCalledOnce();
  expect(read).not.toHaveBeenCalled();
});
