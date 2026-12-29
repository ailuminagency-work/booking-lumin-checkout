import {render, cleanup, screen, fireEvent} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import {createRuntimeClient, type BusinessProfileRead} from '@lumin/runtime-client';
import {ConnectedOwnerBookingForm} from './ConnectedOwnerBookingForm';

vi.mock('./PaidSimplePublisher', () => ({PaidSimplePublisher: () => <h1>Existing Booking Form editor</h1>}));

const tenantId = '45454545-4545-4545-8545-454545454545';
const otherTenant = '67676767-6767-4767-8767-676767676767';

afterEach(cleanup);

function profile(tenantId: string, businessType: 'AUTO_DETAILING' | 'HOUSEKEEPING'): BusinessProfileRead {
  return {status: 'initialized', profile: {schemaVersion: 1, tenantId, businessType, templateVersion: 1}};
}

function clientFixture() {
  const client = createRuntimeClient({
    url: 'https://workspace.supabase.co', publishableKey: 'sb_publishable_test', tenantId, bookingApiOrigin: 'https://api.example.test',
  });
  return Object.assign(client, {businessProfile: vi.fn<typeof client.businessProfile>(),
    readDetailingBookingFormWorkspace: vi.fn(async (tenantId: string) => ({
      schemaVersion: 1 as const, tenantId, drafts: [], installations: [], offers: [], nextCursor: null,
    })), readDetailingBookingFormDraftWorkspace: vi.fn(), readDetailingBookingFormDraft: vi.fn(), saveDetailingBookingFormDraft: vi.fn(),
    publishDetailingBookingForm: vi.fn(), readDetailingBookingFormPublication: vi.fn(),
  });
}

const props = {tenantId, role: 'BUSINESS_OWNER', staging: true, catalogLoading: false, services: []};

it('routes only a verified active Auto Detailing profile to the Detailing editor', async () => {
  const client = clientFixture();
  client.businessProfile.mockResolvedValue(profile(tenantId, 'AUTO_DETAILING'));
  render(<ConnectedOwnerBookingForm client={client} {...props} />);
  expect(await screen.findByRole('heading', {name: 'Auto Detailing'})).toBeVisible();
  expect(await screen.findByText(/No scheduled Detailing service/)).toBeVisible();
  expect(client.readDetailingBookingFormWorkspace).toHaveBeenCalledWith(tenantId, expect.any(AbortSignal));
  expect(screen.queryByRole('heading', {name: 'Existing Booking Form editor'})).toBeNull();
});

it('routes Housekeeping to the existing editor without reading a Detailing workspace', async () => {
  const client = clientFixture();
  client.businessProfile.mockResolvedValue(profile(tenantId, 'HOUSEKEEPING'));
  render(<ConnectedOwnerBookingForm client={client} {...props} />);
  expect(await screen.findByRole('heading', {name: 'Existing Booking Form editor'})).toBeVisible();
  expect(client.readDetailingBookingFormWorkspace).not.toHaveBeenCalled();
});

it('keeps controls unavailable until the current business type can be verified', async () => {
  const client = clientFixture();
  client.businessProfile.mockRejectedValueOnce(new Error('private diagnostic')).mockResolvedValueOnce(profile(tenantId, 'AUTO_DETAILING'));
  render(<ConnectedOwnerBookingForm client={client} {...props} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('The active business type could not be verified.');
  expect(screen.queryByRole('heading', {name: 'Existing Booking Form editor'})).toBeNull();
  expect(client.readDetailingBookingFormWorkspace).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', {name: 'Check business type again'}));
  expect(await screen.findByRole('heading', {name: 'Auto Detailing'})).toBeVisible();
});

it('does not choose the Detailing editor for a stale profile from the previous tenant', async () => {
  const client = clientFixture();
  let release!: (profile: BusinessProfileRead) => void;
  client.businessProfile.mockImplementationOnce(() => new Promise(resolve => {release = resolve;}))
    .mockResolvedValueOnce(profile(otherTenant, 'HOUSEKEEPING'));
  const view = render(<ConnectedOwnerBookingForm client={client} {...props} />);
  view.rerender(<ConnectedOwnerBookingForm client={client} {...props} tenantId={otherTenant} />);
  expect(await screen.findByRole('heading', {name: 'Existing Booking Form editor'})).toBeVisible();
  release(profile(tenantId, 'AUTO_DETAILING'));
  expect(screen.queryByRole('heading', {name: 'Auto Detailing'})).toBeNull();
  expect(client.readDetailingBookingFormWorkspace).not.toHaveBeenCalled();
});
