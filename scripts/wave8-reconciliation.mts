import assert from 'node:assert/strict';
import {formatMoney} from '@lumin/contracts';
import {body,link,heading,shown} from './wave8-browser-host.mts';

// Fixture businesses are in Aruba (UTC-04 all year), browser timezone is UTC.
// Check the same instant using a clock independent of the Portal formatter.
export function localMinute(instant,offset=0){
  return new Date(Date.parse(instant)+offset*60000-4*3600000).toISOString().slice(0,16);
}

export async function record(pool,item,state,phase,actions){
  const ids=[item.tenantId,item.id];
  const {rows}=await pool.query(
    "select b.state,b.customer_id,b.slot_start,b.slot_end,b.pricing,p.id,p.state payment,p.amount,p.currency,"+
    "x.resource_id,x.quote_id,x.version_id,x.starts_at,x.ends_at,h.status capacity,r.status unit,"+
    "r.slot_start occupied_start,r.slot_end occupied_end,f.* from public.bookings b "+
    "join lumin.website_allocations x on x.booking_id=b.id and x.tenant_id=b.tenant_id "+
    "join public.payments p on p.id=b.payment_id and p.booking_id=b.id and p.tenant_id=b.tenant_id "+
    "join public.resource_reservations r on r.id=x.reservation_id and r.booking_id=b.id and r.tenant_id=b.tenant_id "+
    "left join public.capacity_holds h on h.id=x.hold_id and h.booking_id=b.id and h.tenant_id=b.tenant_id "+
    "left join lumin.owner_fulfillment f on f.booking_id=b.id and f.tenant_id=b.tenant_id where b.tenant_id=$1 and b.id=$2",ids);
  assert.equal(rows.length,1);
  const row=rows[0];
  assert.equal(row.state,state);
  assert.equal(row.phase??'UPCOMING',phase);
  assert.equal(row.revision??0,actions.length);
  assert.equal(row.customer_id,item.customerId);
  assert.equal(row.id,item.paymentId);
  assert.equal(row.payment,'succeeded');
  assert.equal(row.currency,'USD');
  assert.equal(Number(row.amount),item.quote.due);
  assert.equal(row.pricing.total.amount,item.quote.total);
  assert.equal(row.pricing.deposit.amount,item.quote.deposit);
  assert.equal(row.pricing.total.amount+row.pricing.deposit.amount,item.quote.due);
  assert.equal(row.quote_id,item.quote.id);
  assert.equal(row.version_id,item.site.initial.activeVersionId);
  assert.equal(row.resource_id,item.resourceId);
  assert.equal(+row.slot_start,Date.parse(item.start));
  assert.equal(+row.slot_end,Date.parse(item.end));
  assert.deepEqual([row.starts_at,row.ends_at],[row.slot_start,row.slot_end]);
  const expected=state==='cancelled'?'released':'consumed';
  assert.equal(row.unit,expected);
  assert.equal(row.capacity,item.capacityHoldId?expected:null);
  const events=await pool.query('select action,actor_id,revision from lumin.operation_history where tenant_id=$1 and booking_id=$2 order by revision',ids);
  assert.deepEqual(events.rows,actions.map((action,i)=>({action,actor_id:item.site.owner.actor,revision:i+1})));
  return row;
}

export async function checkDetail(page,item,status){
  await heading(page,item.reference);
  const detail=body(page);
  await shown(detail,status);
  const content=await detail.innerText();
  for(const expected of [item.contact.name,item.contact.email,item.contact.phone,item.site.service.name,'Succeeded','Activity',
    (item.quote.due/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})])
    assert.ok(content.includes(expected),'Detail missing '+expected);
  const references=detail.getByText('Payment and Journey references',{exact:true});
  await references.click();
  for(const id of [item.paymentId,item.quote.id,item.site.initial.activeVersionId])await shown(detail,id);
  await references.click();
}

export async function checkReceipt(page,item){
  const detail=body(page),title=detail.getByText('Receipts and confirmations',{exact:true});
  await title.click();
  await shown(detail,'Simulated payment');
  const [file]=await Promise.all([
    page.waitForEvent('download',{timeout:8000}),
    detail.getByRole('button',{name:'Download test receipt',exact:true}).click(),
  ]);
  assert.equal(file.suggestedFilename(),'booking-test-receipt-'+item.id+'.txt');
  const chunks=[];
  for await(const chunk of await file.createReadStream())chunks.push(chunk);
  const receipt=Buffer.concat(chunks).toString('utf8');
  for(const line of ['BOOKING TEST RECEIPT','STAGING / SIMULATED PAYMENT','Booking ID: '+item.id,
    'Recorded simulated payment: '+formatMoney({amount:item.quote.due,currency:'USD'})])
    assert.ok(receipt.split('\n').includes(line),'Receipt missing '+line);
  for(const privateValue of [item.contact.email,item.contact.phone])assert.ok(!receipt.includes(privateValue));
  await detail.getByRole('button',{name:'Refresh confirmation receipts',exact:true}).click();
  const table=detail.getByRole('table',{name:'Recorded confirmation receipts for this booking',exact:true});
  await table.waitFor();
  assert.equal(await table.getByText('No successful-send receipt recorded',{exact:true}).count(),2);
  await detail.getByRole('button',{name:'Refresh recorded-send history',exact:true}).click();
  await shown(detail,'No successful-send receipt history is recorded for this booking.');
  await title.click();
}

export async function projections(page,item,state){
  await link(body(page),item.contact.name).click();
  await heading(page,item.contact.name);
  const row=page.getByTestId('booking-'+item.id);
  await shown(row,state+' · '+state);
  assert.match(await row.innerText(),/Succeeded/);
  await link(row,item.reference).click();
  await heading(page,item.reference);
  await link(body(page),'View on calendar').click();
  const event=page.locator('button.calendar-event').filter({hasText:state}).filter({hasText:item.site.service.name});
  await event.waitFor();
  assert.equal(new URL(page.url()).searchParams.get('date'),localMinute(item.start).slice(0,10));
  await page.reload();
  await event.click();
  const popup=page.getByRole('dialog');
  await shown(popup,item.id);
  await shown(popup,state);
  await link(popup,'Open booking').click();
  await heading(page,item.reference);
}
