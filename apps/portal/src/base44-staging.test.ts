import { expect, it } from 'vitest';
import { portalDestination, stagingPortal } from './base44-staging';

it('preserves approved section links without carrying private state into a new origin', () => {
  for (const path of ['/calendar','/media','/services/resources','/booking-journey','/settings/payments'])
    expect(portalDestination(path+'/')).toBe(stagingPortal+path);
  expect(portalDestination('/resources')).toBe(stagingPortal+'/services/resources');
  expect(portalDestination('/settings/availability')).toBe(stagingPortal+'/calendar/availability');
  expect(portalDestination('/integrations')).toBe(stagingPortal+'/settings/integrations');
  for (const path of ['//untrusted.example','/media?code=a','/booking-journey#private','/bookings/123'])
    expect(portalDestination(path)).toBe(stagingPortal+'/');
});
