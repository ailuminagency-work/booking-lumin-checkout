import { expect, it } from 'vitest';
import { base44VisualPreviewPath, portalDestination, stagingPortal } from './base44-staging';

it('preserves approved section links without carrying private state into a new origin', () => {
  for (const path of ['/calendar','/media','/services/resources','/booking-journey','/settings/payments'])
    expect(portalDestination(path+'/')).toBe(stagingPortal+path);
  expect(portalDestination('/resources')).toBe(stagingPortal+'/services/resources');
  expect(portalDestination('/settings/availability')).toBe(stagingPortal+'/calendar/availability');
  expect(portalDestination('/integrations')).toBe(stagingPortal+'/settings/integrations');
  for (const path of ['//untrusted.example','/media?code=a','/booking-journey#private','/bookings/123'])
    expect(portalDestination(path)).toBe(stagingPortal+'/');
});

it('reopens the isolated visual fixture on rotated Base44 owner preview hosts only', () => {
  const host = 'https://3001-6b1e189bff55cdda4a50c128--b-79916c0-2ba4fd807c951ede.imported.base44-preview.app';
  const dev = { DEV: true };
  expect(base44VisualPreviewPath(host, '/', '', '', dev)).toBe('/visual.html');
  expect(base44VisualPreviewPath(host.replace('79916c0', 'abcdef1'), '/', '?__b44_vs=1', '', dev)).toBe('/visual.html');
  for (const origin of [host.replace('3001-', '3000-'), host.replace('6b1e189bff55cdda4a50c128', 'other'), host + '.example.com', stagingPortal, 'http://localhost:3001']) {
    expect(base44VisualPreviewPath(origin, '/', '', '', dev)).toBeNull();
  }
  for (const env of [{ DEV: false }, { DEV: true, VITE_RUNTIME_ENV: 'staging' }, { DEV: true, VITE_RUNTIME_MODE: 'supabase' }, { DEV: true, VITE_FLOW_LOCAL_HARNESS: 'true' }, { DEV: true, VITE_MODE_OWNER_LOCAL_HARNESS: 'true' }]) {
    expect(base44VisualPreviewPath(host, '/', '', '', env)).toBeNull();
  }
  for (const path of ['/visual.html', '/services', '/auth/callback']) {
    expect(base44VisualPreviewPath(host, path, '', '', dev)).toBeNull();
  }
  for (const search of ['?code=private', '?__b44_vs=1&token=private', '?returnTo=/services']) {
    expect(base44VisualPreviewPath(host, '/', search, '', dev)).toBeNull();
  }
  expect(base44VisualPreviewPath(host, '/', '', '#access_token=private', dev)).toBeNull();
});
