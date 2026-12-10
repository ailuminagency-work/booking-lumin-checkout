import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

export function summarizeRental(result, head, migrationCount) {
  assert.match(head, /^[a-f0-9]{40}$/);
  assert.match(migrationCount, /^[1-9][0-9]*$/);
  assert.equal(result.commit, head);
  assert.match(result.tree, /^[a-f0-9]{40}$/);
  assert.match(result.checkoutSha256, /^[a-f0-9]{64}$/);
  assert.equal(result.status, 'PASS');
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.external, []);
  assert.equal(result.publicationBoundary, true);
  assert.deepEqual(result.holdResponses.slice(0,2).sort((a,b) => a-b), [200,409]);
  assert.deepEqual(result.holdResponses.slice(2), [200,200]);
  assert.equal(result.unrelatedTenantConfiguredDuringOpenHold, true);
  assert.deepEqual(result.contendedInterval, {
    oneTemporaryHold:true, oneConflict:true, oneDraftCustomerAndResource:true, heldAt320:true,
  });
  assert.equal(result.reloadSameHold, true);
  assert.deepEqual(result.expiry, {
    verifiedExistingHoldEnded:true, resourceAvailableAgain:true, fixtureAdvancedExpiry:true,
  });
  assert.deepEqual(result.recovery, {
    beforeSend:{noServerWrite:true,changedContactRefused:true,originalKeyReused:true,oneHeldReceipt:true},
    afterCommit:{oneWrite:true,sameReference:true,sameExpiry:true},
    definitiveConflictReplayedAfterAvailability:true,
  });
  assert.deepEqual(result.persisted,
    {bookings:3, customers:3, reservations:3, attempts:4, payments:0, confirmations:0, service_holds:0});
  return [
    '## Rental Checkout browser acceptance',
    '',
    'Verified pull request commit `' + head + '` with ' + migrationCount + ' migrations.',
    '',
    'Two customers selected the same vehicle and time. One obtained a temporary hold. The other received a conflict. A separate business could update its catalog and schedule during the first transaction.',
    '',
    'Reload preserved the original hold. After the synthetic fixture advanced expiry, the vehicle became available again. No payment or confirmation was created.',
    '',
    'A request lost before send could be completed with the original information and request identity. A response lost after the hold was granted recovered the same reference and expiry without another write.',
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, head, migrationCount] = process.argv.slice(2);
  console.log(summarizeRental(JSON.parse(readFileSync(file, 'utf8')), head, migrationCount));
}
