import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openDatabase} from './local-db.mjs';
const origin='http://127.0.0.1:4198';
const pool=await openDatabase(true);
async function browser(){
  const response=await fetch(origin+'/api/catalog'); assert.equal(response.status,200);
  const cookie=response.headers.getSetCookie()[0].split(';')[0];
  const catalog=await response.json();
  return {today:catalog.today, async api(path,body) {
    const response=await fetch(origin+'/api/'+path,{method:body===undefined?'GET':'POST',headers:{cookie,origin,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
    return {status:response.status,data:await response.json()};
  }};
}
const move=(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const selected=(day,homes=['aruba'],guests=2)=>({guests,legs:homes.map((home,i)=>({home,arrival:move(day,i*2),departure:move(day,i*2+2)}))});
const guest={name:'Test Traveller',email:'islands@example.test'};
async function ok(actor,path,body){const r=await actor.api(path,body);assert.equal(r.status,200,JSON.stringify(r.data));return r.data;}
async function request(actor,selection){const q=await ok(actor,'quote',selection);return {selection,version:q.version,attempt:randomUUID()};}
try{
  const a=await browser(),b=await browser();
  let day;
  for(let i=12;i<690;i+=12){
    const start=move(a.today,i),q=await ok(a,'quote',selected(start,['aruba','curacao','bonaire']));
    if(q.legs.every(l=>l.available)){day=start;break;}
  }
  assert.ok(day);
  const two=selected(day,['aruba','curacao']);
  const firstQuote=await ok(a,'quote',two);assert.equal(firstQuote.total,84000);
  const planned=await request(a,two);
  const otherLeg={guests:2,legs:[two.legs[1]]},other=await ok(b,'hold',await request(b,otherLeg));
  const before=(await pool.query('select count(*) n from public.bookings')).rows[0].n;
  assert.equal((await a.api('hold',planned)).status,409);
  assert.equal((await pool.query('select count(*) n from public.bookings')).rows[0].n,before);
  assert.equal((await ok(a,'quote',selected(day))).legs[0].available,true);
  console.log('PASS Second island conflict rolls back the whole itinerary and leaves first home free.');
  await ok(b,'trips/'+other.id+'/release',{});
  const contenders=await Promise.all([a.api('hold',planned),b.api('hold',await request(b,two))]);
  assert.deepEqual(contenders.map(r=>r.status).sort(),[200,409]);
  const aWins=contenders[0].status===200,owner=aWins?a:b,outsider=aWins?b:a,held=contenders.find(x=>x.status===200).data;
  assert.equal(held.state,'held');assert.equal(held.legs.length,2);
  if(aWins)assert.equal((await ok(a,'hold',planned)).expires,held.expires);
  assert.equal((await outsider.api('trips/'+held.id+'/confirm',guest)).status,404);
  console.log('PASS Two competing sessions produce one complete hold. The other session cannot confirm it.');
  const contained={guests:1,legs:[{home:'aruba',arrival:move(day,-1),departure:move(day,4)}]};
  assert.equal((await ok(owner,'quote',contained)).legs[0].available,false);
  assert.equal((await ok(owner,'quote',selected(move(day,2)))).legs[0].available,true);
  assert.equal((await owner.api('trips/'+held.id+'/confirm',{...guest,amount:1})).status,422);
  assert.equal((await owner.api('trips/'+held.id+'/confirm',{name:'',email:'bad'})).status,422);
  const ref='trips/'+held.id+'/confirm';
  // Force the simulator's second payment insert to conflict after the first stay
  // has passed through the normal confirmation writer in the same transaction.
  const second=held.legs[1];
  const blocker=(await pool.query(`insert into public.payments(tenant_id,booking_id,provider,provider_intent_id,state,amount,currency)
    select tenant_id,id,'staging_mock',$2,'failed',0,'USD' from public.bookings where id=$1 returning id`,[second.booking,'staging_mock:'+second.booking])).rows[0];
  try {
    assert.equal((await owner.api(ref,guest)).status,409);
    const rolledBack=await ok(owner,'trips');
    assert.ok(rolledBack.find(t=>t.id===held.id).legs.every(l=>l.state==='draft' && l.allocation==='held' && !l.payment));
    assert.equal((await pool.query("select count(*)::int n from public.payments where booking_id=$1",[held.legs[0].booking])).rows[0].n,0);
  } finally { await pool.query('delete from public.payments where id=$1',[blocker.id]); }
  console.log('PASS Second-stay payment failure rolls back the first payment, both confirmations, and hold consumption.');
  const [one,twoAgain]=await Promise.all([ok(owner,ref,guest),ok(owner,ref,guest)]);
  assert.equal(one.id,twoAgain.id);assert.equal(one.state,'confirmed');assert.equal(one.total,84000);
  assert.equal((await owner.api(ref,{...guest,name:'Changed'})).status,409);
  const facts=await pool.query(`select count(*)::int n,sum(p.amount)::int total,bool_and(b.state='confirmed' and r.status='consumed' and p.provider='staging_mock' and p.state='succeeded') valid from island_preview.legs l join public.bookings b on b.id=l.booking join public.payments p on p.booking_id=b.id join public.resource_reservations r on r.booking_id=b.id where l.trip=$1`,[held.id]);
  assert.deepEqual(facts.rows[0],{n:2,total:84000,valid:true});
  assert.equal((await ok(owner,'trips')).find(t=>t.id===one.id).state,'confirmed');
  console.log('PASS Two stays reconcile to two consumed allocations, two test payments totaling USD 840 and one itinerary on duplicate confirmation.');
  const expire=await ok(a,'hold',await request(a,selected(move(day,7))));
  await pool.query("update public.resource_reservations set expires_at=clock_timestamp()-interval '1 second' where booking_id=$1",[expire.legs[0].booking]);
  assert.equal((await a.api('trips/'+expire.id+'/confirm',guest)).status,409);
  assert.equal((await ok(a,'quote',selected(move(day,7)))).legs[0].available,true);
  assert.equal((await a.api('quote',selected(day,['curacao'],3))).status,422);
  const gap=selected(day,['aruba','curacao']);gap.legs[1].arrival=move(day,3);
  assert.equal((await a.api('quote',gap)).status,422);
  const impossible=selected(day);impossible.legs[0].departure='2030-02-31';
  assert.equal((await a.api('quote',impossible)).status,422);
  console.log('PASS Guest limits, invalid dates, split-stay continuity, expired holds and exact departure boundaries.');
} finally{await pool.end();}
