import { afterEach, expect, it, vi } from 'vitest';
import { BusinessType } from '@lumin/contracts';
import { getOrderedPaidJourneyCapability } from '@lumin/workflow';
import { getOrderedPaidJourneySdkBinding } from '../src/index';

afterEach(() => vi.unstubAllGlobals());

it('binds the V8 session and each supported server operation to its existing SDK method', () => {
  const result = getOrderedPaidJourneySdkBinding('HOUSEKEEPING', 8);
  expect(result?.capability).toBe(getOrderedPaidJourneyCapability('HOUSEKEEPING', 8));
  expect(result?.entryMethods).toEqual(['issuePaidJourneySession']);
  expect(result?.operationMethods).toEqual({
    readAvailability: 'readPaidJourneyAvailability',
    createTemporaryHold: 'holdPaidJourneySlot',
    confirmWithSimulatedPayment: 'mockPayPaidJourney',
    readExistingHold: 'recoverPaidJourneyHold',
    retryUnverifiedHold: 'holdPaidJourneySlot',
    retryUnverifiedPayment: 'mockPayPaidJourney',
  });
  expect(result?.capability.operations.retryUnverifiedHold).toMatchObject({
    requires: expect.arrayContaining(['read_existing_hold_first']),
  });
});

it('binds the V9 preview, session and supported server operations without offering recovery or local field methods', () => {
  const result = getOrderedPaidJourneySdkBinding('HOUSEKEEPING', 9);
  expect(result?.capability).toBe(getOrderedPaidJourneyCapability('HOUSEKEEPING', 9));
  expect(result?.entryMethods).toEqual(['loadPaidJourneyCustomerFieldRender', 'issuePaidJourneyCustomerFieldSession']);
  expect(result?.operationMethods).toEqual({
    readAvailability: 'readPaidJourneyCustomerFieldAvailability',
    createTemporaryHold: 'holdPaidJourneyCustomerFieldSlot',
    confirmWithSimulatedPayment: 'mockPayPaidJourneyCustomerField',
  });
  expect(result?.capability.operations.collectBoundCustomerText.support).toBe('supported');
  expect(result?.capability.operations.retryUnverifiedPayment.support).toBe('unsupported');
});

it('has no SDK binding for other verticals, other versions or unrecognized values', () => {
  for (const businessType of BusinessType.options.filter(type => type !== 'HOUSEKEEPING')) {
    for (const version of [7, 8, 9]) {
      expect(getOrderedPaidJourneySdkBinding(businessType, version)).toBeUndefined();
    }
  }
  for (const version of [7, 10, '8', '9', undefined]) {
    expect(getOrderedPaidJourneySdkBinding('HOUSEKEEPING', version)).toBeUndefined();
  }
  expect(getOrderedPaidJourneySdkBinding('TOURS', 9)).toBeUndefined();
});

it('reads only frozen, serializable metadata and performs no transport calls', () => {
  const transport = vi.fn(() => { throw new Error('Introspection must not call transport'); });
  vi.stubGlobal('fetch', transport);

  for (const version of [8, 9]) {
    const result = getOrderedPaidJourneySdkBinding('HOUSEKEEPING', version);
    expect(result?.capability.authority.executingAI).toBe(false);
    expect(result?.capability.environment).toBe('staging');
    expect(result?.capability.operations.realPayment.support).toBe('unsupported');
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result?.entryMethods)).toBe(true);
    expect(Object.isFrozen(result?.operationMethods)).toBe(true);
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  }

  expect(transport).not.toHaveBeenCalled();
});
