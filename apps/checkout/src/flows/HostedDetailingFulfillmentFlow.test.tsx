import {createHash,webcrypto} from 'node:crypto';
import {act, cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import type {DetailingFulfillmentReservationInput} from '@lumin/contracts';
import {HostedDetailingFulfillmentFlow} from './HostedDetailingFulfillmentFlow';
import {installationFragment} from '@lumin/flow-ui/src/v5-codec';
import {defaultAppearance} from '@lumin/flow-ui/src/v5-appearance';

const versionId = '13131313-1313-4313-8313-131313131313';
const serviceId = '14141414-1414-4414-8414-141414141414';
const bookingId = '15151515-1515-4515-8515-151515151515';
const holdId = '16161616-1616-4616-8616-161616161616';
const paymentId = '17171717-1717-4717-8717-171717171717';
const otherInstallation = '18181818-1818-4818-8818-181818181818';
const apiUrl = 'https://api.example.test';
const sessionToken = 'detailing-v2.' + 'A'.repeat(43);
const reference = 'LMN-DETAIL24';
let installationNumber = 0;

function envelop(data: unknown) {
  return Response.json({ok: true, data});
}

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function backingApi(options: {payment?: 'lose-first' | 'wait'; location?: 'denied'; recovery?: 'unavailable'|'unverified-first'; layout?: 'compact'|'stacked'} = {}) {
  const installationId = '19000000-0000-4000-8000-' + String(++installationNumber).padStart(12, '0');
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const expiresAt = new Date(Date.now() + 600000).toISOString();
  const slot = {start: tomorrow + 'T10:00:00.000Z', end: tomorrow + 'T10:45:00.000Z'};
  const bound = {schemaVersion: 2, versionId, installationId, serviceId};
  const money = (amount: number) => ({amount, currency: 'USD'});
  const pricing = {
    lines: [{code: 'base', label: 'Server-priced detailing', amount: money(8500), quantity: 1}],
    subtotal: money(8500), tax: money(0), deposit: money(0), total: money(8500),
  };
  const nonFinancial = {bookingMode: 'unavailable', paymentMode: 'unavailable'};
  const render = {
    versionId, serviceId, renderSchemaVersion: 7, businessType: 'AUTO_DETAILING',
    submissionMode: 'detailing_quote', pricingModel: 'package_subtotal_vehicle_multiplier', ...nonFinancial,
    catalog: {
      name: 'Detailing', description: 'Published description', currency: 'USD', durationMinutes: 45,
      packages: [{id: 'basic', label: 'Basic Detail', amount: 6000}],
      vehicles: [{id: 'car', label: 'Car', multiplierBp: 10000}],
      addons: [{id: 'wax', name: 'Wax', amount: 1000}],
      locations: [{id: 'driveway', label: 'At your home', amount: 1500}, {id: 'workshop', label: 'At our business', amount: 0}],
    },
    publication: {name: 'Published Detailing', presentation: {accentColor: '#2563eb', layout: options.layout ?? 'stacked'}, draftRevision: 1},
  };
  const hold = {...bound, bookingId, holdId, status: 'active', expiresAt, slot};
  const requests: DetailingFulfillmentReservationInput[] = [];
  const payments: unknown[] = [];
  const recoveryCalls: {method:string; authorization:string|null; body:unknown}[] = [];
  let recoveryReads = 0;
  let finishPayment: (() => void) | undefined;

  const fetcher = vi.fn(async (target: string | URL, init?: RequestInit) => {
    const url = new URL(target);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const key = url.pathname.split('/').at(-1);
    const locationId = url.searchParams.get('locationId');
    switch (key) {
      case 'sessions':
        return envelop({schemaVersion: 2, installationId: url.pathname.split('/').at(-2),
          sessionToken, expiresAt, render: {...render, publication: {...render.publication,
            name: url.pathname.includes(otherInstallation) ? 'Other published Detailing' : render.publication.name}}});
      case 'location': {
        if (options.location === 'denied') return Response.json({ok: false, code: 'FORBIDDEN'}, {status: 403});
        const mobile = locationId === 'driveway';
        return envelop({...bound, expiresAt, locationId, addressRequired: mobile, mode: mobile ? 'mobile' : 'shop'});
      }
      case 'quote':
        return envelop({...bound, ...nonFinancial, selection: body, pricing, expiresAt, pricingModel: render.pricingModel});
      case 'availability':
        return envelop({...bound, expiresAt, locationId, durationMinutes: 45, timezone: 'UTC', slots: [{...slot, remainingCapacity: 1}]});
      case 'request':
        requests.push(body);
        return envelop({...bound, bookingId, reference, selection: body.selection, pricing, slot, state: 'draft', confirmed: false, paymentMode: 'unavailable'});
      case 'hold':
        return envelop(hold);
      case 'payment-readiness':
        return envelop({...hold, bookingState: 'draft', testPaymentEligible: true, provider: 'staging_mock', simulated: true, total: pricing.total});
      case 'payment-recovery': {
        recoveryCalls.push({method: init!.method!, authorization: new Headers(init?.headers).get('authorization'), body});
        if (init?.method === 'POST') {
          if (options.recovery === 'unavailable') return Response.json({ok:false, code:'UNSUPPORTED_CONFIG'}, {status:422});
          return envelop({...bound, sessionExpiresAt:expiresAt, expiresAt:new Date(Date.parse(expiresAt)+1_800_000).toISOString()});
        }
        recoveryReads++;
        if (!payments.length || (options.recovery === 'unverified-first' && recoveryReads === 1)) {
          return envelop({schemaVersion:2, status:'unverified'});
        }
        return envelop({...bound, status:'confirmed', simulated:true, reference, total:pricing.total, slot});
      }
      case 'mock-payment': {
        payments.push(body);
        if (options.payment === 'lose-first' && payments.length === 1) throw new TypeError('Controlled response loss');
        const reply = envelop({...bound, bookingId, holdId, paymentId, reference, slot, state: 'confirmed',
          replayed: payments.length > 1, provider: 'staging_mock', simulated: true, realPayment: false,
          productionMoney: false, total: pricing.total});
        if (options.payment === 'wait') return new Promise<Response>(resolve => {finishPayment = () => resolve(reply);});
        return reply;
      }
      default:
        throw new Error('Unexpected transport call: ' + String(key));
    }
  });
  return {installationId, fetcher, requests, payments, recoveryCalls, slot, tomorrow, finishPayment: () => finishPayment?.()};
}

function click(name: string) {
  fireEvent.click(screen.getByRole('button', {name}));
}

function change(label: string | RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), {target: {value}});
}

