import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const read = name => JSON.parse(readFileSync(new URL('../docs/' + name, import.meta.url), 'utf8'));
const scenariosByArea = read('SYSTEM100_RESERVATION_SCENARIOS.json');
if (Object.values(scenariosByArea).some(ids => !Array.isArray(ids) || ids.length === 0)) {
  throw new Error('Each Reservation Runtime subscore requires at least one scenario.');
}
const scenarioIds = Object.values(scenariosByArea).flat();
if (new Set(scenarioIds).size !== scenarioIds.length) throw new Error('Scenario IDs must be unique.');

export const assuranceGates = Object.freeze([
  'domain-tests', 'database-constraints', 'http-acceptance', 'concurrency',
  'negative-controls', 'independent-review', 'failure-scenarios',
  'reference-browser', 'persistence-reconciliation', 'cross-vertical',
]);

const isCommit = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
const nonempty = value => typeof value === 'string' && value.trim() === value && value.length > 0;

function readReceipts(values, allowed, sourceSha, requireReviewer = false) {
  if (!Array.isArray(values)) throw new Error('Evidence receipts must be arrays.');
  const outcomes = new Map();
  for (const { id, outcome, artifact, builder, reviewer, sha } of values) {
    if (!allowed.includes(id) || outcomes.has(id)) throw new Error('Unknown or duplicate evidence ID: ' + id);
    if (!['pass', 'fail'].includes(outcome) || !nonempty(artifact) || sha !== sourceSha) {
      throw new Error('Evidence must record its result, artifact and exact source: ' + id);
    }
    if (requireReviewer && id === 'independent-review' && outcome === 'pass' &&
        (!nonempty(builder) || !nonempty(reviewer) || builder.toLowerCase() === reviewer.toLowerCase())) {
      throw new Error('Independent review requires two distinct named participants.');
    }
    outcomes.set(id, outcome);
  }
  return outcomes;
}

function assess(ids, outcomes) {
  const failed = ids.filter(id => outcomes.get(id) === 'fail');
  const open = ids.filter(id => !outcomes.has(id));
  return { complete: failed.length === 0 && open.length === 0, failed, open };
}

export function summarizeReservationEvidence(sourceSha, evidence) {
  if (!isCommit(sourceSha) || !isCommit(evidence?.sourceSha)) throw new Error('An exact Git source SHA is required.');
  const reportedScenarios = readReceipts(evidence.scenarioReceipts, scenarioIds, evidence.sourceSha);
  const reportedAssurance = readReceipts(evidence.assuranceReceipts, assuranceGates, evidence.sourceSha, true);
  const sourceMatches = sourceSha === evidence.sourceSha;
  const scenarios = sourceMatches ? reportedScenarios : new Map();
  const gates = sourceMatches ? reportedAssurance : new Map();
  const areas = Object.fromEntries(Object.entries(scenariosByArea).map(([name, ids]) => [name, assess(ids, scenarios)]));
  const assurance = assess(assuranceGates, gates);
  const complete = assurance.complete && Object.values(areas).every(area => area.complete);
  return { sourceSha, evidenceSha: evidence.sourceSha, sourceMatches, targetScore: 100,
    ledgerStatus: complete ? 'complete_for_review' : 'open', areas, assurance };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [sourceSha, ...args] = process.argv.slice(2);
  const usage = 'Usage: node scripts/reservation-readiness.mjs <exact-source-sha> [--evidence <local-json-file>] [--require-complete]';
  if (!isCommit(sourceSha)) throw new Error(usage);
  let evidenceFile;
  let requireComplete = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--require-complete' && !requireComplete) requireComplete = true;
    else if (args[i] === '--evidence' && !evidenceFile && args[i + 1] && !args[i + 1].startsWith('--')) {
      evidenceFile = args[++i];
    } else throw new Error(usage);
  }
  const evidence = evidenceFile ? JSON.parse(readFileSync(evidenceFile, 'utf8')) : read('SYSTEM100_RESERVATION_EVIDENCE.json');
  const report = summarizeReservationEvidence(sourceSha, evidence);
  console.log(JSON.stringify(report, null, 2));
  if (requireComplete && report.ledgerStatus !== 'complete_for_review') process.exitCode = 1;
}
