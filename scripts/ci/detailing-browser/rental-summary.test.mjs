import assert from 'node:assert/strict';
import test from 'node:test';
import {summarizeRental} from './rental-summary.mjs';

const head = 'b'.repeat(40);
const fixture = () => ({
  commit:head, tree:'d'.repeat(40), checkoutSha256:'c'.repeat(64), status:'PASS', errors:[], external:[],
  publicationBoundary:true, holdResponses:[409,200,200,200], unrelatedTenantConfiguredDuringOpenHold:true,
  contendedInterval:{oneTemporaryHold:true,oneConflict:true,oneDraftCustomerAndResource:true,heldAt320:true},
  reloadSameHold:true, expiry:{verifiedExistingHoldEnded:true,resourceAvailableAgain:true,fixtureAdvancedExpiry:true},
  recovery:{beforeSend:{noServerWrite:true,changedContactRefused:true,originalKeyReused:true,oneHeldReceipt:true},
    afterCommit:{oneWrite:true,sameReference:true,sameExpiry:true},definitiveConflictReplayedAfterAvailability:true},
  persisted:{bookings:3,customers:3,reservations:3,attempts:4,payments:0,confirmations:0,service_holds:0},
  extraNote:'synthetic-private-contact@example.test',
});

test('summarizes only hashed source and attested behavior', () => {
  const output = summarizeRental(fixture(),head,'159');
  assert.ok(output.includes(head));
  assert.ok(!output.includes('example.test'));
});

for (const [name,mutate] of [
  ['wrong head', r => {r.commit='c'.repeat(40);}],
  ['wrong winner count', r => {r.holdResponses=[200,200];}],
  ['blocked other business', r => {r.unrelatedTenantConfiguredDuringOpenHold=false;}],
  ['lost hold after reload', r => {r.reloadSameHold=false;}],
  ['absent expiry evidence', r => {delete r.expiry;}],
  ['extra reservation', r => {r.persisted.reservations++;}],
  ['unexpected payment', r => {r.persisted.payments++;}],
  ['missing refused attempt', r => {r.persisted.attempts--;}],
  ['extra write after recovery', r => {r.recovery.afterCommit.oneWrite=false;}],
  ['changed expiry on recovery', r => {r.recovery.afterCommit.sameExpiry=false;}],
  ['changed contact accepted', r => {r.recovery.beforeSend.changedContactRefused=false;}],
  ['outside connection', r => {r.external.push('private');}],
]) test('rejects ' + name, () => {
  const receipt = fixture();
  mutate(receipt);
  assert.throws(() => summarizeRental(receipt,head,'159'));
});