function fillAddress() {
  change('Street address', ' 10 Example Road ');
  change('City', 'Vancouver');
  change('Two-letter country code', 'ca');
}

async function open(api: ReturnType<typeof backingApi>, locationId = 'driveway', hash = '') {
  vi.stubGlobal('location', {protocol: 'https:',hash});
  vi.stubGlobal('fetch', api.fetcher);
  vi.stubGlobal('crypto', webcrypto);
  const view = render(<HostedDetailingFulfillmentFlow installationId={api.installationId} apiUrl={apiUrl} />);
  await screen.findByRole('heading', {name: 'Published Detailing'});
  change('Detail package', 'basic');
  change('Vehicle type', 'car');
  change('Service location', locationId);
  fireEvent.click(screen.getByRole('checkbox', {name: 'Wax'}));
  click('Get server quote');
  return view;
}

it.each(['compact', 'stacked'] as const)('applies the published %s card layout and accent', async layout => {
  await open(backingApi({layout}));
  await screen.findByRole('heading', {name: 'Server quote'});
  const card = screen.getByRole('main');
  expect(card).toHaveAttribute('data-layout', layout);
  expect(card.style.getPropertyValue('--accent')).toBe('#2563eb');
});

async function completeChoices(api: ReturnType<typeof backingApi>) {
  await screen.findByRole('heading', {name: 'Server quote'});
  change('Availability date (UTC)', api.tomorrow);
  click('Check availability');
  await screen.findByLabelText(/Available time/);
  change(/Available time/, api.slot.start);
  change('Your name', 'Staging Customer');
  change('Email', 'customer@example.test');
}

async function readyForPayment(api: ReturnType<typeof backingApi>) {
  await open(api);
  await completeChoices(api);
  fillAddress();
  click('Review request');
  click('Send unconfirmed request');
  await screen.findByRole('heading', {name: 'Request saved, unconfirmed'});
  click('Reserve requested time');
  await screen.findByText(/Time temporarily reserved until/);
  click('Check test payment availability');
  await screen.findByRole('button', {name: 'Complete test payment'});
}

