import { getOrderedPaidJourneyCapability, type OrderedPaidJourneyCapability } from '@lumin/workflow';
import type { RuntimeClient } from './index';

type RenderVersion = OrderedPaidJourneyCapability['renderSchemaVersion'];
type OperationsFor<Version extends RenderVersion> =
  Extract<OrderedPaidJourneyCapability, { renderSchemaVersion: Version }>['operations'];
type RuntimeMethod = {
  [Name in keyof RuntimeClient]: RuntimeClient[Name] extends (...args: never[]) => unknown ? Name : never;
}[keyof RuntimeClient];

type SdkBindingsByVersion = {
  [Version in RenderVersion]: {
    entryMethods: readonly RuntimeMethod[];
    operationMethods: {
      [Operation in keyof OperationsFor<Version> as
        OperationsFor<Version>[Operation] extends { support: 'conditional' } ? Operation : never]:
        RuntimeMethod;
    };
  };
};

const sdkBindings = {
  8: Object.freeze({
    entryMethods: Object.freeze(['issuePaidJourneySession'] as const),
    operationMethods: Object.freeze({
      readAvailability: 'readPaidJourneyAvailability',
      createTemporaryHold: 'holdPaidJourneySlot',
      confirmWithSimulatedPayment: 'mockPayPaidJourney',
      readExistingHold: 'recoverPaidJourneyHold',
      retryUnverifiedHold: 'holdPaidJourneySlot',
      retryUnverifiedPayment: 'mockPayPaidJourney',
    } as const),
  }),
  9: Object.freeze({
    entryMethods: Object.freeze(['loadPaidJourneyCustomerFieldRender', 'issuePaidJourneyCustomerFieldSession'] as const),
    operationMethods: Object.freeze({
      readAvailability: 'readPaidJourneyCustomerFieldAvailability',
      createTemporaryHold: 'holdPaidJourneyCustomerFieldSlot',
      confirmWithSimulatedPayment: 'mockPayPaidJourneyCustomerField',
    } as const),
  }),
} as const satisfies SdkBindingsByVersion;

/**
 * Read-only method metadata for the described ordered staging journeys.
 * Presentation and local field editing do not have SDK methods. A binding
 * neither enables a capability nor supplies method arguments. For example,
 * V8 retry methods still require an explicit same-attempt retry.
 */
export function getOrderedPaidJourneySdkBinding(businessType: unknown, renderSchemaVersion: unknown) {
  const capability = getOrderedPaidJourneyCapability(businessType, renderSchemaVersion);
  if (!capability) return undefined;
  return Object.freeze({ capability, ...sdkBindings[capability.renderSchemaVersion] });
}
