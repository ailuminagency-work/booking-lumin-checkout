import assert from 'node:assert/strict';
import {join} from 'node:path';
import {reconcile} from './wave7-reconciliation.mts';
import {body,button,field,heading,link,shown} from './wave8-browser-host.mts';
import {checkDetail,localMinute} from './wave8-reconciliation.mts';

// Use the actual website link from a lead who has no existing customer or
// booking. All mutations originate in the shipped browser clients.
export async function bookFromLead(test,harness,lead){
  const {page,context,guestReplies,save}=test;
  const {rows,pool,provider,check,proof,report}=harness;
  const site=rows.sites.detail,tenant=site.owner.tenant;
  assert.equal(lead.serviceId,site.service.id);
  await shown(body(page),'No matching confirmed booking yet.');
  const {name,email,phone}=lead;
  assert.equal((await pool.query('select 1 from public.customers where tenant_id=$1 and email=$2',[tenant,email])).rowCount,0);
  const [guest]=await Promise.all([context.waitForEvent('page'),link(page,'Open website in a new tab').click()]);
  const story={site,id:'shop',addonId:'paint',quantity:1,total:23750,bufferMinutes:0,contact:{name,email,phone}};
  const stage=async(action,phase)=>{
    await guest.locator('[data-testid=customer-runtime][data-phase='+phase+']').waitFor();
    const last=guestReplies.at(-1);
    assert.equal(last.action,action);
    assert.equal(last.data.phase,phase);
    return last.data;
  };
  try{
    assert.equal(await guest.getByRole('banner').innerText(),'Island detailing');
    assert.equal(guest.url(),site.origin+'/');
    await stage('status','CONFIGURE');
    const cover=guest.locator('.journey-photos figure img');
    assert.match(await cover.getAttribute('alt'),/^Sunset/);
    await guest.locator('.journey-calendar').waitFor();
    await field(guest,'Vehicle type').selectOption('suv');
    await field(guest,'Service location').selectOption('shop');
    await field(guest,'Paint Protection').check();
    const requested=new Intl.DateTimeFormat('en-US',{dateStyle:'full',timeZone:'UTC'}).format(new Date(lead.requestedDate+'T12:00:00Z'));
    const day=guest.getByRole('button',{name:requested,exact:true});
    if(!await day.count())await guest.getByRole('button',{name:'Next month'}).click();
    await day.click();
    assert.equal(await guest.locator('[data-field=date] input').inputValue(),lead.requestedDate);
    await button(guest,'Check availability').click();
    const options=guest.getByTestId('booking-option');
    await options.first().waitFor();
    const offered=(await stage('availability','CONFIGURE')).options;
    const index=offered.findIndex(o=>localMinute(o.start)===lead.requestedDate+'T09:00');
    assert.ok(index>=0);
    await options.nth(index).click();
    const quoted=await stage('quote','QUOTED');
    assert.deepEqual(quoted.quote.option,offered[index]);
    assert.equal(quoted.quote.due,story.total);
    await button(guest,'Hold selection').click();
    const held=await stage('hold','HELD');
    await reconcile(pool,story,held);
    await field(guest,'Full name').fill(name);
    await field(guest,'Email address').fill(email);
    await field(guest,'Phone number').fill(phone);
    await button(guest,'Review booking').click();
    const reviewed=await stage('customer','REVIEW');
    assert.deepEqual(reviewed.customer,story.contact);
    assert.deepEqual(reviewed.quote,quoted.quote);
    provider.defer(reviewed.quote.id);
    await button(guest,'Pay with test provider').click();
    const pending=await stage('pay','PROCESSING');
    assert.equal(pending.reference,null);
    assert.equal(await guest.getByTestId('booking-reference').count(),0);
    await button(page,'Refresh').click();
    await shown(body(page),'No matching confirmed booking yet.');
    assert.equal(await button(page,'Link booking').count(),0);
    const reference=await provider.finish(reviewed.quote.id);
    await button(guest,'Check status').click();
    assert.equal((await stage('status','CONFIRMED')).reference,reference);
    await guest.reload();
    const fresh=await stage('status','CONFIRMED');
    assert.equal(await guest.getByTestId('booking-reference').innerText(),reference);
    assert.equal(await guest.getByTestId('payment-id').innerText(),fresh.paymentId);
    assert.equal(guestReplies.filter(m=>m.action==='pay').length,1);
    const receipt=await reconcile(pool,story,fresh);
    assert.equal(receipt.reference,reference);
    await guest.screenshot({path:join(report,'lead-checkout-confirmed.png'),fullPage:true,animations:'disabled'});
    proof.leadBooking=receipt;
  }finally{await guest.close();}

  await button(page,'Refresh').click();
  const choices=field(body(page),'Confirmed booking');
  await choices.waitFor();
  const {bookingId,reference,paymentId}=proof.leadBooking;
  assert.deepEqual(await choices.locator('option:enabled').evaluateAll(options=>options.map(o=>o.value)),[bookingId]);
  await choices.selectOption(bookingId);
  const converted=await save('Link booking','convertLead');
  assert.equal(converted.state,'CONVERTED');
  assert.equal(converted.bookingId,bookingId);
  await page.reload();
  await shown(body(page),'CONVERTED');
  await link(body(page),reference).click();
  await checkDetail(page,{site,reference,paymentId,quote:{id:proof.leadBooking.quoteId,due:story.total},contact:story.contact},'Confirmed · Upcoming');
  await link(body(page),'View original lead').click();
  await heading(page,lead.name);
  await link(body(page),'View customer').click();
  await heading(page,lead.name);
  await link(body(page),reference).waitFor();
  await link(body(page),lead.name).waitFor();
  const result=await pool.query(
    "select l.customer_id,l.booking_id from lumin.owner_leads l join public.bookings b on b.tenant_id=l.tenant_id "+
    "and b.id=l.booking_id and b.customer_id=l.customer_id join public.customers c on c.tenant_id=l.tenant_id "+
    "and c.id=l.customer_id and c.email=l.email where l.id=$1 and l.tenant_id=$2 and l.state='CONVERTED' "+
    "and b.payment_id=$3 and b.state='confirmed'",[lead.id,tenant,paymentId]);
  assert.deepEqual(result.rows,[{customer_id:converted.customerId,booking_id:bookingId}]);
  check('New lead to published Checkout, hold, verified test payment, one confirmation, owner refresh, explicit conversion and persisted customer relationship');
}
