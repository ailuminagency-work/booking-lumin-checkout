import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { assuranceGates, summarizeReservationEvidence } from './reservation-readiness.mjs';

const sourceSha = 'a'.repeat(40);
const scenarios = JSON.parse(readFileSync(new URL('../docs/SYSTEM100_RESERVATION_SCENARIOS.json', import.meta.url), 'utf8'));
const receipt = id => ({ id, outcome: 'pass', sha: sourceSha, artifact: 'synthetic-gate-fixture/' + id });

function completeFixture() {
  return {
    sourceSha,
    scenarioReceipts: Object.values(scenarios).flat().map(receipt),
    assuranceReceipts: assuranceGates.map(id => id === 'independent-review' ?
      { ...receipt(id), builder: 'fixture-builder', reviewer: 'fixture-reviewer' } : receipt(id)),
  };
}

test('a complete declaration makes all 17 areas and 10 requirements eligible for evidence review', () => {
  const report = summarizeReservationEvidence(sourceSha, completeFixture());
  assert.deepEqual(Object.keys(report.areas), [
    'Interval Correctness', 'Resource Exclusivity', 'Capacity Correctness', 'Availability Authority',
    'Hold Correctness', 'Quote/Pricing Authority', 'Customer Requirement Validation', 'Booking Commit',
    'Payment Coordination', 'Idempotency', 'Failure Recovery', 'Reschedule', 'Extension',
    'Cancellation Semantics', 'Post-Booking Integrity', 'Cross-Vertical Generalization',
    'AI Implementation Compatibility',
  ]);
  assert.equal(assuranceGates.length, 10);
  assert.equal(Object.isFrozen(assuranceGates), true);
  assert.equal(report.ledgerStatus, 'complete_for_review');
  assert.equal('score' in report, false);
  assert.equal('ready' in report, false);
});

test('a failed scenario blocks the whole gate even if all other scenarios and gates pass', () => {
  const evidence = completeFixture();
  evidence.scenarioReceipts.find(entry => entry.id === 'requested-contains').outcome = 'fail';
  const report = summarizeReservationEvidence(sourceSha, evidence);
  assert.equal(report.ledgerStatus, 'open');
  assert.deepEqual(report.areas['Interval Correctness'].failed, ['requested-contains']);
  assert.equal(report.areas['Capacity Correctness'].complete, true);
});

test('a missing scenario is listed and cannot be averaged away', () => {
  const evidence = completeFixture();
  evidence.scenarioReceipts = evidence.scenarioReceipts.filter(entry => entry.id !== 'extension-overlaps-future-booking');
  const report = summarizeReservationEvidence(sourceSha, evidence);
  assert.equal(report.ledgerStatus, 'open');
  assert.equal(report.areas.Extension.complete, false);
  assert.deepEqual(report.areas.Extension.open, ['extension-overlaps-future-booking']);
});

test('a missing browser or failed persistence requirement blocks the final result', () => {
  const evidence = completeFixture();
  evidence.assuranceReceipts = evidence.assuranceReceipts.filter(entry => entry.id !== 'reference-browser');
  evidence.assuranceReceipts.find(entry => entry.id === 'persistence-reconciliation').outcome = 'fail';
  const report = summarizeReservationEvidence(sourceSha, evidence);
  assert.equal(report.ledgerStatus, 'open');
  assert.deepEqual(report.assurance.open, ['reference-browser']);
  assert.deepEqual(report.assurance.failed, ['persistence-reconciliation']);
});

test('a prior complete release does not transfer to a different commit', () => {
  const report = summarizeReservationEvidence('b'.repeat(40), completeFixture());
  assert.equal(report.sourceMatches, false);
  assert.equal(report.ledgerStatus, 'open');
  assert.equal(report.assurance.open.length, 10);
});

test('conflicting duplicate, unknown and wrong-revision receipts are rejected', () => {
  for (const changed of [
    { ...receipt('requested-contains'), outcome: 'fail' },
    receipt('unlisted-operation'),
    { ...receipt('resource-maintenance'), sha: 'b'.repeat(40) },
  ]) {
    const evidence = completeFixture();
    evidence.scenarioReceipts = evidence.scenarioReceipts.filter(entry => entry.id !== 'resource-maintenance');
    evidence.scenarioReceipts.push(changed);
    assert.throws(() => summarizeReservationEvidence(sourceSha, evidence));
  }
});

test('self-review, missing artifact, and abbreviated SHA are rejected', () => {
  const evidence = completeFixture();
  const review = evidence.assuranceReceipts.find(entry => entry.id === 'independent-review');
  review.reviewer = 'FIXTURE-BUILDER';
  assert.throws(() => summarizeReservationEvidence(sourceSha, evidence), /distinct named participants/);
  review.reviewer = 'fixture-reviewer';
  review.artifact = '';
  assert.throws(() => summarizeReservationEvidence(sourceSha, evidence), /record its result, artifact and exact source/);
  assert.throws(() => summarizeReservationEvidence('aaaaaaa', evidence), /exact Git source SHA/);
});

test('the command reports an open ledger and exits nonzero when completeness is required', () => {
  const { status, stdout, stderr } = spawnSync(process.execPath,
    ['scripts/reservation-readiness.mjs', sourceSha, '--require-complete'],
    { cwd: new URL('../', import.meta.url), encoding: 'utf8' });
  assert.equal(status, 1, stderr);
  assert.equal(JSON.parse(stdout).ledgerStatus, 'open');
});

test('post-build receipts can be evaluated against the unchanged candidate without changing its tracked tree', t => {
  const dir = mkdtempSync(join(tmpdir(), 'lumin-readiness-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'candidate evidence.json');
  const run = (...args) => spawnSync(process.execPath, ['scripts/reservation-readiness.mjs', ...args],
    { cwd: new URL('../', import.meta.url), encoding: 'utf8' });
  const evidence = completeFixture();
  writeFileSync(file, JSON.stringify(evidence));
  const complete = run(sourceSha, '--evidence', file, '--require-complete');
  assert.equal(complete.status, 0, complete.stderr);
  assert.equal(JSON.parse(complete.stdout).ledgerStatus, 'complete_for_review');
  const stale = run('b'.repeat(40), '--require-complete', '--evidence', file);
  assert.equal(stale.status, 1);
  assert.equal(JSON.parse(stale.stdout).sourceMatches, false);
  evidence.scenarioReceipts.find(entry => entry.id === 'requested-contains').outcome = 'fail';
  writeFileSync(file, JSON.stringify(evidence));
  const failed = run(sourceSha, '--evidence', file, '--require-complete');
  assert.equal(failed.status, 1);
  assert.deepEqual(JSON.parse(failed.stdout).areas['Interval Correctness'].failed, ['requested-contains']);
  for (const args of [['--evidence'], ['--evidence', '--require-complete'], ['--evidence', file, '--evidence', file], ['--unknown']]) {
    const invalid = run(sourceSha, ...args);
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /Usage:/);
  }
});
