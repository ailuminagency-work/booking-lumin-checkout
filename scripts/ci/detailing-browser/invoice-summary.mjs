import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

export function summarizeInvoice(r, head, migrations) {
  assert.match(head, /^[a-f0-9]{40}$/);
  assert.match(migrations, /^[1-9][0-9]*$/);
  assert.equal(r.commit,head);
  assert.match(r.tree,/^[a-f0-9]{40}$/);
  assert.match(r.portalSha256,/^[a-f0-9]{64}$/);
  assert.match(r.downloadSha256,/^[a-f0-9]{64}$/);
  assert.equal(r.status,'PASS');
  for (const key of ['unexpectedWrites','blockedExternal','pageErrors']) assert.deepEqual(r[key],[]);
  assert.equal(r.issuance,1);
  assert.equal(r.documentRows,1);
  assert.ok(Number.isInteger(r.inspection) && r.inspection >= 3);
  assert.ok(Number.isSafeInteger(r.downloadBytes) && r.downloadBytes > 0);
  for (const key of ['lostAcknowledgementRecovered','expiredSessionRecovered','reloginReconciled','fits320','financialAndBookingRowsUnchanged']) {
    assert.equal(r[key],true);
  }
  assert.ok(r.print&&typeof r.print==='object');
  assert.equal(r.print.nativeInvocations,1);
  assert.match(r.print.pdfSha256,/^[a-f0-9]{64}$/);
  assert.ok(Number.isSafeInteger(r.print.pdfBytes)&&r.print.pdfBytes>0);
  assert.equal(r.print.pdfPages,1);
  for (const key of ['unissuedHidden','missingHidden','openerCleared','focusVerified','printMediaVerified','closedOnNavigation','closedOnReload','rowsUnchanged','fits320']) {
    assert.equal(r.print[key],true);
  }
  return [
    '## Owner test invoice acceptance',
    '',
    'Verified commit `'+head+'` with '+migrations+' migrations.',
    '',
    'The owner issued one simulated invoice. A lost response was reconciled from storage. The same saved document was available after signing in again. Chrome downloaded its text and the saved booking and financial rows were unchanged.',
    '',
    'The issued invoice opened a keyboard-accessible print view. Chrome rendered a one-page PDF from the saved test invoice, and printing created no new records.',
  ].join('\n');
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const [path,head,migrations]=process.argv.slice(2);
  console.log(summarizeInvoice(JSON.parse(readFileSync(path,'utf8')),head,migrations));
}
