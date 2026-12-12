import { OwnerCalendar, InventoryService } from '@lumin/contracts';
import { compileJourney, defaultJourney, WebsiteSession } from '@lumin/workflow';

// Compile the real customer-facing contract, including a location condition.
export function websiteFixture() {
  const id = (n: number) => '58d6090e-9654-4c42-a514-' + String(n).padStart(12, '0');
  const tenantId = id(1), locationId = id(2);
  const service = InventoryService.parse({
    id: id(3), name: 'Sample package', mode: 'CONFIGURABLE_PACKAGE', active: true,
    locationId, description: '', price: 15000, taxRateBp: 0, durationMinutes: 120,
    capacity: 1, categoryId: null, resourceId: id(4), turnaroundMinutes: 0,
    addons: [{id: 'extra', name: 'Extra service', price: 1000}], questions: [],
    detailing: {serviceMode: 'Both', serviceArea: 'North', mobileSurcharge: 300,
      vehicles: [{id: 'small', label: 'Small car', multiplierBp: 10000}]}, rental: null,
  });
  const calendar = OwnerCalendar.parse({
    tenantId, timezone: 'America/Aruba', revision: 1, lastMutationId: id(5), defaults: null,
    date: '2030-06-19', days: 7, now: '2030-06-19T11:00:00Z', events: [], blocks: [],
    inventory: {
      tenantId, businessType: 'AUTO_DETAILING', currency: 'USD', revision: 4,
      lastMutationId: id(6), lastObjectId: service.id, locations: [{id: locationId, name: 'North', active: true}],
      services: [service], categories: [], resources: [{
        id: id(4), name: 'Internal bay', kind: 'bay', active: true, maintenance: false, locationId,
        vehicle: null, mode: 'exclusive', categoryId: null, capacity: 1, turnaroundMinutes: 0,
      }],
    },
    schedules: [
      {scope: 'business', targetId: null, windows: Array.from({length: 7},
        (_, weekday) => ({weekday, startMinute: 480, endMinute: 1080})), special: [], policy: null},
      {scope: 'service', targetId: service.id, windows: [], special: [], policy: {
        leadTimeMinutes: 30, horizonDays: 30, slotIntervalMinutes: 15, capacity: 1,
        prepMinutes: 0, cleanupMinutes: 0, travelMinutes: 0,
      }},
    ],
  });
  return WebsiteSession.parse({
    siteId: id(7), installationId: id(8), versionId: id(9), revision: 2,
    contract: compileJourney(calendar, defaultJourney(service)),
    profile: {
      origin: 'https://site.example.test', platform: 'generic', headingFont: 'Test Head', bodyFont: 'Test Body',
      primary: '#123456', secondary: '#abcdef', text: '#123456', surface: '#ffffff',
      radius: 24, spacing: 16, mobile: 390, tablet: 768, desktop: 1200,
      button: 'pill', input: 'filled', card: 'raised', motion: 'subtle', componentRefs: [],
    },
  });
}