it('requires the server-authoritative Mobile address, then reports the actual test receipt', async () => {
  const api = backingApi();
  await open(api);
  await completeChoices(api);
  expect(screen.getByLabelText('Street address')).toBeRequired();
  expect(screen.getByRole('button', {name: 'Review request'})).toBeDisabled();
  expect(api.requests).toHaveLength(0);
  fillAddress();
  click('Review request');
  expect(screen.getByRole('region', {name: 'Review request'})).toHaveTextContent('$85.00');
  click('Send unconfirmed request');
  await screen.findByRole('heading', {name: 'Request saved, unconfirmed'});
  expect(api.requests).toHaveLength(1);
  expect(api.requests[0]).toMatchObject({
    schemaVersion: 2,
    selection: {packageId: 'basic', vehicleId: 'car', addonIds: ['wax'], locationId: 'driveway'},
    requestedStart: api.slot.start,
    address: {line1: '10 Example Road', city: 'Vancouver', country: 'CA'},
  });
  expect(screen.queryByRole('button', {name: 'Complete test payment'})).toBeNull();
  click('Reserve requested time');
  await screen.findByText(/Time temporarily reserved until/);
  click('Check test payment availability');
  await screen.findByRole('button', {name: 'Complete test payment'});
  expect(api.payments).toHaveLength(0);
  click('Complete test payment');
  const confirmation = await screen.findByRole('region', {name: 'Verified test confirmation'});
  expect(confirmation).toHaveTextContent(reference);
  expect(confirmation).toHaveTextContent('$85.00');
  expect(confirmation).toHaveTextContent('No real payment was taken.');
  expect(document.body.textContent).not.toContain(sessionToken);
  expect(document.body.textContent).not.toContain('10 Example Road');
  expect(api.payments).toHaveLength(1);
});

it('applies a V5 frame without changing the verified quote, address, hold or payment sequence', async () => {
  const api=backingApi();
  await open(api,'driveway',installationFragment({...defaultAppearance,theme:'minimal',calendar:'month'}));
  await screen.findByRole('heading',{name:'Server quote'});
  const frame=document.querySelector('.v5-appearance');
  expect(frame).toHaveAttribute('data-theme','minimal');
  expect(frame?.querySelector('[data-view="month"]')).toBeTruthy();
  expect(screen.getByRole('region',{name:'Server quote'})).toHaveTextContent('$85.00');
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(api.requests).toHaveLength(0);
  await completeChoices(api);
  expect(screen.getByRole('button',{name:'Review request'})).toBeDisabled();
  fillAddress();
  click('Review request');click('Send unconfirmed request');
  await screen.findByRole('heading',{name:'Request saved, unconfirmed'});
  expect(api.requests).toHaveLength(1);
  expect(api.payments).toHaveLength(0);
  expect(screen.queryByText('Booking confirmed (test)')).toBeNull();
  click('Reserve requested time');
  await screen.findByText(/Time temporarily reserved until/);
  expect(frame?.querySelector('[data-v5="checkout"] > [data-v5="summary"]')).toHaveTextContent('$85.00');
  expect(frame?.querySelector('[data-v5="checkout"] > [data-v5="payment"]')).toHaveTextContent('Check test payment availability');
  click('Check test payment availability');
  await screen.findByRole('button',{name:'Complete test payment'});
  click('Complete test payment');
  const confirmed=await screen.findByRole('region',{name:'Verified test confirmation'});
  expect(confirmed).toHaveTextContent(reference);
  expect(confirmed).toHaveTextContent('$85.00');
  expect(api.payments).toHaveLength(1);
  expect(api.fetcher.mock.calls.every(([url])=>!String(url).includes('bl5-'))).toBe(true);
});

it('resets Mobile address and sends no address for an authoritative Shop selection', async () => {
  const api = backingApi();
  await open(api);
  await screen.findByLabelText('Street address');
  fillAddress();
  change('Service location', 'workshop');
  click('Get server quote');
  await completeChoices(api);
  expect(screen.queryByLabelText('Street address')).toBeNull();
  click('Review request');
  expect(screen.getByRole('region', {name: 'Review request'})).not.toHaveTextContent('10 Example Road');
  click('Send unconfirmed request');
  await waitFor(() => expect(api.requests).toHaveLength(1));
  expect(api.requests[0]).not.toHaveProperty('address');
  expect(api.requests[0]?.selection.locationId).toBe('workshop');
});

it('does not use a label or make a quote if the server location policy is unavailable', async () => {
  const api = backingApi({location: 'denied'});
  await open(api);
  await screen.findByRole('alert');
  expect(screen.queryByLabelText('Street address')).toBeNull();
  expect(screen.queryByRole('button', {name: 'Review request'})).toBeNull();
  expect(api.fetcher.mock.calls.map(([url]) => new URL(url).pathname.split('/').at(-1))).toEqual(['sessions', 'location']);
});

