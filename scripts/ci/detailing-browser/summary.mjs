import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

export function summarizeAcceptance(result, head, migrationCount) {
  assert.match(head, /^[a-f0-9]{40}$/);
  assert.match(migrationCount, /^[1-9][0-9]*$/);

  const checked = [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920];
  const totals = {bookings: 2, holds: 2, payments: 2, confirmations: 2, notifications: 2};

  assert.equal(result.commit, head);
  assert.match(result.tree, /^[a-f0-9]{40}$/);
  assert.match(result.chrome, /^\d+(?:\.\d+){2,3}$/);
  const postgres = /^(\d+(?:\.\d+){1,2})(?: \([a-zA-Z0-9 .:+_~/-]+\))?$/.exec(result.postgres);
  assert.ok(postgres);
  assert.equal(result.status, 'PASS');
  assert.equal(result.mode, 'verify-owner');
  assert.equal(result.ownerIdentity, 'synthetic');
  assert.equal(result.legacyPublicationRefused, true);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.blockedExternal, []);
  assert.deepEqual(result.ownerWriteAttempts, []);
  assert.deepEqual(result.fixtureIdentities, {tenants: 1, users: 1});
  assert.deepEqual(result.allTenantRecords, totals);
  assert.deepEqual(result.scenarios.map(({mode}) => mode), ['mobile', 'shop']);
  for (const scenario of result.scenarios) {
    assert.equal(scenario.confirmed, true);
    assert.equal(scenario.holdStatus, 'consumed');
    assert.equal(scenario.addressVerified, true);
    assert.equal(scenario.payments, 1);
    assert.equal(scenario.confirmationTransitions, 1);
    assert.equal(scenario.outboxRecords, 1);
    assert.deepEqual(scenario.layout, checked);
    assert.deepEqual(scenario.keyboardReviewWidths, checked);
    assert.equal(scenario.keyboardReviewNonMutating, true);
    assert.deepEqual(scenario.ownerPortal, {
      bookingLink: true,
      matchedAuthorizedBooking: true,
      exactLocation: true,
      reloadedWithFreshSignIn: true,
      viewport320: true,
    });
  }
  assert.equal(result.scenarios[0].lostAcknowledgementRecovered, true);
  assert.equal(result.scenarios[0].readOnlyRecoveryAfterReload, true);

  // Publish only fixed labels and verified evidence fields, never the raw browser report.
  return [
    '## Detailing browser acceptance',
    '',
    'Exact PR commit: \x60' + head + '\x60',
    '',
    'Chrome ' + result.chrome + ' · PostgreSQL ' + postgres[1] + ' · ' + migrationCount + ' migrations',
    '',
    '| Scenario | Checkout | Owner re-login and booking detail |',
    '| --- | --- | --- |',
    '| Mobile service | Same-attempt replay and read-only confirmation after reload | Passed |',
    '| Shop appointment | Confirmed in test mode | Passed |',
    '',
    'Checkout fit and keyboard review without submitting the request passed at ' + checked.join(', ') + ' pixels. Owner booking detail fit at 320 pixels.',
    '',
    'The synthetic tenant has exactly 2 bookings, 2 consumed holds, 2 simulated payments, 2 confirmation transitions, and 2 confirmation outbox records.',
    '',
    'All browser operations used local fixtures and synthetic identity. No third-party provider was used.',
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, head, migrationCount] = process.argv.slice(2);
  const result = JSON.parse(readFileSync(file, 'utf8'));
  console.log(summarizeAcceptance(result, head, migrationCount));
}
