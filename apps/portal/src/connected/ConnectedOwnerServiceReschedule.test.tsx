import {act, cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {OwnerServiceSlotRescheduleError} from '@lumin/runtime-client';
import type {OwnerServiceSlotRescheduleDiscoveryReceipt, OwnerServiceSlotRescheduleReceipt} from '@lumin/contracts';
import {ConnectedOwnerServiceReschedule, type OwnerServiceRescheduleClient} from './ConnectedOwnerServiceReschedule';

const tenantId = 'dd000000-0000-4000-8000-000000000001';
const bookingId = 'dd000000-0000-4000-8000-000000000002';
const serviceId = 'dd000000-0000-4000-8000-000000000003';
const time = (hours: number) => new Date(Date.now() + hours * 3600000).toISOString();
const currentSlot = {start: time(24), end: time(25)};
const destination = {start: time(26), end: time(27)};
const next = {start: time(28), end: time(29)};
const discovery: Extract<OwnerServiceSlotRescheduleDiscoveryReceipt, {status: 'eligible'}> = {
  schemaVersion: 1, status: 'eligible', tenantId, bookingId, serviceId, scheduleRevision: 0, durationMinutes: 60,
  timezone: 'America/Toronto', currentSlot, slots: [destination, next],
};
const receipt: OwnerServiceSlotRescheduleReceipt = {
  schemaVersion: 1, state: 'confirmed', tenantId, bookingId, serviceId, scheduleRevision: 1,
  originalSlot: currentSlot, slot: destination, rescheduledAt: time(0),
};

function harness() {
  let epoch = 0;
  const client = {
    authContextRevision: () => epoch,
    readOwnerServiceReschedule: vi.fn<OwnerServiceRescheduleClient['readOwnerServiceReschedule']>().mockResolvedValue(discovery),
    rescheduleOwnerServiceSlot: vi.fn<OwnerServiceRescheduleClient['rescheduleOwnerServiceSlot']>().mockResolvedValue(receipt),
  } satisfies OwnerServiceRescheduleClient;
  const onRefreshBooking = vi.fn();
  const onScheduleVerified = vi.fn();
  const onSessionExpired = vi.fn();
  const props = {client, tenantId, bookingId, serviceId, currentSlot, onScheduleVerified, onRefreshBooking, onSessionExpired};
  return {client, props, onRefreshBooking, onScheduleVerified, replaceSession: () => ++epoch};
}

async function review() {
  fireEvent.click(await screen.findByRole('button', {name: 'Reschedule booking'}));
  const selector = screen.getByRole('combobox', {name: 'New appointment time'});
  expect(document.activeElement).toBe(selector);
  fireEvent.change(selector, {target: {value: destination.start}});
  fireEvent.click(screen.getByRole('button', {name: 'Review new time'}));
  const confirm = screen.getByRole('button', {name: 'Confirm new appointment time'});
  expect(document.activeElement).toBe(confirm);
  return confirm;
}

afterEach(cleanup);

describe('connected owner service reschedule', () => {
  it('uses a read to discover the action and sends exactly the reviewed time on explicit confirmation', async () => {
    const {client, props, onScheduleVerified} = harness();
    render(<ConnectedOwnerServiceReschedule {...props} />);
    const confirm = await review();
    expect(client.rescheduleOwnerServiceSlot).not.toHaveBeenCalled();
    expect(screen.getByText(/Available times for the next seven days in America\/Toronto/)).toBeTruthy();
    fireEvent.click(confirm);
    await waitFor(() => expect(onScheduleVerified).toHaveBeenCalledExactlyOnceWith(destination, 'America/Toronto'));
    expect(client.rescheduleOwnerServiceSlot).toHaveBeenCalledExactlyOnceWith(tenantId, {
      bookingId, expectedScheduleRevision: 0, expectedSlot: currentSlot, destinationStart: destination.start,
    });
  });

  it('offers only exact same-time retry after an unverified move and a fresh unchanged-schedule read', async () => {
    const {client, props, onScheduleVerified} = harness();
    client.rescheduleOwnerServiceSlot.mockRejectedValueOnce(new OwnerServiceSlotRescheduleError('UNVERIFIED', 'unverified'));
    render(<ConnectedOwnerServiceReschedule {...props} />);
    fireEvent.click(await review());
    await screen.findByRole('alert');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('button', {name: 'Retry the same move'})).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Check current appointment'}));
    const retry = await screen.findByRole('button', {name: 'Retry the same move'});
    expect(client.rescheduleOwnerServiceSlot).toHaveBeenCalledTimes(1);
    fireEvent.click(retry);
    await waitFor(() => expect(onScheduleVerified).toHaveBeenCalledOnce());
    expect(client.rescheduleOwnerServiceSlot).toHaveBeenCalledTimes(2);
    expect(client.rescheduleOwnerServiceSlot.mock.calls[1]).toEqual(client.rescheduleOwnerServiceSlot.mock.calls[0]);
  });

  it('reconciles a committed lost response with a read without automatic retry', async () => {
    const {client, props, onScheduleVerified} = harness();
    client.readOwnerServiceReschedule.mockResolvedValueOnce(discovery)
      .mockResolvedValue({ ...discovery, currentSlot: destination, scheduleRevision: 1, slots: [next] });
    client.rescheduleOwnerServiceSlot.mockRejectedValue(new OwnerServiceSlotRescheduleError('UNVERIFIED', 'unverified'));
    render(<ConnectedOwnerServiceReschedule {...props} />);
    fireEvent.click(await review());
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', {name: 'Check current appointment'}));
    await waitFor(() => expect(onScheduleVerified).toHaveBeenCalledExactlyOnceWith(destination, 'America/Toronto'));
    expect(client.rescheduleOwnerServiceSlot).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', {name: 'Retry the same move'})).toBeNull();
  });

  it('withholds options for an ineligible booking and drops the previous session’s late move receipt', async () => {
    const {client, props, replaceSession, onScheduleVerified} = harness();
    let finish!: (value: OwnerServiceSlotRescheduleReceipt) => void;
    client.rescheduleOwnerServiceSlot.mockImplementation(() => new Promise(resolve => {finish = resolve;}));
    const {rerender} = render(<ConnectedOwnerServiceReschedule {...props} />);
    fireEvent.click(await review());
    replaceSession();
    client.readOwnerServiceReschedule.mockResolvedValue({schemaVersion: 1, status: 'unavailable', tenantId, bookingId});
    rerender(<ConnectedOwnerServiceReschedule {...props} />);
    await act(async () => finish(receipt));
    expect(screen.queryByRole('button', {name: 'Reschedule booking'})).toBeNull();
    expect(onScheduleVerified).not.toHaveBeenCalled();
    expect(props.onSessionExpired).not.toHaveBeenCalled();
  });

  it('clears private actions and requests sign-in when confirming expires the current SDK session without a parent rerender', async () => {
    const {client, props, replaceSession, onScheduleVerified} = harness();
    client.rescheduleOwnerServiceSlot.mockImplementation(async () => {
      replaceSession();
      throw new OwnerServiceSlotRescheduleError('UNAUTHENTICATED');
    });
    render(<ConnectedOwnerServiceReschedule {...props} />);
    fireEvent.click(await review());
    await waitFor(() => expect(props.onSessionExpired).toHaveBeenCalledExactlyOnceWith(0));
    expect(screen.queryByText(/Checking with the booking server/)).toBeNull();
    expect(screen.queryByRole('button', {name: 'Check current appointment'})).toBeNull();
    expect(onScheduleVerified).not.toHaveBeenCalled();
  });

  it('requests sign-in when the initial availability read expires the current SDK session', async () => {
    const {client, props, replaceSession} = harness();
    client.readOwnerServiceReschedule.mockImplementation(async () => {
      replaceSession();
      throw new OwnerServiceSlotRescheduleError('UNAUTHENTICATED');
    });
    render(<ConnectedOwnerServiceReschedule {...props} />);
    await waitFor(() => expect(props.onSessionExpired).toHaveBeenCalledExactlyOnceWith(0));
    expect(screen.queryByRole('button', {name: 'Reschedule booking'})).toBeNull();
    expect(client.rescheduleOwnerServiceSlot).not.toHaveBeenCalled();
  });
});
