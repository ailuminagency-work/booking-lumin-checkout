import {act, cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import type {DetailingDraft, DetailingFulfillmentPublicationReceipt, SaveDetailingDraft} from '@lumin/contracts';
import {DetailingBookingFormError} from '@lumin/runtime-client';
import {ConnectedDetailingBookingForm, type DetailingBookingFormClient} from './ConnectedDetailingBookingForm';
import {RAILWAY_STAGING_CHECKOUT_ORIGIN as checkoutOrigin} from './stagingCheckoutOrigin';

const tenant = '12121212-1212-4212-8212-121212121212';
const secondTenant = '34343434-3434-4434-8434-343434343434';
const serviceId = '56565656-5656-4656-8656-565656565656';
const flowId = '78787878-7878-4878-8878-787878787878';
const installationId = '90909090-9090-4090-8090-909090909090';
const versionId = '10101010-1010-4010-8010-101010101010';
const accentColor = '#2563eb' as const;
const offer = {serviceId, name: 'Premium Vehicle Detail', locations: [
  {id: 'driveway', label: 'At your home'}, {id: 'studio', label: 'At our business'},
]};
const stored: DetailingDraft = {schemaVersion: 1, businessType: 'AUTO_DETAILING', flowId, revision: 1,
  serviceId, name: 'Published appointments', presentation: {accentColor, layout: 'stacked'}};
const receipt: DetailingFulfillmentPublicationReceipt = {flowId, draftRevision: 1, publication: {
  versionId, installationId, renderSchemaVersion: 7, hostedPath: '/checkout/detailing/flow/' + installationId,
}};
const installation = {flowId, versionId, installationId, draftRevision: 1, allowedOrigins: [checkoutOrigin]};
const failure = () => Object.assign(new DetailingBookingFormError('UNVERIFIED', 'unverified'), {message: 'internal sensitive trace'});

afterEach(cleanup);

function fixture(options: {draft?: DetailingDraft; offers?: (typeof offer)[]; active?: typeof installation} = {}) {
  const state = {draft: options.draft, active: options.active, auth: 0};
  const client = {
    authContextRevision: () => state.auth,
    readDetailingBookingFormWorkspace: vi.fn<DetailingBookingFormClient['readDetailingBookingFormWorkspace']>(async tenantId => ({
      schemaVersion: 1 as const, tenantId, offers: options.offers ?? [offer],
      drafts: state.draft ? [state.draft] : [], installations: state.active ? [state.active] : [], nextCursor: null,
    })),
    readDetailingBookingFormDraftWorkspace: vi.fn<DetailingBookingFormClient['readDetailingBookingFormDraftWorkspace']>(async tenantId => ({
      schemaVersion: 1, tenantId, offers: [], drafts: state.draft ? [state.draft] : [],
      installations: state.active ? [state.active] : [], nextCursor: null,
    })),
    readDetailingBookingFormDraft: vi.fn(async () => {
      if (!state.draft) throw new DetailingBookingFormError('NOT_AVAILABLE', 'rejected');
      return state.draft;
    }),
    saveDetailingBookingFormDraft: vi.fn(async (_tenant: string, flow: string, body: SaveDetailingDraft) => {
      state.draft = {schemaVersion: 1, businessType: 'AUTO_DETAILING', flowId: flow,
        revision: body.expectedRevision + 1, serviceId: body.serviceId, name: body.name, presentation: body.presentation};
      return state.draft;
    }),
    publishDetailingBookingForm: vi.fn<DetailingBookingFormClient['publishDetailingBookingForm']>(async (_tenant, flow, body) => {
      state.active = {...installation, flowId: flow, draftRevision: body.expectedDraftRevision, allowedOrigins: body.allowedOrigins};
      return {...receipt, flowId: flow, draftRevision: body.expectedDraftRevision};
    }),
    readDetailingBookingFormPublication: vi.fn<DetailingBookingFormClient['readDetailingBookingFormPublication']>(async () =>
      state.active ? {...receipt, flowId: state.active.flowId, draftRevision: state.active.draftRevision} : null),
  } satisfies DetailingBookingFormClient;
  return {client, state};
}

function button(name: string) { return screen.getByRole('button', {name}); }
function click(name: string) { fireEvent.click(button(name)); }
function tab(name: string) { fireEvent.click(screen.getByRole('tab', {name})); }
function change(name: string, value: string) { fireEvent.change(screen.getByLabelText(name), {target: {value}}); }
async function open(client: DetailingBookingFormClient) {
  const view = render(<ConnectedDetailingBookingForm client={client} tenantId={tenant} checkoutOrigin={checkoutOrigin} />);
  await screen.findByRole('tab', {name: 'Build'});
  // The workspace initializes its tab focus after the asynchronous catalog mounts.
  await act(async () => {});
  return view;
}
function review() {
  tab('Publish');
  expect(button('Review Detailing publication')).toBeDisabled();
  change('At your home', 'mobile');
  expect(button('Review Detailing publication')).toBeDisabled();
  change('At our business', 'shop');
  click('Review Detailing publication');
}

describe('connected Detailing Booking Form', () => {
  it('previews unsaved density and accent and reads both back after a guarded save', async () => {
    const {client} = fixture({draft: stored});
    const view = await open(client);
    tab('Design');
    fireEvent.click(screen.getByRole('radio', {name: 'Compact'}));
    change('Accent colour', '#0e7490');
    tab('Preview');
    expect(screen.getByText('Unsaved preview')).toBeVisible();
    expect(screen.getByRole('article')).toHaveAttribute('data-layout', 'compact');
    expect(screen.getByRole('article').style.getPropertyValue('--accent')).toBe('#0e7490');
    expect(client.saveDetailingBookingFormDraft).not.toHaveBeenCalled();
    tab('Design');
    click('Save Detailing draft');
    await screen.findByText('Draft revision 2 is saved.');
    expect(client.saveDetailingBookingFormDraft).toHaveBeenCalledWith(tenant, flowId, expect.objectContaining({
      expectedRevision: 1, presentation: {accentColor: '#0e7490', layout: 'compact'},
    }));
    view.unmount();
    await open(client);
    tab('Design');
    expect(screen.getByRole('radio', {name: 'Compact'})).toBeChecked();
    expect(screen.getByLabelText('Accent colour')).toHaveValue('#0e7490');
    expect(button('Save Detailing draft')).toBeDisabled();
  });

  it('walks through mobile and shop requirements without starting a booking or publishing', async () => {
    const {client} = fixture({draft: stored});
    await open(client);
    tab('Preview');
    click('Phone width');
    expect(button('Phone width')).toHaveAttribute('aria-pressed', 'true');
    expect(button('Back')).toBeDisabled();
    click('Customer');
    expect(screen.getByText(/Mobile or Shop choice in Publish/)).toBeVisible();
    tab('Publish');
    change('At your home', 'mobile');
    change('At our business', 'shop');
    tab('Preview');
    expect(screen.getByLabelText('Street address')).toBeDisabled();
    click('Service');
    click('Preview At our business');
    click('Next');
    expect(button('Quote')).toHaveAttribute('aria-current', 'step');
    click('Next');
    expect(screen.getByLabelText('Availability date (UTC)')).toBeDisabled();
    click('Next');
    expect(screen.getByText(/Shop visit/)).toBeVisible();
    expect(screen.queryByLabelText('Street address')).toBeNull();
    click('Payment');
    expect(screen.getByText('Test payment required')).toBeVisible();
    click('Next');
    expect(screen.getByText('Booking receipt')).toBeVisible();
    expect(screen.queryByText('Booking confirmed (test)')).toBeNull();
    click('Restart');
    expect(button('Service')).toHaveAttribute('aria-current', 'step');
    expect(client.saveDetailingBookingFormDraft).not.toHaveBeenCalled();
    expect(client.publishDetailingBookingForm).not.toHaveBeenCalled();
  });

  it('creates and saves a real draft, then reloads the saved design and renders the preview', async () => {
    const {client} = fixture();
    const view = await open(client);
    click('New Detailing form');
    expect(client.saveDetailingBookingFormDraft).not.toHaveBeenCalled();
    change('Form name', 'Weekend appointments');
    change('Scheduled Detailing service', serviceId);
    tab('Design');
    change('Accent colour', '#be123c');
    click('Save Detailing draft');
    await screen.findByText('Draft revision 1 is saved.');
    expect(client.saveDetailingBookingFormDraft).toHaveBeenCalledWith(tenant, expect.stringMatching(/^[0-9a-f-]{36}$/), {
      expectedRevision: 0, serviceId, name: 'Weekend appointments', presentation: {accentColor: '#be123c', layout: 'stacked'},
    });
    view.unmount();
    await open(client);
    expect(screen.getByLabelText('Form name')).toHaveValue('Weekend appointments');
    tab('Design');
    expect(screen.getByLabelText('Accent colour')).toHaveValue('#be123c');
    expect(button('Save Detailing draft')).toBeDisabled();
    tab('Preview');
    expect(screen.getByRole('heading', {name: 'Weekend appointments'})).toBeVisible();
    expect(screen.getByText('At our business', {selector: 'li'})).toBeVisible();
    expect(client.saveDetailingBookingFormDraft).toHaveBeenCalledTimes(1);
    expect(client.publishDetailingBookingForm).not.toHaveBeenCalled();
  });

  it('keeps a saved form bound to its original scheduled service while allowing presentation edits', async () => {
    const otherService = {...offer, serviceId: '32323232-3232-4232-8232-323232323232', name: 'Another scheduled service'};
    const {client} = fixture({draft: stored, offers: [offer, otherService]});
    await open(client);
    expect(screen.getByLabelText('Scheduled Detailing service')).toBeDisabled();
    expect(screen.getByText('Start a new Detailing form to select another service.')).toBeVisible();
    change('Form name', 'New title for the same service');
    click('Save Detailing draft');
    await screen.findByText('Draft revision 2 is saved.');
    expect(client.saveDetailingBookingFormDraft).toHaveBeenCalledWith(tenant, flowId,
      expect.objectContaining({expectedRevision: 1, serviceId}));
  });

  it('requires explicit location review, publishes once, opens the real link and recovers it after reload', async () => {
    const {client} = fixture({draft: stored});
    const view = await open(client);
    review();
    expect(button('Confirm Detailing publication')).toHaveFocus();
    expect(client.publishDetailingBookingForm).not.toHaveBeenCalled();
    click('Confirm Detailing publication');
    await screen.findByText('The published Booking Form link is available in Install & Health.');
    expect(client.publishDetailingBookingForm).toHaveBeenCalledExactlyOnceWith(tenant, flowId, {
      schemaVersion: 2, expectedDraftRevision: 1, allowedOrigins: [checkoutOrigin], fulfillmentPolicy: {
        schemaVersion: 1, locations: [{locationId: 'driveway', mode: 'mobile'}, {locationId: 'studio', mode: 'shop'}],
      },
    });
    tab('Install & Health');
    expect(screen.getByRole('link', {name: 'Open published Detailing Booking Form'}))
      .toHaveAttribute('href', checkoutOrigin + receipt.publication.hostedPath);
    view.unmount();
    await open(client);
    tab('Install & Health');
    expect(screen.queryByRole('link')).toBeNull();
    click('Recover published Detailing link');
    expect(await screen.findByRole('link', {name: 'Open published Detailing Booking Form'}))
      .toHaveAttribute('href', checkoutOrigin + receipt.publication.hostedPath);
    expect(client.readDetailingBookingFormPublication).toHaveBeenCalledOnce();
    expect(client.readDetailingBookingFormDraftWorkspace).toHaveBeenCalledExactlyOnceWith(tenant, flowId);
    expect(client.publishDetailingBookingForm).toHaveBeenCalledTimes(1);
  });

  it('does not expose an unrelated installation or an unapproved checkout origin', async () => {
    const {client} = fixture({draft: stored, active: {...installation, allowedOrigins: ['https://unrelated.example.test']}});
    await open(client);
    tab('Install & Health');
    click('Recover published Detailing link');
    await screen.findByText('A link for this revision and staging Checkout origin has not been verified.');
    expect(client.readDetailingBookingFormDraftWorkspace).toHaveBeenCalledExactlyOnceWith(tenant, flowId);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('prevents a second save after an uncertain result and verifies only the original draft after navigation', async () => {
    const {client, state} = fixture({draft: stored});
    client.saveDetailingBookingFormDraft.mockImplementationOnce(async () => {
      state.draft = {...stored, name: 'Renamed appointments', revision: 2};
      throw failure();
    });
    const view = await open(client);
    change('Form name', 'Renamed appointments');
    click('Save Detailing draft');
    await screen.findByText(/This draft save is unverified/);
    expect(button('New Detailing form')).toBeDisabled();
    expect(document.body).not.toHaveTextContent('internal sensitive trace');
    view.unmount();
    await open(client);
    click('Check saved draft');
    await screen.findByText('Draft revision 2 is saved.');
    expect(client.readDetailingBookingFormDraft).toHaveBeenCalledExactlyOnceWith(tenant, flowId);
    expect(client.saveDetailingBookingFormDraft).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Form name')).toHaveValue('Renamed appointments');
  });

  it('recovers an uncertain publish by matching the current bound receipt without writing again', async () => {
    const {client, state} = fixture({draft: stored});
    client.publishDetailingBookingForm.mockImplementationOnce(async () => {
      state.active = installation;
      throw failure();
    });
    await open(client);
    review();
    click('Confirm Detailing publication');
    await screen.findByText(/This publication is unverified/);
    expect(button('New Detailing form')).toBeDisabled();
    tab('Install & Health');
    click('Recover published Detailing link');
    await screen.findByRole('link', {name: 'Open published Detailing Booking Form'});
    expect(client.publishDetailingBookingForm).toHaveBeenCalledTimes(1);
  });

  it('requires a verified missing new draft and a click before retrying the original save identity', async () => {
    const {client} = fixture();
    client.saveDetailingBookingFormDraft.mockRejectedValueOnce(failure());
    await open(client);
    click('New Detailing form');
    change('Form name', 'Retry identical draft');
    change('Scheduled Detailing service', serviceId);
    click('Save Detailing draft');
    await screen.findByText(/This draft save is unverified/);
    expect(screen.queryByRole('button', {name: 'Retry same draft save'})).toBeNull();
    click('Check saved draft');
    await screen.findByRole('button', {name: 'Retry same draft save'});
    expect(client.saveDetailingBookingFormDraft).toHaveBeenCalledTimes(1);
    expect(button('New Detailing form')).toBeDisabled();
    click('Retry same draft save');
    await screen.findByText('Draft revision 1 is saved.');
    expect(client.saveDetailingBookingFormDraft.mock.calls[1]).toEqual(client.saveDetailingBookingFormDraft.mock.calls[0]);
  });

  it('keeps a conflicting same-revision retry locked until the original save is reconciled', async () => {
    const {client, state} = fixture({draft: stored});
    client.saveDetailingBookingFormDraft.mockRejectedValueOnce(failure()).mockImplementationOnce(async () => {
      state.draft = {...stored, revision: 2, name: 'Exact draft found after conflict'};
      throw new DetailingBookingFormError('CONFLICT', 'rejected');
    });
    await open(client);
    change('Form name', 'Exact draft found after conflict');
    click('Save Detailing draft');
    await screen.findByText(/This draft save is unverified/);
    click('Check saved draft');
    await screen.findByRole('button', {name: 'Retry same draft save'});
    click('Retry same draft save');
    await screen.findByText('The retry did not verify the draft save. Check the saved draft again.');
    expect(button('New Detailing form')).toBeDisabled();
    expect(screen.queryByRole('button', {name: 'Retry same draft save'})).toBeNull();
    click('Check saved draft');
    await screen.findByText('Draft revision 2 is saved.');
    expect(client.saveDetailingBookingFormDraft.mock.calls[1]).toEqual(client.saveDetailingBookingFormDraft.mock.calls[0]);
  });

  it('requires scoped readback and a click before retrying an uncommitted publication unchanged', async () => {
    const {client} = fixture({draft: stored});
    client.publishDetailingBookingForm.mockRejectedValueOnce(failure());
    await open(client);
    review();
    click('Confirm Detailing publication');
    await screen.findByText(/This publication is unverified/);
    tab('Install & Health');
    expect(screen.queryByRole('button', {name: 'Retry same publication'})).toBeNull();
    click('Recover published Detailing link');
    await screen.findByRole('button', {name: 'Retry same publication'});
    expect(client.readDetailingBookingFormDraftWorkspace).toHaveBeenCalledExactlyOnceWith(tenant, flowId);
    expect(client.publishDetailingBookingForm).toHaveBeenCalledTimes(1);
    click('Retry same publication');
    await screen.findByRole('link', {name: 'Open published Detailing Booking Form'});
    expect(client.publishDetailingBookingForm.mock.calls[1]).toEqual(client.publishDetailingBookingForm.mock.calls[0]);
  });

  it('offers the latest saved draft after an intervening edit invalidates a retained publication', async () => {
    const {client, state} = fixture({draft: stored});
    client.publishDetailingBookingForm.mockImplementationOnce(async () => {
      state.draft = {...stored, revision: 2, name: 'Updated after publication review'};
      throw failure();
    });
    await open(client);
    review();
    click('Confirm Detailing publication');
    await screen.findByText(/This publication is unverified/);
    tab('Install & Health');
    click('Recover published Detailing link');
    await screen.findByText(/Reload it to continue without repeating the unverified publication/);
    expect(screen.queryByRole('button', {name: 'Retry same publication'})).toBeNull();
    click('Reload latest saved draft');
    await screen.findByText('Loaded saved draft revision 2. The earlier publication was not verified.');
    expect(client.publishDetailingBookingForm).toHaveBeenCalledTimes(1);
    tab('Build');
    expect(screen.getByLabelText('Form name')).toHaveValue('Updated after publication review');
  });

  it('loads additional scheduled forms and recovers a selected later-page publication by exact flow', async () => {
    const {client} = fixture({draft: stored, active: installation});
    const pageOne = {schemaVersion: 1 as const, tenantId: tenant, offers: [], drafts: [], installations: [], nextCursor: 'page-two'};
    client.readDetailingBookingFormWorkspace.mockResolvedValueOnce(pageOne);
    await open(client);
    expect(screen.queryByText(/No scheduled Detailing service/)).toBeNull();
    click('Load more scheduled services and forms');
    await screen.findByRole('option', {name: stored.name});
    expect(client.readDetailingBookingFormWorkspace).toHaveBeenLastCalledWith(tenant, undefined, 'page-two');
    change('Saved Detailing form', flowId);
    tab('Install & Health');
    click('Recover published Detailing link');
    expect(await screen.findByRole('link', {name: 'Open published Detailing Booking Form'}))
      .toHaveAttribute('href', checkoutOrigin + receipt.publication.hostedPath);
    expect(client.readDetailingBookingFormDraftWorkspace).toHaveBeenCalledExactlyOnceWith(tenant, flowId);
    expect(client.readDetailingBookingFormWorkspace).toHaveBeenCalledTimes(2);
    expect(client.publishDetailingBookingForm).not.toHaveBeenCalled();
  });

  it('lets the owner explicitly load the authoritative newer draft after an unverified save and intervening edit', async () => {
    const {client, state} = fixture({draft: stored});
    client.saveDetailingBookingFormDraft.mockImplementationOnce(async () => {
      state.draft = {...stored, revision: 3, name: 'Updated elsewhere'};
      throw failure();
    });
    await open(client);
    change('Form name', 'First unverified change');
    click('Save Detailing draft');
    await screen.findByText(/This draft save is unverified/);
    click('Check saved draft');
    await screen.findByText(/A newer saved revision is available/);
    expect(screen.getByLabelText('Form name')).toHaveValue('First unverified change');
    expect(button('Save Detailing draft')).toBeDisabled();
    click('Reload latest saved draft');
    await screen.findByText('Loaded saved draft revision 3. The earlier save was not verified.');
    expect(screen.getByLabelText('Form name')).toHaveValue('Updated elsewhere');
    expect(client.readDetailingBookingFormDraft).toHaveBeenCalledTimes(2);
    expect(client.saveDetailingBookingFormDraft).toHaveBeenCalledTimes(1);
  });

  it('ignores a successful response after the tenant changes', async () => {
    const {client} = fixture({draft: stored});
    let resolve!: (result: DetailingFulfillmentPublicationReceipt) => void;
    client.publishDetailingBookingForm.mockImplementationOnce(() => new Promise(resolveResult => {resolve = resolveResult;}));
    const view = await open(client);
    review();
    click('Confirm Detailing publication');
    view.rerender(<ConnectedDetailingBookingForm client={client} tenantId={secondTenant} checkoutOrigin={checkoutOrigin} />);
    await waitFor(() => expect(client.readDetailingBookingFormWorkspace).toHaveBeenLastCalledWith(secondTenant, expect.any(AbortSignal)));
    await act(async () => resolve(receipt));
    tab('Install & Health');
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByText('The published Booking Form link is available in Install & Health.')).toBeNull();
    expect(client.publishDetailingBookingForm).toHaveBeenCalledTimes(1);
  });
});
