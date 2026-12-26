// Run only after the five normal website checkout stories have reconciled.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createOwnerOperationsApi} from '../apps/api/src/owner-operations';

export async function checkGuestReadback({test,pool,site,bookingId,date,fresh,stage}){
  const {page,inspect}=test,{actor,tenant}=site.owner;
  const owner=createOwnerOperationsApi(pool);
  const input={bookingId,date,action:'reschedule',revision:0};
  const preview=await owner.preview(actor,tenant,input);
  assert.equal(preview.issue,null);
  const [option]=preview.options;
  assert.ok(option);
  assert.notEqual(option.start,fresh.quote.option.start);
  const changed=await owner.write(actor,tenant,{...input,option,idempotencyKey:randomUUID()});
  assert.equal(changed.receipt.objectId,bookingId);
  await page.reload();
  const newState=await stage('CONFIRMED','status');
  assert.deepEqual(newState.quote,fresh.quote);
  assert.equal(newState.currentAssignment.start,option.start);
  assert.equal(newState.currentAssignment.end,option.end);
  assert.equal(newState.currentAssignment.resourceId,option.resourceId);
  await page.getByText(/business updated your reservation/).waitFor();
  await inspect('rescheduled');
  const cancel={idempotencyKey:randomUUID(),bookingId,revision:1,action:'cancel',note:'Internal reason only'};
  await owner.write(actor,tenant,cancel);
  await page.reload();
  const closed=await stage('CANCELLED','status');
  assert.deepEqual(closed.quote,fresh.quote);
  assert.equal(closed.paymentId,fresh.paymentId);
  assert.equal(closed.reference,fresh.reference);
  assert.equal(JSON.stringify(closed).includes(cancel.note),false);
  await page.getByRole('heading',{name:'Booking cancelled'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Pay with test provider'}).count(),0);
  await inspect('cancelled');
  test.verify();
  const {rows}=await pool.query("select b.state,p.state as payment from public.bookings b join public.payments p "+
    "on p.booking_id=b.id and p.tenant_id=b.tenant_id where b.id=$1 and b.tenant_id=$2",[bookingId,tenant]);
  assert.deepEqual(rows,[{state:'cancelled',payment:'succeeded'}]);
}
