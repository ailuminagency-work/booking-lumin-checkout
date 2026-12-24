import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import type {MessageProvider,ReadyMessage,SendOutcome} from './message-providers';
import {messagingConfiguration} from './messaging-configuration';
import {createOutboundMessageWorker,type WorkerEvent} from './outbound-message-worker';

/**
 * The queue of messages on a real database, with providers that only write down
 * what they get: nothing is sent twice, lost or sent to somebody who must not
 * get it, also when several processes work side by side or one of them dies.
 * Messages about real bookings are in assistant.integration.ts.
 */
assert.equal(process.env.FLOW_TEST_DISPOSABLE,'1');assert.equal(process.env.LOCAL_HARNESS,'1');
assert.equal(process.env.PGHOST,'127.0.0.1');assert.match(process.env.PGDATABASE??'',/^lumin_/);
const pool=new Pool({max:12}),sql=async(text:string,values:unknown[]=[])=>(await pool.query(text,values)).rows;
const settings=messagingConfiguration({BOOKING_LUMIN_MESSAGING:'1',BOOKING_LUMIN_MESSAGING_SIMULATED:'1',BOOKING_LUMIN_MESSAGES_PER_ADDRESS_DAY:'2',BOOKING_LUMIN_MESSAGES_PER_BUSINESS_DAY:'60'},{staging:true})!;
let checks=0;
const check=async(name:string,work:()=>Promise<void>)=>{
  try{await work();checks++;}catch(error){console.error('FAIL '+name);throw error;}
};

async function business(){
  const [owner,tenant,service]=[randomUUID(),randomUUID(),randomUUID()];
  await sql("insert into auth.users(id,email) values($1::uuid,$1::text||'@example.test')",[owner]);
  await sql("insert into public.tenants(id,name,slug,timezone,currency) values($1::uuid,'Sunny Side','queue-'||$1::text,'America/New_York','USD')",[tenant]);
  await sql("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_OWNER')",[tenant,owner]);
  await sql("insert into public.services(id,tenant_id,archetype,name,currency) values($1,$2,'simple','Clean','USD')",[service,tenant]);
  return {owner,tenant,service};
}
type Business=Awaited<ReturnType<typeof business>>;
async function queue({owner,tenant,service}:Business,channel:'email'|'sms',address:string,over:{minutes?:number;body?:string}={}){
  const lead=randomUUID(),id=randomUUID();
  await sql("insert into lumin.owner_leads(id,tenant_id,service_id,name,email) values($1,$2,$3,'Maria','maria@guest.example')",[lead,tenant,service]);
  await sql(`insert into lumin.outbound_messages(id,tenant_id,approved_by,channel,lead_id,recipient_name,address,address_hint,address_hash,sender_name,reply_to,subject,body,send_before)
    values($1,$2,$3,$4,$5,'Maria',$6,$7,$8,'Sunny Side via Booking Lumin',$9,$10,$11,clock_timestamp()+make_interval(mins=>$12))`,
    [id,tenant,owner,channel,lead,address,settings.hint(address),settings.hash(channel,address),channel==='email'?'hello@sunny.example':null,channel==='email'?'Your request':null,over.body??'Hello Maria',over.minutes??60]);
  return id;
}
/** What only a test may do: write rows as if they had come about by themselves, or in the past. */
const force=(statements:string)=>pool.query('begin;set local session_replication_role=replica;'+statements+';commit');
/** A booking from the website, confirmed so many hours ago and starting in so many. */
async function booked({tenant,service}:Business,confirmed:number,start:number){
  const id=randomUUID(),none={amount:0,currency:'USD'},total={...none,amount:12000},pricing=JSON.stringify({lines:[],subtotal:total,tax:none,deposit:none,total});
  await force(`insert into public.bookings(id,tenant_id,reference,state,slot_start,slot_end,pricing,idempotency_key)
      values('${id}','${tenant}','LMN-${id.slice(0,8)}','confirmed',now()+interval '${start} hours',now()+interval '${start+1} hours','${pricing}','queue-${id}');
    insert into public.booking_state_history(booking_id,to_state,at) values('${id}','confirmed',now()-interval '${confirmed} hours');
    insert into lumin.website_allocations(booking_id,tenant_id,payment_id,customer_id,customer_snapshot,answers_snapshot,service_id,site_id,version_id,quote_id,hold_id,units,starts_at,ends_at,occupied_start,occupied_end)
      select id,tenant_id,id,id,'{"name":"Maria","email":"${id}@guest.example"}','{}','${service}',id,id,id,id,1,slot_start,slot_end,slot_start,slot_end from public.bookings where id='${id}'`);
  return id;
}
/** The automatic messages of a business: the confirmation, and a reminder one day before. */
const rules=({tenant}:Business,words:string)=>sql(`insert into public.tenant_notification_planner_configs(tenant_id,revision,config) values($1,1,$2)
  on conflict(tenant_id) do update set revision=tenant_notification_planner_configs.revision+1,config=excluded.config`,[tenant,{tenantId:tenant,locale:'en-US',timezone:'America/New_York',sender:{},
    events:[{event:'booking.confirmed',channels:['email']}],reminders:[{id:'day',offsetMinutes:1440,channels:['email']}],
    templates:['booking.confirmed','reminder'].map(trigger=>({trigger,channel:'email',locale:'en-US',subject:trigger,body:words}))}]);
