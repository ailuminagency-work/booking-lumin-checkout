import { getOrderedPaidJourneyCapability, ORDERED_PAID_JOURNEY_CAPABILITIES } from './paidJourneyCapabilities';

const checks = [
  ['environment', 'staging', 'STAGING_ENVIRONMENT'],
  ['paymentMode', 'staging_mock', 'SIMULATED_PAYMENT_ONLY'],
  ['availabilitySource', 'runtime', 'AVAILABILITY_NOT_AUTHORITATIVE'],
  ['priceSource', 'server_pinned_catalog', 'NON_AUTHORITATIVE_PRICE'],
  ['requiresVerifiedActiveHold', true, 'HOLD_REQUIRED'],
  ['requiresVerifiedSimulatedConfirmation', true, 'VERIFIED_CONFIRMATION_RECEIPT'],
  ['preservesUnknownPaymentState', true, 'PRESERVE_UNKNOWN_PAYMENT_STATE'],
] as const;

type CheckedObservation = (typeof checks)[number][0];
type FindingCode =
  | (typeof checks)[number][2]
  | 'ORDERED_HOUSEKEEPING_CAPABILITY'
  | 'UNVERIFIED_PAYMENT_RETRY';

/** A caller supplies structured website observations, with absent or unknown values left unverified. */
export type OrderedPaidJourneyObservation = Readonly<
  Partial<Record<CheckedObservation, unknown>> & {
    businessType?: unknown;
    renderSchemaVersion?: unknown;
    /** Declare 'blocked' or 'explicit_same_attempt'. The latter means deliberate reuse of the active session and original attempt. */
    unverifiedPaymentRetry?: unknown;
  }
>;

export interface OrderedPaidJourneyAssuranceReport {
  readonly status: 'blocked' | 'missing_evidence' | 'consistent_declaration';
  readonly scope: 'structured_declaration';
  readonly browserCertification: 'unverified';
  readonly supportedRenderSchemaVersion: 8 | 9 | null;
  readonly findings: readonly Readonly<{
    code: FindingCode;
    severity: 'BLOCK' | 'MISSING_EVIDENCE';
  }>[];
}

function hasObservation(value: unknown): boolean {
  if (typeof value === 'string') return value.trim() !== '' && value.trim() !== 'unknown';
  return value !== null && value !== undefined;
}

/** Checks consistency with the supported staging capability. Browser certification requires independent evidence. */
export function checkOrderedPaidJourneyAssurance(
  observation: OrderedPaidJourneyObservation | null = null,
): OrderedPaidJourneyAssuranceReport {
  const declared = observation ?? {};
  const findings: OrderedPaidJourneyAssuranceReport['findings'][number][] = [];
  const { businessType, renderSchemaVersion } = declared;
  const businessTypeObserved = hasObservation(businessType);
  const versionObserved = hasObservation(renderSchemaVersion);
  const compatibleCapabilities = Object.values(ORDERED_PAID_JOURNEY_CAPABILITIES.versions).filter(candidate =>
    (!businessTypeObserved || candidate.businessType === businessType) &&
    (!versionObserved || candidate.renderSchemaVersion === renderSchemaVersion),
  );
  const capability = getOrderedPaidJourneyCapability(businessType, renderSchemaVersion);
  if (!capability) {
    findings.push({
      code: 'ORDERED_HOUSEKEEPING_CAPABILITY',
      severity: compatibleCapabilities.length === 0 ? 'BLOCK' : 'MISSING_EVIDENCE',
    });
  }

  for (const [field, required, code] of checks) {
    const reported = declared[field];
    if (reported !== required) {
      findings.push({ code, severity: hasObservation(reported) ? 'BLOCK' : 'MISSING_EVIDENCE' });
    }
  }

  const retry = declared.unverifiedPaymentRetry;
  const compatibleRetry = compatibleCapabilities.some(
    candidate => candidate.operations.retryUnverifiedPayment.support === 'conditional',
  );
  if (!hasObservation(retry) || (retry === 'explicit_same_attempt' && compatibleRetry && !capability)) {
    findings.push({ code: 'UNVERIFIED_PAYMENT_RETRY', severity: 'MISSING_EVIDENCE' });
  } else if (
    retry !== 'blocked' &&
    (retry !== 'explicit_same_attempt' || !compatibleRetry)
  ) {
    findings.push({ code: 'UNVERIFIED_PAYMENT_RETRY', severity: 'BLOCK' });
  }

  const status = findings.some(({ severity }) => severity === 'BLOCK')
    ? 'blocked'
    : findings.length > 0 ? 'missing_evidence' : 'consistent_declaration';
  return {
    status,
    scope: 'structured_declaration',
    browserCertification: 'unverified',
    supportedRenderSchemaVersion: capability?.renderSchemaVersion ?? null,
    findings,
  };
}