it('requires an explicit identical retry after uncertainty and never opens a new payment', async () => {
  const api = backingApi({payment: 'lose-first'});
  await readyForPayment(api);
  click('Complete test payment');
  await screen.findByRole('heading', {name: 'Test payment result unverified'});
  expect(screen.queryByRole('heading', {name: 'Booking confirmed (test)'})).toBeNull();
  expect(screen.queryByRole('button', {name: 'Complete test payment'})).toBeNull();
  expect(api.payments).toHaveLength(1);
  expect(JSON.parse(Object.values(sessionStorage)[0]!).recoveryToken).toMatch(/^dvr_/);
  click('Retry this same test payment');
  await screen.findByRole('heading', {name: 'Booking confirmed (test)'});
  expect(api.payments).toHaveLength(2);
  expect(api.payments[0]).toEqual(api.payments[1]);
  expect(api.requests).toHaveLength(1);
  expect(sessionStorage).toHaveLength(0);
});

it('stops the payment before a write when the tab cannot retain the pending marker', async () => {
  const api = backingApi();
  await readyForPayment(api);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {throw new Error('Storage disabled');});
  click('Complete test payment');
  await screen.findByText(/No payment was submitted by this action/);
  expect(api.payments).toHaveLength(0);
});

it('discards a late payment response across links and closes the original after remount', async () => {
  const api = backingApi({payment: 'wait'});
  await readyForPayment(api);
  click('Complete test payment');
  expect(await screen.findByRole('button', {name: 'Retry this same test payment'})).toBeDisabled();
  expect(api.payments).toHaveLength(1);
  cleanup();
  const next = render(<HostedDetailingFulfillmentFlow installationId={otherInstallation} apiUrl={apiUrl} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('An earlier request or test payment needs verification.');
  await act(async () => api.finishPayment());
  expect(screen.queryByRole('heading', {name: 'Booking confirmed (test)'})).toBeNull();
  next.rerender(<HostedDetailingFulfillmentFlow installationId={api.installationId} apiUrl={apiUrl} />);
  expect(screen.getByRole('alert')).toHaveTextContent('A previous test payment in this tab needs verification.');
  expect(screen.queryByRole('button', {name: 'Complete test payment'})).toBeNull();
  click('Check test payment result');
  await screen.findByRole('heading', {name: 'Booking confirmed (test)'});
  expect(api.payments).toHaveLength(1);
});

it('reopens only the read route after reload and original session expiry, then verifies the same confirmed booking', async () => {
  const api = backingApi({payment:'lose-first', recovery:'unverified-first'});
  await readyForPayment(api);
  click('Complete test payment');
  await screen.findByRole('heading', {name:'Test payment result unverified'});
  const raw = Object.values(sessionStorage)[0]!;
  const credential = JSON.parse(raw);
  expect(api.recoveryCalls).toEqual([{method:'POST', authorization:'Bearer '+sessionToken,
    body:{recoveryDigest:createHash('sha256').update(credential.recoveryToken).digest('hex')}}]);
  expect(raw).not.toContain(sessionToken);
  expect(raw).not.toContain('Example Road');
  expect(raw).not.toContain('customer');
  vi.spyOn(Date,'now').mockReturnValue(Date.parse(credential.sessionExpiresAt)+1_000);
  cleanup();
  render(<HostedDetailingFulfillmentFlow installationId={api.installationId} apiUrl={apiUrl} />);
  expect(screen.queryByRole('button',{name:'Complete test payment'})).toBeNull();
  click('Check test payment result');
  await screen.findByText('The test payment is still unverified. Keep this booking and check again.');
  expect(sessionStorage).toHaveLength(1);
  click('Check test payment result');
  await screen.findByRole('heading', {name:'Booking confirmed (test)'});
  expect(screen.getByText(reference)).toBeVisible();
  expect(api.payments).toHaveLength(1);
  expect(api.fetcher.mock.calls.filter(([endpoint])=>String(endpoint).endsWith('/sessions'))).toHaveLength(1);
  expect(api.recoveryCalls.slice(1)).toEqual(Array.from({length:2},()=>
    ({method:'GET', authorization:'Bearer '+credential.recoveryToken, body:undefined})));
  expect(sessionStorage).toHaveLength(0);
});

it('does not submit a test payment if the server cannot prepare the recovery claim', async () => {
  const api = backingApi({recovery:'unavailable'});
  await readyForPayment(api);
  click('Complete test payment');
  await screen.findByText('Test payment recovery could not be prepared. No payment was submitted by this action. Try again.');
  expect(api.payments).toHaveLength(0);
  expect(sessionStorage).toHaveLength(0);
});
