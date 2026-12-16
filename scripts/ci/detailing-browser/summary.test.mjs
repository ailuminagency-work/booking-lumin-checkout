import assert from 'node:assert/strict';
import test from 'node:test';
import {summarizeAcceptance} from './summary.mjs';

const exact = 'a'.repeat(40);
const evidence = () => ({
  commit: exact,
  tree: 'b'.repeat(40),
  chrome: '158.0.8127.88',
  postgres: '16.16 (Ubuntu 16.16-1.pgdg24.04+1)',
  status: 'PASS',
  mode: 'verify-owner',
  ownerIdentity: 'synthetic',
  legacyPublicationRefused: true,
  errors: [],
  blockedExternal: [],
  ownerWriteAttempts: [],
  fixtureIdentities: {tenants: 1, users: 1},
  allTenantRecords: {bookings: 2, holds: 2, payments: 2, confirmations: 2, notifications: 2},
  scenarios: ['mobile', 'shop'].map(mode => ({
    mode, confirmed: true, holdStatus: 'consumed', addressVerified: true, payments: 1,
    confirmationTransitions: 1, outboxRecords: 1, layout: [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920],
    lostAcknowledgementRecovered: mode === 'mobile', readOnlyRecoveryAfterReload: mode === 'mobile',
    keyboardReviewWidths: [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920], keyboardReviewNonMutating: true,
    ownerPortal: {
      bookingLink: true, matchedAuthorizedBooking: true, exactLocation: true, reloadedWithFreshSignIn: true, viewport320: true,
    },
    trace: [{bookingReference: 'SYNTHETIC PRIVATE FIELD', email: 'fixture@example.test'}],
  })),
});

test('summarizes the exact owner and customer receipts without raw data', () => {
  const report = summarizeAcceptance(evidence(), exact, '154');
  assert.match(report, new RegExp(exact));
  assert.match(report, /PostgreSQL 16\.16 · 154 migrations/);
  assert.match(report, /2 bookings, 2 consumed holds, 2 simulated payments/);
  assert.doesNotMatch(report, /Ubuntu|SYNTHETIC PRIVATE FIELD|fixture@example\.test/);
});

test('rejects a stale or incomplete browser result', () => {
  assert.throws(() => summarizeAcceptance(evidence(), 'd'.repeat(40), '154'));
  assert.throws(() => summarizeAcceptance({status:'INCOMPLETE'}, exact, '154'));
  assert.throws(() => summarizeAcceptance(evidence(), exact, '0'));
});

test('requires both valid owner reads and exact whole-tenant counts', () => {
  const missingOwner = evidence();
  delete missingOwner.scenarios[0].ownerPortal;
  assert.throws(() => summarizeAcceptance(missingOwner, exact, '154'));
  const duplicate = evidence();
  duplicate.allTenantRecords.payments += 1;
  assert.throws(() => summarizeAcceptance(duplicate, exact, '154'));
});

test('does not certify activity outside the isolated accepted flow', () => {
  const external = evidence();
  external.blockedExternal.push('https://example.test');
  assert.throws(() => summarizeAcceptance(external, exact, '154'));
  const ownerWrite = evidence();
  ownerWrite.ownerWriteAttempts.push('POST');
  assert.throws(() => summarizeAcceptance(ownerWrite, exact, '154'));
});

test('requires distinct keyboard-open receipts at every reported layout width and read-only reload evidence', () => {
  const missingKeyboardProof = evidence();
  missingKeyboardProof.scenarios[0].keyboardReviewWidths = [1920];
  assert.throws(() => summarizeAcceptance(missingKeyboardProof, exact, '154'));

  const mutated = evidence();
  mutated.scenarios[1].keyboardReviewNonMutating = false;
  assert.throws(() => summarizeAcceptance(mutated, exact, '154'));

  const replayOnly = evidence();
  replayOnly.scenarios[0].readOnlyRecoveryAfterReload = false;
  assert.throws(() => summarizeAcceptance(replayOnly, exact, '154'));
});