const state=async(id:string)=>(await sql("select state,problem,attempts,address,provider,provider_message_id from lumin.outbound_messages where id=$1",[id]))[0]!;
const brief=async(id:string)=>{const {state:now,problem}=await state(id);return problem?now+' '+problem:now;};

class Post implements MessageProvider {
  readonly name='test';got:ReadyMessage[]=[];
  constructor(private readonly answer:(message:ReadyMessage,number:number)=>SendOutcome|Promise<SendOutcome>=()=>({outcome:'sent',providerMessageId:'ok'})){}
  async send(message:ReadyMessage){this.got.push(message);return this.answer(message,this.got.length);}
}
const events:WorkerEvent[]=[];
const worker=(email:Post|null,sms:Post|null=null,over={})=>createOutboundMessageWorker(pool,settings,{log:event=>events.push(event),providers:{email,sms},rest:async()=>{},...over});
const mail=()=>randomUUID()+'@guest.example';

await check('an approved message leaves as it was approved, and its address is forgotten afterwards',async()=>{
  const a=await business(),address=mail(),id=await queue(a,'email',address),text=await queue(a,'sms','+13055550111'),email=new Post(),sms=new Post();
  await worker(email,sms).tick();
  assert.deepEqual(email.got,[{id,address,senderName:'Sunny Side via Booking Lumin',replyTo:'hello@sunny.example',subject:'Your request',body:'Hello Maria'}]);
  assert.deepEqual([sms.got.length,sms.got[0]!.subject],[1,null]);
  assert.deepEqual(await state(id),{state:'sent',problem:null,attempts:1,address:null,provider:'test',provider_message_id:'ok'});
  assert.equal(await brief(text),'sent');
  await worker(email,sms).tick();
  assert.equal(email.got.length+sms.got.length,2);
});
await check('several processes send every message once',async()=>{
  const a=await business(),ids=await Promise.all(Array.from({length:40},()=>queue(a,'email',mail()))),posts=[1,2,3,4].map(()=>new Post(async()=>{await new Promise(resolve=>setTimeout(resolve,5));return {outcome:'sent',providerMessageId:null};}));
  await Promise.all(posts.map(post=>worker(post).tick()));
  const got=posts.flatMap(post=>post.got.map(message=>message.id));
  assert.deepEqual([...got].sort(),[...ids].sort());
  assert.ok(posts.filter(post=>post.got.length>0).length>1,'the work was shared');
});
await check('nobody gets another message after opting out, from any business',async()=>{
  const [a,b]=[await business(),await business()],first=await queue(a,'sms','+13055550122'),post=new Post(()=>({outcome:'failed',problem:'OPTED_OUT'}));
  await worker(null,post).tick();
  const second=await queue(b,'sms','+13055550122');
  await worker(null,post).tick();
  assert.deepEqual([await brief(first),await brief(second),post.got.length],['failed OPTED_OUT','failed OPTED_OUT',1]);
});
await check('a provider that is down is asked again with the same key',async()=>{
  const id=await queue(await business(),'email',mail()),post=new Post((_message,number)=>number<3?{outcome:'retry',seconds:30}:{outcome:'sent',providerMessageId:'late'});
  for(let round=0;round<3;round++){
    await worker(post).tick();
    await sql("update lumin.outbound_messages set available_at=clock_timestamp() where id=$1 and state='queued'",[id]);
  }
  assert.deepEqual([post.got.map(message=>message.id),(await state(id)).attempts,await brief(id)],[[id,id,id],3,'sent']);
});
await check('a process that dies leaves one email that is repeated and one text that is not',async()=>{
  const a=await business(),email=await queue(a,'email',mail()),text=await queue(a,'sms','+13055550133');
  // The process has taken both, and is never heard of again.
  for(const channel of ['email','sms'])await sql('select lumin.next_outbound_message($1,$2,60,5,200,2000)',[channel,randomUUID()]);
  const post=[new Post(),new Post()] as const;
  await worker(...post).tick();
  assert.deepEqual([post[0].got.length,post[1].got.length],[0,0]);
  await sql("update lumin.outbound_messages set lease_until=clock_timestamp()-interval '1 second' where id=any($1::uuid[])",[[email,text]]);
  await worker(...post).tick();
  assert.deepEqual([post[0].got.map(message=>message.id),post[1].got.length,await brief(email),await brief(text)],[[email],0,'sent','unconfirmed UNKNOWN_OUTCOME']);
});
await check('limits, late messages and stopped businesses are respected at the moment of sending',async()=>{
  const [a,blocked,left]=[await business(),await business(),await business()],same=mail(),post=new Post();
  const three=[await queue(a,'email',same),await queue(a,'email',same),await queue(a,'email',same)],late=await queue(a,'email',mail(),{minutes:-1}),stopped=await queue(blocked,'email',mail()),former=await queue(left,'email',mail());
  await sql('update lumin.assistant_profiles set sending_blocked=true where tenant_id=$1',[blocked.tenant]);
  await sql("update public.tenant_members set role='BUSINESS_STAFF' where tenant_id=$1",[left.tenant]);
  await worker(post).tick();
  assert.deepEqual((await Promise.all(three.map(brief))).sort(),['queued','sent','sent']);
  assert.deepEqual([await brief(late),await brief(stopped),await brief(former),post.got.length],['expired TOO_LATE','failed NOT_ALLOWED','failed NOT_ALLOWED',2]);
});
await check('a business that has reached its limit holds up nobody behind it',async()=>{
  const [a,b]=[await business(),await business()],many=await Promise.all(Array.from({length:120},()=>queue(a,'email',mail()))),behind=await queue(b,'email',mail()),post=new Post();
  await worker(post).tick();
  const states=await Promise.all(many.map(brief));
  assert.deepEqual([states.filter(now=>now==='sent').length,states.filter(now=>now==='queued').length,await brief(behind)],[60,60,'sent']);
  await sql("delete from lumin.outbound_messages where tenant_id=$1 and state='queued'",[a.tenant]);
});
await check('new words take the place of what waits, and nobody goes without because the planner looks no further back',async()=>{
  const a=await business(),first=await queue(await business(),'email',mail()),post=new Post();
  await rules(a,'Old words');
  const [late,early]=[await booked(a,5,22.5),await booked(a,2,23.9)];
  // The sender is refused at the first message, so everything behind it waits. After an hour and a half one of the two bookings is too old for both messages.
  await worker(new Post(()=>({outcome:'account',reason:'suspended'}))).tick();
  assert.deepEqual(await sql("select state,attempts,count(*)::integer as n from lumin.outbound_messages where tenant_id=$1 group by 1,2",[a.tenant]),[{state:'queued',attempts:0,n:4}]);
  await force(`update public.bookings set slot_start=slot_start-interval '90 minutes' where tenant_id='${a.tenant}';
    update lumin.outbound_messages set booking_start=booking_start-interval '90 minutes' where tenant_id='${a.tenant}';
    update public.booking_state_history set at=at-interval '90 minutes' where booking_id in ('${late}','${early}')`);
  await rules(a,'New words');
  await sql('update lumin.outbound_messages set available_at=clock_timestamp() where id=$1',[first]);
  await worker(post).tick();
  assert.deepEqual(post.got.filter(({id})=>id!==first).map(({address,subject,body})=>[address.startsWith(late)?'late':'early',subject,body.split('\n')[0]]).sort(),
    [['early','booking.confirmed','New words'],['early','reminder','New words'],['late','booking.confirmed','Old words'],['late','reminder','Old words']]);
});
await check('a refused account keeps the queue',async()=>{
  const a=await business(),ids=[await queue(a,'email',mail()),await queue(a,'email',mail())],post=new Post(()=>({outcome:'account',reason:'invalid_api_key'})),run=worker(post);
  await run.tick();await run.tick();
  assert.deepEqual([post.got.length,(await Promise.all(ids.map(brief)))],[1,['queued','queued']]);
  await sql("update lumin.outbound_messages set available_at=clock_timestamp() where id=any($1::uuid[])",[ids]);
  const fixed=new Post();
  await worker(fixed).tick();
  assert.equal(fixed.got.length,2);
});
await check('a start sends without being asked, and a stop ends it',async()=>{
  const id=await queue(await business(),'email',mail()),post=new Post(),run=worker(post);
  run.start();run.start();
  for(let wait=0;wait<80&&await brief(id)!=='sent';wait++)await new Promise(resolve=>setTimeout(resolve,100));
  assert.equal(await brief(id),'sent');
  await run.stop();
  const next=await queue(await business(),'email',mail());
  await new Promise(resolve=>setTimeout(resolve,200));
  assert.equal(await brief(next),'queued');
  await worker(post).tick();
});
await check('old texts are erased by the same worker',async()=>{
  const id=await queue(await business(),'email',mail(),{body:'Private words'});
  await worker(new Post()).tick();
  // Only a test can turn back time: a finished message cannot be changed.
  await assert.rejects(sql("update lumin.outbound_messages set finished_at=clock_timestamp()-interval '91 days' where id=$1",[id]),{code:'55000'});
  await sql('alter table lumin.outbound_messages disable trigger outbound_messages_fixed_once_written');
  await sql("update lumin.outbound_messages set finished_at=clock_timestamp()-interval '91 days' where id=$1",[id]);
  await sql('alter table lumin.outbound_messages enable trigger outbound_messages_fixed_once_written');
  await worker(new Post()).tick();
  assert.deepEqual((await sql('select body,subject,recipient_name,state from lumin.outbound_messages where id=$1',[id]))[0],{body:null,subject:null,recipient_name:null,state:'sent'});
});
assert.deepEqual(events.filter(event=>event.event==='outbound_worker_failed'),[]);
assert.doesNotMatch(JSON.stringify(events),/guest\.example|305555|Maria|Hello/);
console.log('PASS the queue of emails and texts: '+checks+' checks');
await pool.end();
