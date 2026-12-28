// @vitest-environment-options {"url":"https://site.example.test/"}
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {act, fireEvent} from '@testing-library/react';
import {websiteFixture} from '../../../packages/flow-ui/test/adaptedJourneyFixture';
import {mount} from './journey-embed';

const session = websiteFixture();
const response = (data: unknown = session) => Response.json({ok: true, data});
const target = document.createElement('div');
const shadow = () => target.shadowRoot!;
let dispose: () => void;
async function show(siteId = session.siteId) {
  await act(async () => { dispose = mount(target, siteId); });
}

beforeEach(() => {
  document.body.append(target);
  vi.stubEnv('VITE_WEBSITE_ADAPTATION_STAGING', 'true');
  vi.stubEnv('VITE_RUNTIME_ENV', 'staging');
  vi.stubEnv('VITE_RUNTIME_MODE', 'supabase');
  vi.stubEnv('VITE_FLOW_API_URL', 'https://api.example.test');
  vi.stubEnv('VITE_API_ORIGIN', '');
});
afterEach(() => {
  act(() => dispose?.());
  target.remove();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('uses the SDK for a credential-free read and confines styling and inputs to this host', async () => {
  const transport = vi.fn().mockResolvedValue(response());
  vi.stubGlobal('fetch', transport);
  await show();
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport).toHaveBeenCalledWith('https://api.example.test/api/website-session', expect.objectContaining({
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store',
    body: JSON.stringify({siteId: session.siteId}),
  }));
  expect(shadow().querySelector('style')?.textContent).toContain('.adapted-journey');
  expect(document.querySelector('.adapted-journey')).toBeNull();
  expect(shadow().querySelector('.journey-surface')?.getAttribute('data-version')).toBe(session.versionId);
  expect(shadow().textContent).toContain('Staging preview');
  fireEvent.change(shadow().querySelector('.site-preview select')!, {target: {value: 'PAYMENT_UNKNOWN'}});
  expect(shadow().querySelector('[role=status]')?.textContent).toContain('Do not pay again');
  expect(transport).toHaveBeenCalledTimes(1);
});

it.each([
  ['VITE_WEBSITE_ADAPTATION_STAGING', 'false'],
  ['VITE_RUNTIME_ENV', 'production'],
  ['VITE_RUNTIME_MODE', 'demo'],
  ['VITE_FLOW_API_URL', ''],
  ['VITE_FLOW_API_URL', 'http://api.example.test'],
])('does not send anything when %s is %s', async (key, value) => {
  vi.stubEnv(key!, value!);
  const transport = vi.fn();
  vi.stubGlobal('fetch', transport);
  await show();
  expect(shadow().querySelector('[role=alert]')).toBeTruthy();
  expect(transport).not.toHaveBeenCalled();
});

it.each([
  {...session, profile: {...session.profile, origin: 'https://different.example.test'}},
  {...session, siteId: session.installationId},
  {...session, contract: {...session.contract, runtimeScope: 'charge'}},
  {...session, profile: {...session.profile, radius: -10}},
  {message: 'Internal failure'},
])('fails closed on unverified data and can recover by a fresh read %#', async bad => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response(bad)).mockResolvedValueOnce(response()));
  await show();
  expect(shadow().querySelector('[role=alert]')).toBeTruthy();
  expect(shadow().querySelector('.journey-surface')).toBeNull();
  expect(shadow().textContent).not.toContain('Internal failure');
  await act(async () => { fireEvent.click(shadow().querySelector('button')!); });
  expect(shadow().querySelector('.journey-surface')).toBeTruthy();
});

it('lets a slow preview finish with one read and no booking or payment attempts', async () => {
  vi.useFakeTimers();
  const transport = vi.fn().mockImplementation(() =>
    new Promise<Response>(done => setTimeout(() => done(response()), 53000)));
  vi.stubGlobal('fetch', transport);
  await show();
  await act(async () => { await vi.advanceTimersByTimeAsync(12001); });
  expect(shadow().querySelector('[role=status]')?.textContent).toContain('Still checking');
  expect(shadow().querySelector('.journey-surface')).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(41000); });
  expect(shadow().querySelector('.journey-surface')?.getAttribute('data-version')).toBe(session.versionId);
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport.mock.calls[0]![0]).toBe('https://api.example.test/api/website-session');
});

it('bounds nonresponsive reads and ignores late data after remount', async () => {
  vi.useFakeTimers();
  let resolve!: (r: Response) => void;
  const late = new Promise<Response>(done => { resolve = done; });
  vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(late).mockResolvedValueOnce(response()));
  await show();
  const first = dispose;
  expect(shadow().querySelector('[role=status]')).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(60001); });
  expect(shadow().querySelector('[role=alert]')).toBeTruthy();
  await show();
  await act(async () => {
    first();
    resolve(response({...session, versionId: session.installationId}));
  });
  expect(shadow().querySelector('.journey-surface')?.getAttribute('data-version')).toBe(session.versionId);
  act(() => dispose());
  expect(shadow().childElementCount).toBe(0);
});

it('supports Framer module scripts with an observed binding, disconnect and reconnect', async () => {
  const tag = 'lumin-journey-preview';
  const second = {...session, siteId: session.installationId, versionId: session.siteId};
  const transport = vi.fn().mockResolvedValueOnce(response())
    .mockResolvedValueOnce(response(second)).mockResolvedValueOnce(response(second));
  vi.stubGlobal('fetch', transport);
  vi.resetModules();
  const element = document.createElement(tag);
  element.setAttribute('site-id', session.siteId);
  const version = () => element.shadowRoot?.querySelector('.journey-surface')?.getAttribute('data-version');
  try {
    document.body.append(element);
    await act(async () => { await import('./journey-embed'); });
    expect(customElements.get(tag)).toBeDefined();
    expect(version()).toBe(session.versionId);
    expect(transport).toHaveBeenCalledTimes(1);
    await act(async () => { element.setAttribute('site-id', second.siteId); });
    expect(version()).toBe(second.versionId);
    await act(async () => { element.setAttribute('site-id', second.siteId); });
    expect(transport).toHaveBeenCalledTimes(2);
    await act(async () => { element.remove(); });
    expect(element.shadowRoot?.childElementCount).toBe(0);
    await act(async () => { document.body.append(element); });
    expect(version()).toBe(second.versionId);
    expect(transport).toHaveBeenCalledTimes(3);
    await act(async () => { element.removeAttribute('site-id'); });
    expect(version()).toBeUndefined();
    expect(element.shadowRoot?.querySelector('[role=alert]')).toBeTruthy();
    expect(transport).toHaveBeenCalledTimes(3);
  } finally {
    act(() => element.remove());
  }
});
