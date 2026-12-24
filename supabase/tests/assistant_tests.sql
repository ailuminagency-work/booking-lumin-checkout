-- Disposable local PostgreSQL only. All synthetic rows roll back.
\set ON_ERROR_STOP on
begin;
create function pg_temp.assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL: %',label; end if; end $$;
create function pg_temp.reject(statement text,expected text) returns void language plpgsql as $$
begin
  begin execute statement;
  exception when others then if sqlstate=expected then return; end if; raise exception 'FAIL % instead of % for: %',sqlstate,expected,statement; end;
  raise exception 'FAIL accepted forbidden operation: %',statement;
end $$;
create function pg_temp.id(n integer) returns uuid language sql immutable as $$
select ('a5000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.hash(v text) returns text language sql immutable as $$ select encode(sha256(convert_to(v,'UTF8')),'hex') $$;
grant execute on all functions in schema pg_temp to public;

insert into auth.users(id,email) values
 (pg_temp.id(1),'assistant-owner-a@example.test'),(pg_temp.id(2),'assistant-second-owner-a@example.test'),
 (pg_temp.id(3),'assistant-staff-a@example.test'),(pg_temp.id(4),'assistant-owner-b@example.test');
insert into public.tenants(id,name,slug,timezone,currency) values
 (pg_temp.id(10),'Assistant A','assistant-fixture-a','America/Aruba','USD'),(pg_temp.id(11),'Assistant B','assistant-fixture-b','UTC','USD');
insert into public.tenant_members(tenant_id,user_id,role) values
 (pg_temp.id(10),pg_temp.id(1),'BUSINESS_OWNER'),(pg_temp.id(10),pg_temp.id(2),'BUSINESS_OWNER'),
 (pg_temp.id(10),pg_temp.id(3),'BUSINESS_STAFF'),(pg_temp.id(11),pg_temp.id(4),'BUSINESS_OWNER');

-- 1. Every business has its own assistant from the moment it exists.
select pg_temp.assert((select count(*)=2 and count(distinct model_label)=2 and bool_and(revision=0 and enabled and name='Lumin' and not share_contact_details)
  from lumin.assistant_profiles where tenant_id in (pg_temp.id(10),pg_temp.id(11))),'each new business gets one private assistant');
select pg_temp.assert(not exists(select from public.tenants t where not exists(select from lumin.assistant_profiles p where p.tenant_id=t.id)),
  'no business is without an assistant');
select pg_temp.assert(not exists(select from public.audit_events where tenant_id in (pg_temp.id(10),pg_temp.id(11))),'creating it writes no audit row');

-- 2. Who can reach the tables at all.
do $$ declare r text; tab text; begin
 foreach tab in array array['assistant_profiles','assistant_notes','assistant_conversations','assistant_turns','assistant_messages',
   'assistant_proposals','assistant_usage','assistant_platform_usage','outbound_messages','message_suppressions'] loop
  perform pg_temp.assert((select relrowsecurity and relforcerowsecurity from pg_class where oid=('lumin.'||tab)::regclass),tab||' forces row level security');
  foreach r in array array['anon','authenticated','service_role'] loop
   perform pg_temp.assert(not has_table_privilege(r,'lumin.'||tab,'SELECT') and not has_table_privilege(r,'lumin.'||tab,'INSERT')
     and not has_any_column_privilege(r,'lumin.'||tab,'UPDATE') and not has_table_privilege(r,'lumin.'||tab,'DELETE')
     and not has_table_privilege(r,'lumin.'||tab,'TRUNCATE'),r||' has no direct access to '||tab);
  end loop;
  perform pg_temp.assert(not has_table_privilege('lumin_assistant','lumin.'||tab,'TRUNCATE'),'the assistant role cannot empty '||tab);
 end loop;
 perform pg_temp.assert(not has_table_privilege('lumin_assistant','lumin.message_suppressions','SELECT'),'opt-outs are not listable');
 perform pg_temp.assert((select not rolbypassrls and not rolsuper and not rolcanlogin from pg_roles where rolname='lumin_assistant'),
   'the assistant role obeys row level security');
 perform pg_temp.assert(not exists(select from pg_auth_members where member in ('anon'::regrole,'authenticated'::regrole,'service_role'::regrole)),
   'the API roles belong to no other role, or 0024 stops the next database on this server');
 perform pg_temp.assert(not has_table_privilege('lumin_assistant','public.bookings','SELECT') and not has_table_privilege('lumin_assistant','public.tenants','UPDATE'),
   'the assistant role cannot touch business tables');
 foreach r in array array['anon','authenticated'] loop
  perform pg_temp.assert(not exists(select from pg_proc p where p.pronamespace='lumin'::regnamespace
    and (p.proname like 'assistant\_%' or p.proname like '%outbound%' or p.proname like '%automatic\_message%' or p.proname like 'erase\_old%')
    and has_function_privilege(r,p.oid,'EXECUTE')),r||' cannot call assistant functions');
 end loop;
end $$;

-- 3. Nothing is visible before the owner has been checked, and only an owner passes.
set local role service_role;
set local role lumin_assistant;
select pg_temp.assert((select count(*)=0 from lumin.assistant_profiles),'no scope, no rows');
select pg_temp.reject(format('select lumin.assistant_scope(%L,%L)',pg_temp.id(3),pg_temp.id(10)),'42501');
select pg_temp.reject(format('select lumin.assistant_scope(%L,%L)',pg_temp.id(4),pg_temp.id(10)),'42501');
select pg_temp.reject('select lumin.assistant_snapshot()','42501');
select pg_temp.reject(format('insert into lumin.assistant_notes(tenant_id,id,title,body,source) values(%L,%L,''x'',''y'',''owner'')',pg_temp.id(10),pg_temp.id(20)),'42501');
select pg_temp.assert(lumin.assistant_scope(pg_temp.id(1),pg_temp.id(10))='{"name":"Assistant A","type":null,"sites":[],"timezone":"America/Aruba","currency":"USD"}'::jsonb,
  'the scope returns the business');
select pg_temp.assert((select count(*)=1 and min(tenant_id::text)=pg_temp.id(10)::text from lumin.assistant_profiles),'one business is visible');

-- 4. A whole conversation of owner 1.
insert into lumin.assistant_notes(tenant_id,id,title,body,source) values(pg_temp.id(10),pg_temp.id(20),'Parking','Behind the shop','owner');
insert into lumin.assistant_conversations(tenant_id,id,actor_id,title) values(pg_temp.id(10),pg_temp.id(30),pg_temp.id(1),'Setup');
insert into lumin.assistant_turns(tenant_id,id,actor_id,conversation_id,number,mode,request,lease_token,lease_until)
 values(pg_temp.id(10),pg_temp.id(40),pg_temp.id(1),pg_temp.id(30),1,'act','Hello',pg_temp.id(99),clock_timestamp()+interval '1 minute');
insert into lumin.assistant_messages(tenant_id,actor_id,conversation_id,sequence,turn_id,role,content)
 values(pg_temp.id(10),pg_temp.id(1),pg_temp.id(30),1,pg_temp.id(40),'user','[{"b":1,  "a":2}]');
select pg_temp.assert((select content::text='[{"b":1,  "a":2}]' from lumin.assistant_messages),'messages come back byte for byte');
select pg_temp.reject('update lumin.assistant_messages set role=''assistant''','42501');
select pg_temp.reject(format('insert into lumin.assistant_turns(tenant_id,id,actor_id,conversation_id,number,mode,lease_token,lease_until) values(%L,%L,%L,%L,2,''act'',%L,now())',
  pg_temp.id(10),pg_temp.id(41),pg_temp.id(1),pg_temp.id(30),pg_temp.id(99)),'23505');
create function pg_temp.propose(n integer,num integer) returns void language sql as $$
 insert into lumin.assistant_proposals(id,tenant_id,actor_id,conversation_id,turn_id,number,tool_use_id,view,steps,digest,expires_at)
 values(pg_temp.id(n),lumin.assistant_tenant(),lumin.assistant_actor(),pg_temp.id(30),pg_temp.id(40),num,'toolu_'||n,'{"title":"T"}','[{"kind":"notes.save"}]',
  pg_temp.hash(n::text),clock_timestamp()+interval '1 day') $$;
select pg_temp.propose(50,1),pg_temp.propose(51,2),pg_temp.propose(52,3);

-- 5. A proposal cannot change, and is decided once.
select pg_temp.reject(format('update lumin.assistant_proposals set view=''{}'' where id=%L',pg_temp.id(50)),'42501');
select pg_temp.reject(format('update lumin.assistant_proposals set status=''applied'',decided_at=now(),decided_by=%L where id=%L',pg_temp.id(1),pg_temp.id(50)),'23514');
select pg_temp.reject(format('update lumin.assistant_proposals set problem=''{}'' where id=%L',pg_temp.id(50)),'55000');
update lumin.assistant_proposals set status='applied',decided_at=clock_timestamp(),decided_by=pg_temp.id(1),receipt='{"at":"x"}',
  objects=jsonb_build_object(pg_temp.id(60),pg_temp.id(61)) where id=pg_temp.id(50);
select pg_temp.reject(format('update lumin.assistant_proposals set status=''rejected'' where id=%L',pg_temp.id(50)),'55000');
select pg_temp.reject(format('update lumin.assistant_proposals set receipt=''{"at":"y"}'' where id=%L',pg_temp.id(50)),'55000');
select lumin.assistant_audit('applied',pg_temp.id(50));
select pg_temp.reject(format('select lumin.assistant_audit(''applied'',%L)',pg_temp.id(51)),'22023');

-- 6. The second owner of the same business: shared notes, separate conversations.
select lumin.assistant_scope(pg_temp.id(2),pg_temp.id(10));
select pg_temp.assert((select count(*)=1 from lumin.assistant_notes),'owners share notes');
select pg_temp.assert((select count(*)=0 from lumin.assistant_conversations) and (select count(*)=0 from lumin.assistant_turns)
  and (select count(*)=0 from lumin.assistant_messages) and (select count(*)=0 from lumin.assistant_proposals),'conversations are private to their owner');
select pg_temp.reject(format('insert into lumin.assistant_messages(tenant_id,actor_id,conversation_id,sequence,turn_id,role,content) values(%L,%L,%L,2,%L,''user'',''[]'')',
  pg_temp.id(10),pg_temp.id(2),pg_temp.id(30),pg_temp.id(40)),'23503');
select pg_temp.reject(format('select lumin.assistant_audit(''applied'',%L)',pg_temp.id(51)),'22023');

-- 7. Another business: sees nothing, changes nothing, and may use the same ids.
select lumin.assistant_scope(pg_temp.id(4),pg_temp.id(11));
select pg_temp.assert((select count(*)=0 from lumin.assistant_notes) and (select count(*)=0 from lumin.assistant_conversations)
  and (select count(*)=0 from lumin.assistant_proposals) and (select count(*)=0 from lumin.assistant_messages),'nothing of another business is visible');
do $$ declare n integer; begin
 update lumin.assistant_notes set title='taken over'; get diagnostics n=row_count; perform pg_temp.assert(n=0,'foreign notes cannot be changed');
 delete from lumin.assistant_conversations; get diagnostics n=row_count; perform pg_temp.assert(n=0,'foreign conversations cannot be deleted');
end $$;
select pg_temp.reject(format('insert into lumin.assistant_notes(tenant_id,id,title,body,source) values(%L,%L,''x'',''y'',''owner'')',pg_temp.id(10),pg_temp.id(21)),'42501');
insert into lumin.assistant_conversations(tenant_id,id,actor_id,title) values(pg_temp.id(11),pg_temp.id(30),pg_temp.id(4),'Same id, other business');
insert into lumin.assistant_notes(tenant_id,id,title,body,source) values(pg_temp.id(11),pg_temp.id(20),'Same id','Other business','owner');

-- 8. Deleting a conversation removes what was said and keeps what was decided.
select lumin.assistant_scope(pg_temp.id(1),pg_temp.id(10));
delete from lumin.assistant_conversations where id=pg_temp.id(30);
select pg_temp.assert((select count(*)=0 from lumin.assistant_turns) and (select count(*)=0 from lumin.assistant_messages),'words are gone');
select pg_temp.assert((select count(*)=3 and bool_and(conversation_id is null) and count(receipt)=1 from lumin.assistant_proposals),'decisions stay on record');
reset role;
select pg_temp.assert((select count(*)=1 from lumin.assistant_conversations where id=pg_temp.id(30)),'the other business kept its conversation');
select pg_temp.assert((select count(*)=1 and min(data->>'section')='assistant' and min(data::text) !~ 'title|Parking' from public.audit_events
  where tenant_id=pg_temp.id(10)),'one audit row without words');

-- 9. Messages. Bookings are fixtures, so their own state machine is bypassed for the insert only.
set local session_replication_role=replica;
insert into public.bookings(id,tenant_id,reference,state,slot_start,slot_end,idempotency_key) values
 (pg_temp.id(70),pg_temp.id(10),'ASSIST-70','confirmed',now()+interval '2 days',now()+interval '2 days 1 hour','assistant-fixture-70'),
 (pg_temp.id(71),pg_temp.id(11),'ASSIST-71','confirmed',now()+interval '2 days',now()+interval '2 days 1 hour','assistant-fixture-71');
set local session_replication_role=origin;
create function pg_temp.queue(n integer,ch text,who text,booking integer default 70,late interval default interval '1 day') returns void language sql as $$
 insert into lumin.outbound_messages(id,tenant_id,approved_by,channel,booking_id,booking_state,booking_start,recipient_name,address,address_hint,
   address_hash,sender_name,subject,body,send_before)
 values(pg_temp.id(n),lumin.assistant_tenant(),lumin.assistant_actor(),ch,pg_temp.id(booking),'confirmed',now()+interval '2 days','Ana',who,'a***',
   pg_temp.hash(who),'Assistant A',case when ch='email' then 'Hello' end,'See you',clock_timestamp()+late) $$;
create function pg_temp.next(ch text,address integer default 100,business integer default 100,platform integer default 100) returns jsonb language sql as $$
 select lumin.next_outbound_message(ch,pg_temp.id(98),60,address,business,platform) $$;
create function pg_temp.state(n integer) returns text language sql security definer as $$
 select state||coalesce(' '||problem,'') from lumin.outbound_messages where id=pg_temp.id(n) $$;
set local role lumin_assistant;
select pg_temp.queue(80,'email','one@example.test'),pg_temp.queue(81,'sms','+12025550101');
select pg_temp.reject(format('select pg_temp.queue(82,''email'',''two@example.test'',71)'),'23503');
select pg_temp.reject(format('update lumin.outbound_messages set state=''sent'' where id=%L',pg_temp.id(80)),'55000');
select pg_temp.reject(format('update lumin.outbound_messages set body=''changed'' where id=%L',pg_temp.id(80)),'42501');
select pg_temp.reject('select lumin.next_outbound_message(''email'',gen_random_uuid(),60,1,1,1)','42501');
set local role service_role;
select pg_temp.assert(pg_temp.next('email')->>'address'='one@example.test','the worker gets the approved address');
select pg_temp.assert(pg_temp.next('email') is null,'a message is handed out once');
select pg_temp.assert(not lumin.settle_outbound_message(pg_temp.id(80),pg_temp.id(97),'sent',null,'resend','m1',null),'only the holder may settle');
select pg_temp.assert(lumin.settle_outbound_message(pg_temp.id(80),pg_temp.id(98),'sent',null,'resend','m1',null),'sent');
select pg_temp.assert(not lumin.settle_outbound_message(pg_temp.id(80),pg_temp.id(98),'failed','REFUSED','resend',null,null),'final is final');
select pg_temp.assert(pg_temp.next('sms')->>'body'='See you','texts are separate');
select pg_temp.assert(lumin.settle_outbound_message(pg_temp.id(81),pg_temp.id(98),'failed','OPTED_OUT','twilio',null,null),'opt-out recorded');
reset role;
select pg_temp.assert(pg_temp.state(80)='sent' and pg_temp.state(81)='failed OPTED_OUT','outcomes');
select pg_temp.assert((select bool_and(address is null and body is not null) from lumin.outbound_messages),'addresses are erased, the text stays for the record');
select pg_temp.reject(format('update lumin.outbound_messages set state=''queued'',finished_at=null where id=%L',pg_temp.id(80)),'55000');
select lumin.assistant_scope(pg_temp.id(1),pg_temp.id(10));
select pg_temp.queue(83,'sms','+12025550101'),pg_temp.queue(84,'email','late@example.test',70,interval '-1 minute'),
 pg_temp.queue(85,'email','changed@example.test'),pg_temp.queue(86,'email','cancelled@example.test');
update lumin.outbound_messages set state='cancelled',problem='CANCELLED',finished_at=clock_timestamp(),address=null where id=pg_temp.id(86);
select pg_temp.assert(pg_temp.next('sms') is null and pg_temp.state(83)='failed OPTED_OUT','an opted-out number never gets another text');
set local session_replication_role=replica;
update public.bookings set slot_start=slot_start+interval '1 day',slot_end=slot_end+interval '1 day' where id=pg_temp.id(70);
set local session_replication_role=origin;
select pg_temp.assert(pg_temp.next('email') is null and pg_temp.state(84)='expired TOO_LATE' and pg_temp.state(85)='failed BOOKING_CHANGED'
  and pg_temp.state(86)='cancelled CANCELLED','late, outdated and cancelled messages are not sent');
set local session_replication_role=replica;
update public.bookings set slot_start=now()+interval '2 days',slot_end=now()+interval '3 days' where id=pg_temp.id(70);
set local session_replication_role=origin;
select pg_temp.queue(87,'email','one@example.test'),pg_temp.queue(88,'sms','+12025550102');
select pg_temp.assert(pg_temp.next('email',1) is null and pg_temp.state(87)='failed LIMIT_REACHED','one person is not written to without end');
-- What another business wrote to the same person does not count, or five of its messages would silence everybody else.
select lumin.assistant_scope(pg_temp.id(4),pg_temp.id(11));
select pg_temp.queue(92,'email','one@example.test',71);
select pg_temp.assert(pg_temp.next('email',1)->>'body'='See you','each business has its own limit for one person');
select pg_temp.assert(lumin.settle_outbound_message(pg_temp.id(92),pg_temp.id(98),'sent',null,'resend','m9',null),'sent as well');
select lumin.assistant_scope(pg_temp.id(1),pg_temp.id(10));
-- A process that died: a text is never repeated, an email is, under the same key.
select pg_temp.assert(pg_temp.next('sms') is not null,'text handed out');
select pg_temp.queue(89,'email','again@example.test');
select pg_temp.assert(pg_temp.next('email') is not null,'email handed out');
update lumin.outbound_messages set lease_until=clock_timestamp()-interval '1 second' where id in (pg_temp.id(88),pg_temp.id(89));
select pg_temp.assert(pg_temp.next('sms') is null and pg_temp.state(88)='unconfirmed UNKNOWN_OUTCOME','a text in doubt is not repeated');
select pg_temp.assert((pg_temp.next('email')->>'attempts')::int=2,'an email in doubt is repeated with its key');
select pg_temp.assert(lumin.settle_outbound_message(pg_temp.id(89),pg_temp.id(98),'retry',null,'resend',null,1),'retry later');
-- One that breaks every process that sends it must not hold up the others behind it.
select pg_temp.queue(93,'email','stuck@example.test'),pg_temp.queue(94,'email','behind@example.test');
set local session_replication_role=replica;
update lumin.outbound_messages set state='sending',attempts=10,lease_token=pg_temp.id(98),first_attempt_at=now(),lease_until=now()-interval '1 second',available_at=now()-interval '1 hour' where id=pg_temp.id(93);
set local session_replication_role=origin;
select pg_temp.assert(pg_temp.next('email')->>'address'='behind@example.test' and pg_temp.state(93)='unconfirmed UNKNOWN_OUTCOME','a message that was tried too often is given up');
select pg_temp.assert(lumin.settle_outbound_message(pg_temp.id(94),pg_temp.id(98),'sent',null,'resend','m10',null),'the one behind it leaves');
select pg_temp.assert(pg_temp.next('email') is null,'not before its time');
update lumin.outbound_messages set available_at=clock_timestamp()-interval '1 second' where id=pg_temp.id(89);
update lumin.assistant_profiles set sending_blocked=true where tenant_id=pg_temp.id(10);
select pg_temp.assert(pg_temp.next('email') is null and pg_temp.state(89)='failed NOT_ALLOWED','the operator can block a business');
update lumin.assistant_profiles set sending_blocked=false where tenant_id=pg_temp.id(10);
select pg_temp.queue(90,'email','demoted@example.test');
delete from public.tenant_members where tenant_id=pg_temp.id(10) and user_id=pg_temp.id(1);
select pg_temp.assert(pg_temp.next('email') is null and pg_temp.state(90)='failed NOT_ALLOWED','approval ends with ownership');

-- 10. A customer in the middle of a checkout counts only for the service and the unit they are holding.
set local session_replication_role=replica;
insert into public.bookings(id,tenant_id,reference,state,slot_start,slot_end,idempotency_key,selection) values
 (pg_temp.id(72),pg_temp.id(10),'ASSIST-72','draft',now()+interval '3 days',now()+interval '3 days 1 hour','assistant-fixture-72',jsonb_build_object('serviceId',pg_temp.id(75)));
insert into public.capacity_holds(tenant_id,service_id,slot_start,slot_end,booking_id,hold_key,expires_at)
 select tenant_id,pg_temp.id(75),slot_start,slot_end,id,'assistant-72',now()+interval '10 minutes' from public.bookings where id=pg_temp.id(72);
insert into public.resource_reservations(tenant_id,resource_id,slot_start,slot_end,booking_id,hold_key,expires_at)
 select tenant_id,pg_temp.id(77),slot_start,slot_end,id,'assistant-72',now()+interval '10 minutes' from public.bookings where id=pg_temp.id(72);
set local session_replication_role=origin;
create function pg_temp.running(service integer,unit integer) returns boolean language sql as $$
 select lumin.assistant_checkout_running(pg_temp.id(service),pg_temp.id(unit)) $$;
select lumin.assistant_scope(pg_temp.id(2),pg_temp.id(10));
select pg_temp.assert(pg_temp.running(75,null) and pg_temp.running(null,77) and pg_temp.running(null,null),'the service, the unit and the business are busy');
select pg_temp.assert(not pg_temp.running(76,null) and not pg_temp.running(null,78),'every other service and unit is free to change');
select lumin.assistant_scope(pg_temp.id(4),pg_temp.id(11));
select pg_temp.assert(not pg_temp.running(75,null) and not pg_temp.running(null,77) and not pg_temp.running(null,null),'a checkout of another business does not count');
reset role;

-- 11. Old data is erased, the record of what happened stays.
insert into lumin.assistant_conversations(tenant_id,id,actor_id,title,message_count,turn_count,updated_at)
 values(pg_temp.id(10),pg_temp.id(31),pg_temp.id(2),'Old',1,1,now()-interval '91 days'),(pg_temp.id(10),pg_temp.id(32),pg_temp.id(2),'Ancient',0,0,now()-interval '13 months');
insert into lumin.assistant_turns(tenant_id,id,actor_id,conversation_id,number,mode,request,reply,status,finished_at)
 values(pg_temp.id(10),pg_temp.id(42),pg_temp.id(2),pg_temp.id(31),1,'act','Old question','Old answer','completed',now());
insert into lumin.assistant_messages(tenant_id,actor_id,conversation_id,sequence,turn_id,role,content)
 values(pg_temp.id(10),pg_temp.id(2),pg_temp.id(31),1,pg_temp.id(42),'user','[]');
set local session_replication_role=replica;
update lumin.outbound_messages set finished_at=now()-interval '91 days' where id=pg_temp.id(80);
-- An approved and an undecided card with a message, both old, and a new one.
insert into lumin.assistant_proposals(id,tenant_id,actor_id,number,tool_use_id,view,steps,digest,status,created_at,expires_at,decided_at,decided_by,receipt)
 select pg_temp.id(60+n),pg_temp.id(10),pg_temp.id(2),n,'old_'||n,'{"title":"Text","message":{"messages":[{"address":"ana@example.test","body":"Gate code 4711"}]}}',
  '[{"id":"s1","kind":"bookings.action","command":{"a":1},"facts":2},{"id":"s2","kind":"messages.send","command":{"messages":["Gate code 4711"]},"facts":{"address":"ana@example.test"}}]',
  repeat('a',64),case n when 2 then 'waiting' else 'applied' end,now()-case n when 3 then interval '1 day' else interval '91 days' end,now()-interval '90 days 1 hour',
  case when n<>2 then now() end,case when n<>2 then pg_temp.id(2) end,case when n<>2 then '{"at":"x"}'::jsonb end from generate_series(1,3) n;
set local session_replication_role=origin;
select lumin.erase_old_assistant_data(100);
select pg_temp.assert((select bool_and(view='{"title":"Text","message":null}'::jsonb and steps='[{"id":"s1","kind":"bookings.action","command":{"a":1},"facts":2},{"id":"s2","kind":"messages.send","command":null,"facts":null}]'::jsonb)
  from lumin.assistant_proposals where id in (pg_temp.id(61),pg_temp.id(62))) and (select status='expired' from lumin.assistant_proposals where id=pg_temp.id(62)),'old cards lose the words and addresses of messages, and nothing else');
select pg_temp.assert((select view::text||steps::text like '%4711%ana@example.test%4711%' from lumin.assistant_proposals where id=pg_temp.id(63)),'a new card keeps them');
select pg_temp.reject(format('update lumin.assistant_proposals set view=jsonb_set(view,''{title}'',''"x"'') where id=%L',pg_temp.id(63)),'55000');
select pg_temp.reject(format('update lumin.assistant_proposals set steps=''[{"kind":"notes.save"}]'' where id=%L',pg_temp.id(61)),'55000');
select pg_temp.assert((select count(*)=0 from lumin.assistant_messages where conversation_id=pg_temp.id(31))
  and (select is_full from lumin.assistant_conversations where id=pg_temp.id(31)) and (select reply='Old answer' from lumin.assistant_turns where id=pg_temp.id(42))
  and not exists(select from lumin.assistant_conversations where id=pg_temp.id(32)),'look-ups go after 90 days, conversations after a year');
select pg_temp.assert((select state='sent' and body is null and recipient_name is null and address_hint='a***' and address_hash=repeat('0',64) from lumin.outbound_messages where id=pg_temp.id(80))
  and (select body is not null from lumin.outbound_messages where id=pg_temp.id(81)),'old messages lose their text, not their outcome');

-- 12. Deleting a business removes everything.
delete from public.tenants where id=pg_temp.id(11);
select pg_temp.assert(not exists(select from lumin.assistant_profiles where tenant_id=pg_temp.id(11))
  and not exists(select from lumin.assistant_conversations where tenant_id=pg_temp.id(11)),'nothing is left of a deleted business');
rollback;
select 'assistant tests passed' as result;
