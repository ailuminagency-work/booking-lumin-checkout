import type { BusinessType } from '@lumin/contracts';
import type { PaidJourneyRender } from './paidJourneyPublication';
import type { PaidJourneyCustomerFieldRender } from './paidJourneyCustomerFieldPublication';

type JourneyRender = PaidJourneyRender | PaidJourneyCustomerFieldRender;
type RenderIdentity<Render extends JourneyRender> = Pick<Render, 'renderSchemaVersion' | 'submissionMode' | 'paymentMode'>;

const unsupported = { support: 'unsupported' } as const;
const shared = {
  businessType: 'HOUSEKEEPING' satisfies BusinessType,
  environment: 'staging',
  authority: {
    stageOrder: 'immutable_published_presentation',
    price: 'server_pinned_catalog',
    availability: 'server_computed',
    capacity: 'server_temporary_hold',
    payment: 'server_simulation_only',
    confirmation: 'server_confirm_succeeded_payment',
    executingAI: false,
  },
  operations: {
    renderOrderedStages: { support: 'supported' },
    priceCustomerAnswers: unsupported,
    selectPricedOptions: unsupported,
    readAvailability: {
      support: 'conditional',
      requires: ['current_customer_session', 'requested_time_window'],
      uiStates: ['checking', 'available', 'empty', 'unverified', 'expired'],
    },
    createTemporaryHold: {
      support: 'conditional',
      requires: ['current_customer_session', 'server_returned_slot', 'valid_customer_details'],
      uiStates: ['pending', 'draft_hold_verified', 'rejected', 'unverified', 'expired'],
    },
    confirmWithSimulatedPayment: {
      support: 'conditional',
      requires: ['current_customer_session', 'verified_active_hold', 'enabled_staging_mock_payment', 'explicit_customer_action'],
      successEvidence: 'verified_simulated_confirmation_receipt',
      uiStates: ['pending', 'unverified', 'test_confirmed'],
    },
    realPayment: unsupported,
  },
} as const;

const v8Identity = {
  renderSchemaVersion: 8,
  submissionMode: 'paid_journey_request',
  paymentMode: 'staging_mock',
} as const satisfies RenderIdentity<PaidJourneyRender>;
const v9Identity = {
  renderSchemaVersion: 9,
  submissionMode: 'paid_journey_customer_field_request',
  paymentMode: 'staging_mock',
} as const satisfies RenderIdentity<PaidJourneyCustomerFieldRender>;

function freezeData<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeData(child);
    Object.freeze(value);
  }
  return value;
}

/**
 * Read-only capability contract for the ordered paid journey renderers.
 * Describes source behavior in connected HTTPS staging. A customer still needs
 * a current published installation and the configured customer origin.
 * It grants no permission and does not check deployed flags, health or identity.
 * Other publication families, operator-only booking APIs, and future verticals
 * are outside this contract. Their omission is not a claim about those systems.
 */
export const ORDERED_PAID_JOURNEY_CAPABILITIES = freezeData({
  schemaVersion: 1,
  versions: {
    8: {
      ...shared,
      ...v8Identity,
      customerRoute: '/checkout/journey/flow/{installationId}',
      entry: 'explicit_session_open',
      requiredRuntimeFlags: ['BOOKING_LUMIN_JOURNEY_SESSIONS'],
      simulatedPaymentFlag: 'BOOKING_LUMIN_FAKE_PAYMENTS',
      operations: {
        ...shared.operations,
        collectBoundCustomerText: unsupported,
        readExistingHold: {
          support: 'conditional',
          requires: ['same_customer_session', 'same_hold_attempt', 'no_payment_attempt'],
        },
        retryUnverifiedHold: {
          support: 'conditional',
          requires: ['same_customer_session', 'same_hold_attempt', 'read_existing_hold_first', 'no_payment_attempt'],
        },
        retryUnverifiedPayment: {
          support: 'conditional',
          requires: ['same_customer_session', 'same_payment_attempt', 'enabled_staging_mock_payment'],
        },
      },
    },
    9: {
      ...shared,
      ...v9Identity,
      customerRoute: '/checkout/journey-fields/flow/{installationId}',
      entry: 'published_preview_then_explicit_session_open',
      requiredRuntimeFlags: ['BOOKING_LUMIN_JOURNEY_AUTHORING', 'BOOKING_LUMIN_JOURNEY_PUBLICATION'],
      simulatedPaymentFlag: 'BOOKING_LUMIN_FAKE_PAYMENTS',
      operations: {
        ...shared.operations,
        collectBoundCustomerText: {
          support: 'supported',
          uses: 'immutable_informational_field_bindings',
        },
        createTemporaryHold: {
          ...shared.operations.createTemporaryHold,
          requires: [...shared.operations.createTemporaryHold.requires, 'validated_visible_answers'],
          uiStates: [...shared.operations.createTemporaryHold.uiStates, 'blocked'],
        },
        confirmWithSimulatedPayment: {
          ...shared.operations.confirmWithSimulatedPayment,
          uiStates: [...shared.operations.confirmWithSimulatedPayment.uiStates, 'rejected', 'expired', 'blocked'],
        },
        readExistingHold: unsupported,
        retryUnverifiedHold: unsupported,
        retryUnverifiedPayment: unsupported,
      },
    },
  },
} as const);

export type OrderedPaidJourneyCapability =
  (typeof ORDERED_PAID_JOURNEY_CAPABILITIES.versions)[JourneyRender['renderSchemaVersion']];

/** An absent match has no ordered-journey capability. Never fall back to another version. */
export function getOrderedPaidJourneyCapability(
  businessType: unknown,
  renderSchemaVersion: unknown,
): OrderedPaidJourneyCapability | undefined {
  if (businessType !== 'HOUSEKEEPING' || (renderSchemaVersion !== 8 && renderSchemaVersion !== 9)) return undefined;
  return ORDERED_PAID_JOURNEY_CAPABILITIES.versions[renderSchemaVersion];
}
