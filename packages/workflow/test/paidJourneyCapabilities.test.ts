import { describe, expect, it } from 'vitest';
import { BusinessType } from '@lumin/contracts';
import {
  getOrderedPaidJourneyCapability,
  ORDERED_PAID_JOURNEY_CAPABILITIES,
} from '../src/index';

describe('ordered paid journey capability contract', () => {
  it('resolves each published Housekeeping renderer with its own exact version, route and runtime gates', () => {
    const v8 = getOrderedPaidJourneyCapability('HOUSEKEEPING', 8);
    const v9 = getOrderedPaidJourneyCapability('HOUSEKEEPING', 9);

    expect(v8).toMatchObject({
      renderSchemaVersion: 8,
      submissionMode: 'paid_journey_request',
      customerRoute: '/checkout/journey/flow/{installationId}',
      entry: 'explicit_session_open',
      requiredRuntimeFlags: ['BOOKING_LUMIN_JOURNEY_SESSIONS'],
    });
    expect(v9).toMatchObject({
      renderSchemaVersion: 9,
      submissionMode: 'paid_journey_customer_field_request',
      customerRoute: '/checkout/journey-fields/flow/{installationId}',
      entry: 'published_preview_then_explicit_session_open',
      requiredRuntimeFlags: ['BOOKING_LUMIN_JOURNEY_AUTHORING', 'BOOKING_LUMIN_JOURNEY_PUBLICATION'],
    });
    expect(ORDERED_PAID_JOURNEY_CAPABILITIES.schemaVersion).toBe(1);
    expect(Object.keys(ORDERED_PAID_JOURNEY_CAPABILITIES.versions)).toEqual(['8', '9']);
  });

  it('declines other verticals and versions without assigning a substitute renderer', () => {
    for (const business of BusinessType.options.filter(business => business !== 'HOUSEKEEPING')) {
      for (const version of [7, 8, 9]) {
        expect(getOrderedPaidJourneyCapability(business, version)).toBeUndefined();
      }
    }
    for (const version of [1, 6, 7, 10, '8', null, undefined]) {
      expect(getOrderedPaidJourneyCapability('HOUSEKEEPING', version)).toBeUndefined();
    }
    expect(getOrderedPaidJourneyCapability('TOURS', 9)).toBeUndefined();
  });

  it('distinguishes V8 read-first same-attempt recovery from V9 bound fields and blocked uncertainty', () => {
    const v8 = ORDERED_PAID_JOURNEY_CAPABILITIES.versions[8].operations;
    const v9 = ORDERED_PAID_JOURNEY_CAPABILITIES.versions[9].operations;

    expect(v8.collectBoundCustomerText.support).toBe('unsupported');
    expect(v9.collectBoundCustomerText).toEqual({
      support: 'supported',
      uses: 'immutable_informational_field_bindings',
    });
    expect(v9.createTemporaryHold.requires).toContain('validated_visible_answers');
    expect(v8.retryUnverifiedHold.requires).toContain('read_existing_hold_first');
    expect(v8.retryUnverifiedPayment.requires).toContain('same_payment_attempt');
    expect(v9.readExistingHold.support).toBe('unsupported');
    expect(v9.retryUnverifiedHold.support).toBe('unsupported');
    expect(v9.retryUnverifiedPayment.support).toBe('unsupported');
    expect(v9.createTemporaryHold.uiStates).toContain('blocked');
  });

  it.each([8, 9] as const)('keeps version %d price, availability, hold, and confirmation server-authoritative', version => {
    const capability = ORDERED_PAID_JOURNEY_CAPABILITIES.versions[version];
    expect(capability.authority).toEqual({
      stageOrder: 'immutable_published_presentation',
      price: 'server_pinned_catalog',
      availability: 'server_computed',
      capacity: 'server_temporary_hold',
      payment: 'server_simulation_only',
      confirmation: 'server_confirm_succeeded_payment',
      executingAI: false,
    });
    expect(capability.environment).toBe('staging');
    expect(capability.paymentMode).toBe('staging_mock');
    expect(capability.simulatedPaymentFlag).toBe('BOOKING_LUMIN_FAKE_PAYMENTS');
    expect(capability.operations.realPayment.support).toBe('unsupported');
    expect(capability.operations.selectPricedOptions.support).toBe('unsupported');
    expect(capability.operations.priceCustomerAnswers.support).toBe('unsupported');
    expect(capability.operations.readAvailability.uiStates).toEqual([
      'checking', 'available', 'empty', 'unverified', 'expired',
    ]);
    expect(capability.operations.createTemporaryHold.requires).toContain('server_returned_slot');
    expect(capability.operations.confirmWithSimulatedPayment.requires).toEqual([
      'current_customer_session', 'verified_active_hold', 'enabled_staging_mock_payment', 'explicit_customer_action',
    ]);
    expect(capability.operations.confirmWithSimulatedPayment.successEvidence).toBe('verified_simulated_confirmation_receipt');
  });

  it('is JSON data and deeply immutable when consumed through the public export', () => {
    const manifest = ORDERED_PAID_JOURNEY_CAPABILITIES;
    expect(JSON.parse(JSON.stringify(manifest))).toEqual(manifest);

    const verifyFrozen = (value: unknown) => {
      if (value && typeof value === 'object') {
        expect(Object.isFrozen(value)).toBe(true);
        for (const item of Object.values(value)) verifyFrozen(item);
      }
    };
    verifyFrozen(manifest);
  });
});
