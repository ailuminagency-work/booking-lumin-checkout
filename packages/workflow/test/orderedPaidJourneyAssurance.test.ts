import { describe, expect, it } from 'vitest';
import { checkOrderedPaidJourneyAssurance } from '../src/index';

const conforming = Object.freeze({
  businessType: 'HOUSEKEEPING',
  renderSchemaVersion: 9,
  environment: 'staging',
  paymentMode: 'staging_mock',
  availabilitySource: 'runtime',
  priceSource: 'server_pinned_catalog',
  requiresVerifiedActiveHold: true,
  requiresVerifiedSimulatedConfirmation: true,
  preservesUnknownPaymentState: true,
  unverifiedPaymentRetry: 'blocked',
});

describe('ordered Housekeeping website assurance', () => {
  it.each([8, 9])('reports the exact V%i declaration as consistent while browser evidence stays unverified', version => {
    expect(checkOrderedPaidJourneyAssurance({ ...conforming, renderSchemaVersion: version })).toEqual({
      status: 'consistent_declaration',
      scope: 'structured_declaration',
      browserCertification: 'unverified',
      supportedRenderSchemaVersion: version,
      findings: [],
    });
  });

  it.each([
    { businessType: 'AUTO_DETAILING' },
    { businessType: 'VEHICLE_RENTAL' },
    { renderSchemaVersion: 7 },
    { renderSchemaVersion: '9' },
  ])('blocks a reported identity with no ordered capability %j', identity => {
    expect(checkOrderedPaidJourneyAssurance({ ...conforming, ...identity })).toMatchObject({
      status: 'blocked',
      supportedRenderSchemaVersion: null,
      findings: [{ code: 'ORDERED_HOUSEKEEPING_CAPABILITY', severity: 'BLOCK' }],
    });
  });

  it.each([
    { businessType: 'AUTO_DETAILING', renderSchemaVersion: 'unknown' },
    { businessType: undefined, renderSchemaVersion: 7 },
    { businessType: null, renderSchemaVersion: '9' },
  ])('blocks a partial identity that cannot match any ordered capability %j', identity => {
    expect(checkOrderedPaidJourneyAssurance({ ...conforming, ...identity })).toMatchObject({
      status: 'blocked',
      scope: 'structured_declaration',
      browserCertification: 'unverified',
      supportedRenderSchemaVersion: null,
      findings: [{ code: 'ORDERED_HOUSEKEEPING_CAPABILITY', severity: 'BLOCK' }],
    });
  });

  it.each([
    ['environment', 'production', 'STAGING_ENVIRONMENT'],
    ['paymentMode', 'live', 'SIMULATED_PAYMENT_ONLY'],
    ['availabilitySource', 'website_cache', 'AVAILABILITY_NOT_AUTHORITATIVE'],
    ['priceSource', 'website_estimate', 'NON_AUTHORITATIVE_PRICE'],
    ['requiresVerifiedActiveHold', false, 'HOLD_REQUIRED'],
    ['requiresVerifiedSimulatedConfirmation', false, 'VERIFIED_CONFIRMATION_RECEIPT'],
    ['preservesUnknownPaymentState', false, 'PRESERVE_UNKNOWN_PAYMENT_STATE'],
  ] as const)('blocks an explicit incompatible %s declaration', (field, value, code) => {
    expect(checkOrderedPaidJourneyAssurance({ ...conforming, [field]: value })).toMatchObject({
      status: 'blocked',
      findings: [{ code, severity: 'BLOCK' }],
    });
  });

  it('lists missing or unknown observations separately from a reported violation', () => {
    const report = checkOrderedPaidJourneyAssurance({
      ...conforming,
      availabilitySource: 'unknown',
      priceSource: null,
      requiresVerifiedActiveHold: false,
      requiresVerifiedSimulatedConfirmation: undefined,
      unverifiedPaymentRetry: 'unknown',
    });
    expect(report.status).toBe('blocked');
    expect(report.findings).toEqual([
      { code: 'AVAILABILITY_NOT_AUTHORITATIVE', severity: 'MISSING_EVIDENCE' },
      { code: 'NON_AUTHORITATIVE_PRICE', severity: 'MISSING_EVIDENCE' },
      { code: 'HOLD_REQUIRED', severity: 'BLOCK' },
      { code: 'VERIFIED_CONFIRMATION_RECEIPT', severity: 'MISSING_EVIDENCE' },
      { code: 'UNVERIFIED_PAYMENT_RETRY', severity: 'MISSING_EVIDENCE' },
    ]);
  });

  it('treats a missing declaration as open evidence and leaves the renderer unverified', () => {
    const report = checkOrderedPaidJourneyAssurance();
    expect(report.status).toBe('missing_evidence');
    expect(report.supportedRenderSchemaVersion).toBeNull();
    expect(report.findings).toHaveLength(9);
    expect(report.findings.every(({ severity }) => severity === 'MISSING_EVIDENCE')).toBe(true);
    expect(report.browserCertification).toBe('unverified');
  });

  it('requires a known version before evaluating a same-attempt retry declaration', () => {
    expect(checkOrderedPaidJourneyAssurance({
      ...conforming,
      renderSchemaVersion: 'unknown',
      unverifiedPaymentRetry: 'explicit_same_attempt',
    })).toMatchObject({
      status: 'missing_evidence',
      findings: [
        { code: 'ORDERED_HOUSEKEEPING_CAPABILITY', severity: 'MISSING_EVIDENCE' },
        { code: 'UNVERIFIED_PAYMENT_RETRY', severity: 'MISSING_EVIDENCE' },
      ],
    });
  });

  it('allows an explicit same-attempt retry in V8 and blocks it in V9', () => {
    const retry = { ...conforming, unverifiedPaymentRetry: 'explicit_same_attempt' };
    expect(checkOrderedPaidJourneyAssurance({ ...retry, renderSchemaVersion: 8 }).status).toBe('consistent_declaration');
    expect(checkOrderedPaidJourneyAssurance(retry)).toMatchObject({
      status: 'blocked',
      findings: [{ code: 'UNVERIFIED_PAYMENT_RETRY', severity: 'BLOCK' }],
    });
  });

  it('blocks a V9 unverified retry even when the business type remains unobserved', () => {
    expect(checkOrderedPaidJourneyAssurance({
      ...conforming,
      businessType: 'unknown',
      unverifiedPaymentRetry: 'explicit_same_attempt',
    })).toMatchObject({
      status: 'blocked',
      browserCertification: 'unverified',
      supportedRenderSchemaVersion: null,
      findings: [
        { code: 'ORDERED_HOUSEKEEPING_CAPABILITY', severity: 'MISSING_EVIDENCE' },
        { code: 'UNVERIFIED_PAYMENT_RETRY', severity: 'BLOCK' },
      ],
    });
  });

  it('requires fully resolved identity when the remaining V8 capability could permit retry', () => {
    const candidate = { ...conforming, renderSchemaVersion: 8, unverifiedPaymentRetry: 'explicit_same_attempt' };
    expect(checkOrderedPaidJourneyAssurance({ ...candidate, businessType: undefined })).toMatchObject({
      status: 'missing_evidence',
      browserCertification: 'unverified',
      supportedRenderSchemaVersion: null,
      findings: [
        { code: 'ORDERED_HOUSEKEEPING_CAPABILITY', severity: 'MISSING_EVIDENCE' },
        { code: 'UNVERIFIED_PAYMENT_RETRY', severity: 'MISSING_EVIDENCE' },
      ],
    });
    expect(checkOrderedPaidJourneyAssurance(candidate)).toEqual({
      status: 'consistent_declaration',
      scope: 'structured_declaration',
      browserCertification: 'unverified',
      supportedRenderSchemaVersion: 8,
      findings: [],
    });
  });

  it.each([8, 9])('blocks automatic or replacement attempts after unknown V%i payment state', version => {
    for (const unverifiedPaymentRetry of ['automatic', 'replacement_attempt']) {
      expect(checkOrderedPaidJourneyAssurance({
        ...conforming, renderSchemaVersion: version, unverifiedPaymentRetry,
      })).toMatchObject({
        status: 'blocked',
        findings: [{ code: 'UNVERIFIED_PAYMENT_RETRY', severity: 'BLOCK' }],
      });
    }
  });
});
