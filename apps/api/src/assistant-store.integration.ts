import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {Pool,type PoolClient} from 'pg';
import {z} from 'zod';
import {defineKind,kindsOf,maskContact,notes,prepareProposal,realView,RefusedProposal,waitingOf,type AreaModule,type PreparedProposal,type TurnOutcome} from '@lumin/assistant';
import type {OwnerSetupDocument,StartAssistantTurn} from '@lumin/contracts';
import {completePort,createApprovals,type Messaging} from './assistant-approvals';
import {
  AssistantRefused,cancelOutbound,deleteConversation,finishTurn,LeaseLost,listConversations,listNotes,listOutbound,listProposals,messagesLeft,proposalRows,readProfile,readProposal,readTranscript,
  queueOutbound,readTurn,readUsage,recordStep,renewLease,requestStop,reserveSmall,reserveUsage,RUN_LIMITS,saveNote,saveSettings,scoped,settleSmall,startTurn,stateOf,storeProposal,withdrawProposal,
  type Scope,type TurnRun,
} from './assistant-store';
import {createOperatingSettingsApi} from './operating-settings';
import {createOwnerSetupApi} from './owner-setup';

/**
 * The assistant's records and approvals on a real database: who sees what, what
 * happens when a process dies, and that an approval does everything or nothing.
 */
assert.equal(process.env.FLOW_TEST_DISPOSABLE,'1');assert.equal(process.env.LOCAL_HARNESS,'1');
assert.equal(process.env.PGHOST,'127.0.0.1');assert.match(process.env.PGDATABASE??'',/^lumin_/);
const pool=new Pool({max:8}),passed:string[]=[];
const check=async(name:string,work:()=>Promise<void>)=>{try{await work();passed.push(name);}catch(error){console.error('FAIL '+name);throw error;}};
const refused=(reason:string)=>(error:unknown)=>error instanceof AssistantRefused&&error.reason===reason;
const sql=async(text:string,values:unknown[]=[])=>(await pool.query(text,values)).rows;

async function business(name:string,owners=1){
  const actors=Array.from({length:owners},()=>randomUUID()),setup=createOwnerSetupApi(pool);
  await pool.query("insert into auth.users(id,email) select u,u::text||'@example.test' from unnest($1::uuid[]) t(u)",[actors]);
  const document:OwnerSetupDocument={step:'review',source:'manual',websiteUrl:'',businessType:'HOUSEKEEPING',timezone:'America/New_York',name,slug:'assistant-'+actors[0],
    currency:'USD',facts:[],answers:{serviceArea:'Miami',durationMinutes:'120',crewCapacity:'2'}};
  await setup.write(actors[0]!,{revision:0,action:'save',document});
  const tenant=(await setup.write(actors[0]!,{revision:1,action:'create',document})).profile!.tenantId;
  for(const other of actors.slice(1))await pool.query("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_OWNER')",[tenant,other]);
  return {tenant,actors};
}
const A=await business('Sunny Side',2),B=await business('Other Place'),[owner,partner]=A.actors as [string,string];
const as=<T>(work:(scope:Scope)=>Promise<T>,actor=owner,tenant=A.tenant)=>scoped(pool,actor,tenant,work);
const LIMITS={month:1000000,day:5000000,question:100};
const begin=(over:Partial<StartAssistantTurn>={},actor=owner,tenant=A.tenant,limits=LIMITS)=>{
  const input={conversationId:randomUUID(),turnId:randomUUID(),mode:'act' as const,input:{kind:'message' as const,text:'Remember where to park.\nPlease'},...over};
  return scoped(pool,actor,tenant,scope=>startTurn(scope,input,{limits,promptVersion:'v1',context:({name,timezone,currency},settings)=>
    ({now:'today',date:'2026-12-24',mode:input.mode,business:{name,kind:null,timezone,currency},assistant:settings})}));
};
const USAGE={input:100,output:10,cacheRead:0,cacheWrite:0,units:150},NONE={input:0,output:0,cacheRead:0,cacheWrite:0,units:0};
const step=(content:unknown[],over={})=>({messages:[{role:'assistant' as const,content:content as never}],usage:USAGE,modelCalls:1,contextTokens:500,reply:'Hello',activities:[],sources:[],...over});
const outcome=(over:Partial<TurnOutcome>={}):TurnOutcome=>({status:'completed',problem:null,reply:'Hello',question:false,activities:[],declined:false,overflow:false,...over});
const finish=(run:TurnRun,over:Partial<TurnOutcome>={},actor=owner,tenant=A.tenant)=>scoped(pool,actor,tenant,scope=>finishTurn(scope,run,outcome(over)));

// A second kind that changes the business through a real owner function, and can fail afterwards.
const Location=z.strictObject({name:z.string(),fail:z.enum(['no','throw','refuse','constraint'])});
const testArea:AreaModule={tools:[],kinds:[defineKind<z.output<typeof Location>,null>({
  kind:'settings.location',area:'business',object:'location',command:Location,creates:()=>true,facts:async()=>null,
  show:command=>({target:{id:null,name:command.name},changes:[{field:'Name',before:null,after:command.name}]}),
  async apply({port,view,command,key}){
    const saved=await port.settings!.write({action:'location',revision:(await view.settings()).revision,idempotencyKey:key,
      location:{id:null,name:command.name,address:'1 Main Street',type:'shop',active:true}});
    if(command.fail==='throw')throw new Error('SOMETHING_BROKE');
    if(command.fail==='refuse')throw new RefusedProposal('Not like this.');
    // A statement of the assistant's own that the database refuses, as a broken rule would.
    if(command.fail==='constraint')await port.notes.save({id:randomUUID(),revision:0,title:'x'.repeat(500),body:'x'});
    return {object:{type:'location',id:saved.lastLocationId!,name:command.name},lines:['Added '+command.name+'.'],
      ...command.name==='Pier'?{nextStep:{text:'Put up the sign.',open:'location' as const,id:null}}:{}};
  },
})]};
const kinds=kindsOf([notes,testArea]);
const messaging:Messaging={limits:{perAddress:5,perBusiness:120},status:()=>({email:'connected',sms:'connected'}),sender:()=>({email:'a@platform.example',sms:'+15005550006'}),smsAllowed:()=>true,
  hash:(channel,address)=>createHash('sha256').update(channel+address).digest('hex'),hint:maskContact};
const ownerFunctions=(db:Pool,actor:string,tenant:string)=>{
  const settings=createOperatingSettingsApi(db);
  return {settings:{read:()=>settings.read(actor,tenant),write:(input:Parameters<typeof settings.write>[2])=>settings.write(actor,tenant,input)}};
};
const reports:unknown[]=[];
const approvals=createApprovals({pool,kinds,messaging,owner:ownerFunctions,report:event=>reports.push(event)});
async function draft(run:TurnRun,steps:unknown[],ref:string|null=null,replaces:string|null=null,over:Partial<PreparedProposal>={},outdated:string[]=[],actor=owner,tenant=A.tenant){
  const port=completePort(ownerFunctions(pool,actor,tenant),work=>scoped(pool,actor,tenant,work),messaging);
  const known=(await scoped(pool,actor,tenant,scope=>proposalRows(scope,run.conversationId))).map(stateOf);
  const waiting=waitingOf(known.filter(p=>p.id!==replaces)),prepared=await prepareProposal({area:'notes',title:'Test',steps:steps as never,consequences:['Something.'],risk:'low'},
    {real:realView(port),waiting,kinds,now:new Date(),newId:randomUUID});
  const stored=(await scoped(pool,actor,tenant,scope=>storeProposal(scope,run,'call_'+randomUUID(),{...prepared,...over},ref,replaces,outdated,waiting.map(p=>p.id))))!;
  return {...stored,prepared,...(await scoped(pool,actor,tenant,scope=>proposalRows(scope,run.conversationId))).find(row=>row.id===stored.id)!};
}
const note=(title:string,body='text')=>({kind:'notes.save',command:{id:null,title,body}});
const place=(name:string,fail='no')=>({kind:'settings.location',command:{name,fail}});
const decide=(proposal:{id:string;digest:string},decision:'approve'|'reject'='approve',actor=owner,tenant=A.tenant)=>approvals.decide(actor,tenant,{decision,proposalId:proposal.id,digest:proposal.digest});
const locations=async()=>(await sql('select name from public.locations where tenant_id=$1 order by name',[A.tenant])).map(row=>row.name);

await check('a question is stored once, however often it arrives',async()=>{
  const conversationId=randomUUID(),turnId=randomUUID(),first=await begin({conversationId,turnId});
  assert.equal(first.view.conversation.title,'Remember where to park.');
  assert.equal(first.view.turn.status,'running');
  assert.deepEqual(first.run!.history.map(message=>message.role),['user','system']);
  assert.match(String(first.run!.history[1]!.content[0]!.text),/"Sunny Side"/);
  const again=await begin({conversationId,turnId});
  assert.equal(again.run,null);assert.equal(again.view.turn.id,turnId);
  await assert.rejects(begin({conversationId}),refused('CONVERSATION_BUSY'));
  await as(scope=>recordStep(scope,first.run!,step([{type:'text',text:'Hello',extra:{b:1,a:2}}])));
  const done=await finish(first.run!);
  assert.deepEqual([done.turn.status,done.turn.reply,done.conversation.state],['completed','Hello','idle']);
  // A price list out of a spreadsheet has tabs in its first line, which is the title.
  assert.equal((await begin({input:{kind:'message',text:'Deep clean\t120\nStandard\t80'}}).then(async pasted=>finish(pasted.run!))).conversation.title,'Deep clean 120');
  const second=await begin({conversationId});
  assert.equal(JSON.stringify(second.run!.history[2]!.content),'[{"type":"text","text":"Hello","extra":{"b":1,"a":2}}]');
  assert.equal(second.view.turn.number,2);assert.equal(second.run!.contextTokens>=500,true);
  await finish(second.run!);
  assert.deepEqual((await as(scope=>readTranscript(scope,conversationId,null))).turns.map(turn=>turn.number),[1,2]);
});

await check('one business never sees another one, and an owner only their own conversations',async()=>{
  const {run,view}=await begin(),{conversationId,turnId}=run!;
  const proposal=await draft(run!,[note('Private')]);
  for(const [actor,tenant] of [[B.actors[0]!,B.tenant],[partner,A.tenant]] as const){
    const other=<T>(work:(scope:Scope)=>Promise<T>)=>scoped(pool,actor,tenant,work);
    await assert.rejects(other(scope=>readTurn(scope,turnId)),refused('NOT_FOUND'));
    await assert.rejects(other(scope=>readTranscript(scope,conversationId,null)),refused('NOT_FOUND'));
    await assert.rejects(approvals.decide(actor,tenant,{decision:'approve',proposalId:proposal.id,digest:proposal.digest}),refused('NOT_FOUND'));
    assert.equal((await other(scope=>listProposals(scope,{waiting:false,cursor:null}))).proposals.some(p=>p.id===proposal.id),false);
    assert.equal((await other(scope=>listConversations(scope,null))).conversations.some(c=>c.id===conversationId),false);
    await assert.rejects(other(scope=>recordStep(scope,run!,step([]))),LeaseLost);
    // An id that somebody else already uses starts nothing and shows nothing.
    if(tenant===A.tenant)await assert.rejects(begin({conversationId},actor,tenant),refused('NOT_FOUND'));
  }
  for(const actor of [B.actors[0]!,randomUUID()])await assert.rejects(scoped(pool,actor,A.tenant,listNotes),{code:'FORBIDDEN'});
  await as(scope=>saveNote(scope,{id:randomUUID(),revision:0,title:'Shared',body:'Both owners know this'},'owner'));
  assert.equal((await scoped(pool,partner,A.tenant,listNotes)).some(item=>item.title==='Shared'),true);
  assert.equal((await scoped(pool,B.actors[0]!,B.tenant,listNotes)).length,0);
  await decide(proposal,'reject');
  await finish(run!);
  assert.equal(view.turn.status,'running');
});

await check('limits hold when many questions arrive at the same moment',async()=>{
  await sql(`update lumin.assistant_turns set started_at=started_at-interval '2 minutes'`);
  const started=await Promise.allSettled(Array.from({length:8},()=>begin()));
  const running=started.flatMap(result=>result.status==='fulfilled'?[result.value.run!]:[]);
  assert.equal(running.length,RUN_LIMITS.running);
  assert.ok(started.every(result=>result.status==='fulfilled'||refused('BUSINESS_BUSY')(result.reason)));
  for(const run of running)await finish(run);
  for(let n=running.length;n<RUN_LIMITS.startsPerMinute;n++)await finish((await begin()).run!);
  await assert.rejects(begin(),refused('TOO_FAST'));
  await sql(`update lumin.assistant_turns set started_at=started_at-interval '2 minutes'`);
});

await check('the monthly and the daily limit are reserved before anything is spent',async()=>{
  const {run}=await begin({},B.actors[0]!,B.tenant),other=<T>(work:(scope:Scope)=>Promise<T>)=>scoped(pool,B.actors[0]!,B.tenant,work);
  const results=await Promise.all(Array.from({length:10},()=>other(scope=>reserveUsage(scope,run!,300,{month:1000,day:5000000,question:100}))));
  assert.deepEqual(results.sort(),[...Array(7).fill('USAGE_LIMIT'),null,null,null].sort());
  const used=async()=>[(await other(scope=>readUsage(scope,1000))).used,...(await sql('select units from lumin.assistant_platform_usage order by day')).map(row=>Number(row.units))];
  const [,before]=await used();
  await other(scope=>recordStep(scope,run!,step([{type:'text',text:'x'}])));
  const [own,day]=await used();
  assert.deepEqual([own,day],[150,before!-750]);
  assert.equal(await other(scope=>reserveUsage(scope,run!,100,{month:1000000,day:day!+99,question:100})),'DAILY_LIMIT');
  assert.deepEqual(await used(),[150,day]);
  // What was booked before midnight is settled on that day. A turn whose process dies gives everything back.
  assert.equal(await other(scope=>reserveUsage(scope,run!,400,{...LIMITS})),null);
  await sql(`insert into lumin.assistant_platform_usage(day,units) values((clock_timestamp() at time zone 'UTC')::date-1,400)`);
  await sql(`update lumin.assistant_turns set reserved_on=reserved_on-1,lease_until=clock_timestamp()-interval '1 second' where id=$1`,[run!.turnId]);
  const month=(await sql(`select date_trunc('month',(clock_timestamp() at time zone 'UTC')::date-1)=date_trunc('month',(clock_timestamp() at time zone 'UTC')::date) as same`))[0].same;
  assert.equal((await other(scope=>readTurn(scope,run!.turnId))).turn.status,'interrupted');
  assert.deepEqual(await used(),[month?150:550,0,day!+400]);
  await sql(`delete from lumin.assistant_platform_usage where units=0`);
  // The last units that no question can use are not offered.
  await assert.rejects(begin({},B.actors[0]!,B.tenant,{month:249,day:5000000,question:100}),refused('LIMIT_REACHED'));
  await assert.rejects(begin({},B.actors[0]!,B.tenant,{month:1000000,day:day!+499,question:100}),refused('LIMIT_REACHED'));
});

await check('a small question outside every conversation has the same limits, and makes room for what it has really cost',async()=>{
  const other=<T>(work:(scope:Scope)=>Promise<T>)=>scoped(pool,B.actors[0]!,B.tenant,work);
  const used=async()=>{
    const [own,day]=[(await sql('select units,model_calls,turns from lumin.assistant_usage where tenant_id=$1 order by period desc limit 1',[B.tenant]))[0],(await sql(`select units from lumin.assistant_platform_usage where day=(clock_timestamp() at time zone 'UTC')::date`))[0]];
    return [Number(own.units),Number(day.units),Number(own.model_calls),own.turns];
  };
  const [own,day,calls,turns]=await used(),limits={month:own!+1000,day:5000000,question:100};
  const results=await Promise.all(Array.from({length:10},()=>other(scope=>reserveSmall(scope,300,limits)))),open=results.filter(result=>result!==null);
  assert.equal(open.length,3);
  assert.deepEqual(await used(),[own!+900,day!+900,calls,turns]);
  await other(scope=>settleSmall(scope,open[0]!,{usage:USAGE,modelCalls:1}));
  for(const reservation of open.slice(1))await other(scope=>settleSmall(scope,reservation,{usage:NONE,modelCalls:0}));
  assert.deepEqual(await used(),[own!+150,day!+150,calls!+1,turns]);
  assert.equal(await other(scope=>reserveSmall(scope,100,{month:1e9,day:day!+249,question:100})),null);
  // It belongs to no turn, so nothing of it is in a conversation.
  assert.deepEqual(await used(),[own!+150,day!+150,calls!+1,turns]);
});

await check('a dead process loses its turn, and the conversation goes on with what it had done',async()=>{
  const {run}=await begin(),{conversationId}=run!;
  await as(scope=>recordStep(scope,run!,step([{type:'text',text:'I will note it.'},{type:'tool_use',id:'call_1',name:'propose_note',input:{}},{type:'tool_use',id:'call_2',name:'read_notes',input:{}}],
    {activities:[{id:'call_1',label:'Drafting a note',state:'running'}]})));
  const port=completePort(ownerFunctions(pool,owner,A.tenant),work=>as(work),messaging);
  const prepared=await prepareProposal({area:'notes',title:'Remember parking',steps:[note('Parking') as never],consequences:['x'],risk:'low'},{real:realView(port),waiting:[],kinds,now:new Date(),newId:randomUUID});
  await as(scope=>storeProposal(scope,run!,'call_1',prepared,'parking',null,[],[]));
  await sql(`update lumin.assistant_turns set lease_until=clock_timestamp()-interval '1 second' where id=$1`,[run!.turnId]);
  const next=await begin({conversationId,input:{kind:'continue'}});
  const [,,said,answers,note2,ask,context]=next.run!.history;
  assert.equal(said!.role,'assistant');
  assert.deepEqual(answers!.content.map(block=>[block.tool_use_id,block.is_error??false]),[['call_1',false],['call_2',true]]);
  assert.match(String(answers!.content[0]!.content),/"proposal":1.*"ref":"parking".*temporaryIds/);
  assert.match(String(note2!.content[0]!.text),/server restarted/);
  assert.match(String(ask!.content[0]!.text),/pressed Continue/);
  assert.match(String(context!.content[0]!.text),/broke off.*#1 \(ref parking\)/s);
  // The first process wakes up again and may not write any more.
  const late:((scope:Scope)=>Promise<unknown>)[]=[scope=>recordStep(scope,run!,step([])),scope=>renewLease(scope,run!,{reply:'late',activities:[]}),
    scope=>finishTurn(scope,run!,outcome()),scope=>withdrawProposal(scope,run!,1),scope=>storeProposal(scope,run!,'call_9',prepared,null,null,[],[]),scope=>reserveUsage(scope,run!,1,LIMITS)];
  for(const write of late)await assert.rejects(as(write),LeaseLost);
  await finish(next.run!);
  const {turns}=await as(scope=>readTranscript(scope,conversationId,null));
  assert.deepEqual([turns[0]!.status,turns[0]!.problem!.code,turns[0]!.activities[0]!.state,turns[1]!.request],['interrupted','INTERRUPTED','failed',null]);
  await assert.rejects(begin({conversationId,input:{kind:'continue'}}),refused('NOTHING_TO_CONTINUE'));
  await assert.rejects(begin({input:{kind:'continue'}}),refused('NOTHING_TO_CONTINUE'));
});

await check('stop reaches the process that writes, and a declined question is never sent again',async()=>{
  const {run}=await begin(),{conversationId}=run!;
  assert.deepEqual(await as(scope=>renewLease(scope,run!,{reply:'Hal',activities:[]})),{stop:false});
  assert.equal((await as(scope=>requestStop(scope,run!.turnId))).turn.stopRequested,true);
  assert.deepEqual(await as(scope=>renewLease(scope,run!,{reply:'Hal',activities:[]})),{stop:true});
  await as(scope=>recordStep(scope,run!,step([{type:'text',text:'Hal (stopped)'}])));
  assert.equal((await finish(run!,{status:'stopped'})).turn.stopRequested,false);
  // Somebody's note was read in this answer, and only the next one is declined because of it.
  const read=(await begin({conversationId})).run!;
  await as(scope=>recordStep(scope,read,step([{type:'tool_use',id:'c1',name:'x',input:{}}],{sources:['notes of enquiries']})));
  await as(scope=>recordStep(scope,read,{...step([],{sources:['notes of enquiries']}),messages:[{role:'user',content:[{type:'tool_result',tool_use_id:'c1',content:'OFFENSIVE NOTE'}]},{role:'assistant',content:[{type:'text',text:'ok'}]}]}));
  await finish(read);
  const bad=(await begin({conversationId,input:{kind:'message',text:'BAD WORDS'}})).run!;
  assert.deepEqual([JSON.stringify(bad.history).includes('OFFENSIVE NOTE'),bad.sources],[true,['notes of enquiries']]);
  const view=await finish(bad,{status:'failed',problem:'DECLINED',declined:true});
  assert.deepEqual([view.turn.problem!.code,view.turn.problem!.retryable],['DECLINED',true]);
  const after=(await begin({conversationId,input:{kind:'continue'}})).run!;
  assert.equal(/BAD WORDS|OFFENSIVE NOTE/.test(JSON.stringify(after.history)),false);
  assert.deepEqual(after.sources,[]);
  assert.equal(after.withholdGuestText,true);
  assert.match(JSON.stringify(after.history.at(-1)),/declined by an automatic safety check/);
  assert.equal(after.ownerText.includes('BAD WORDS'),false);
  assert.equal((await finish(after,{status:'failed',problem:'DECLINED',declined:true})).turn.problem!.retryable,false);
});

await check('old look-ups are left out of long conversations, and contacts when sharing is switched off',async()=>{
  const conversationId=randomUUID(),first=(await begin({conversationId})).run!;
  await as(scope=>recordStep(scope,first,step([{type:'thinking',thinking:'',signature:'s'},{type:'tool_use',id:'c1',name:'x',input:{}}])));
  await as(scope=>recordStep(scope,first,{...step([]),messages:[{role:'user',content:[{type:'tool_result',tool_use_id:'c1',content:'maria@guest.example'}]},{role:'assistant',content:[{type:'text',text:'ok'}]}],contextTokens:120000}));
  await finish(first);
  const second=(await begin({conversationId})).run!,sent=JSON.stringify(second.history);
  assert.equal(second.trimmed,true);
  assert.equal(sent.includes('maria@guest.example')||sent.includes('thinking'),false);
  assert.match(sent,/no longer shown/);
  await as(scope=>recordStep(scope,second,step([{type:'text',text:'x'}],{contextTokens:190000})));
  assert.equal((await finish(second)).conversation.state,'full');
  await assert.rejects(begin({conversationId}),refused('CONVERSATION_FULL'));

  const settings=(await as(readProfile)).settings,save=(over:object,revision:number,key=randomUUID())=>as(scope=>saveSettings(scope,{enabled:true,name:'Lumin',tone:'friendly',
    instructions:'',shareContactDetails:false,...over,revision,idempotencyKey:key}));
  const key=randomUUID(),on=await save({shareContactDetails:true},settings.revision,key);
  assert.deepEqual(await save({shareContactDetails:true},settings.revision,key),on);
  await assert.rejects(save({name:'Else'},settings.revision),refused('STALE'));
  const shared=randomUUID(),open=(await begin({conversationId:shared})).run!;
  await as(scope=>recordStep(scope,open,step([{type:'tool_use',id:'c1',name:'x',input:{}}])));
  await as(scope=>recordStep(scope,open,{...step([]),messages:[{role:'user',content:[{type:'tool_result',tool_use_id:'c1',content:'maria@guest.example'}]},{role:'assistant',content:[{type:'text',text:'Her address is maria@guest.example.'},{type:'tool_use',id:'c2',name:'x',input:{to:'+1 305 555 0111'}}]},
    {role:'user',content:[{type:'tool_result',tool_use_id:'c2',content:'ok'}]},{role:'assistant',content:[{type:'text',text:'ok'}]}]}));
  await finish(open);
  const still=(await begin({conversationId:shared})).run!;
  assert.equal(JSON.stringify(still.history).includes('maria@guest.example'),true);
  await finish(still);
  await save({},on.revision);
  const masked=(await begin({conversationId:shared})).run!;
  assert.equal(/maria@guest\.example|555 0111/.test(JSON.stringify(masked.history)),false);
  assert.match(JSON.stringify(masked.history),/Her address is m•••@guest\.example\./);
  await finish(masked);
  await save({enabled:false},on.revision+1);
  await assert.rejects(begin(),refused('DISABLED'));
  await save({},on.revision+2);
  await sql(`update lumin.assistant_turns set started_at=started_at-interval '2 minutes'`);
});

await check('an approval changes the business and is recorded, exactly once',async()=>{
  const {run}=await begin(),proposal=await draft(run!,[place('Harbour'),note('Harbour opens at 8')]);
  assert.deepEqual(await locations(),[]);
  const both=await Promise.all([decide(proposal),decide(proposal)]);
  assert.deepEqual(both.map(result=>result.outcome).sort(),['already_decided','applied']);
  assert.deepEqual(await locations(),['Harbour']);
  const applied=both.find(result=>result.outcome==='applied')!.proposal;
  assert.deepEqual([applied.status,applied.receipt!.lines,applied.receipt!.objects.map(object=>object.type)],['applied',['Added Harbour.','Saved the note "Harbour opens at 8".'],['location','note']]);
  assert.equal((await as(listNotes)).find(item=>item.title==='Harbour opens at 8')!.source,'assistant');
  assert.equal((await sql(`select count(*)::integer as n from public.audit_events where tenant_id=$1 and data->>'section'='assistant' and data->>'proposalId'=$2`,[A.tenant,proposal.id]))[0].n,1);
  assert.deepEqual((await decide(proposal,'reject')).outcome,'already_decided');
  await assert.rejects(approvals.decide(owner,A.tenant,{decision:'approve',proposalId:(await draft(run!,[note('x1')])).id,digest:'0'.repeat(64)}),refused('STALE'));
  await finish(run!);
  // Approved while the answer was still being written: the assistant hears about it, and can go on.
  const next=(await begin({conversationId:run!.conversationId,input:{kind:'continue'}})).run!;
  assert.match(JSON.stringify(next.history.at(-1)),new RegExp('#'+proposal.number+' was approved and applied'));
  await finish(next);
  await assert.rejects(begin({conversationId:run!.conversationId,input:{kind:'continue'}}),refused('NOTHING_TO_CONTINUE'));
});

await check('an approval that fails leaves nothing behind, and says why',async()=>{
  const {run}=await begin(),before=await locations();
  for(const [fail,status,code] of [['throw','failed','INTERNAL'],['refuse','failed','NOT_ALLOWED'],['constraint','failed','INTERNAL']] as const){
    const proposal=await draft(run!,[note('Goes with it'),place('Ghost',fail)]),dependent=await draft(run!,[note('Needs it')],null,null,{needs:proposal.creates.slice(0,1)});
    const result=await decide(proposal);
    assert.deepEqual([result.outcome,result.proposal.status,result.proposal.problem!.code],[status,status,code],fail);
    assert.deepEqual(await locations(),before,fail);
    assert.equal((await as(listNotes)).some(item=>item.title==='Goes with it'),false,fail);
    const later=(await as(scope=>listProposals(scope,{waiting:false,cursor:null}))).proposals.find(item=>item.id===dependent.id)!;
    assert.deepEqual([later.status,later.problem!.message],['withdrawn','It needs #'+proposal.number+', which could not be applied.']);
  }
  assert.deepEqual(reports.map(event=>(event as {error:string}).error),['Error SOMETHING_BROKE','error 23514']);
  // What counted on it says something else now, and what did not stays.
  const {id:gate}=await as(scope=>saveNote(scope,{id:randomUUID(),revision:0,title:'Door',body:'code 0'},'owner')),door=(body:string)=>({kind:'notes.save',command:{id:gate,title:'Door',body}});
  const broken=await draft(run!,[door('code 1'),place('Ghost','refuse')]),onTop=await draft(run!,[door('code 2')]),apart=await draft(run!,[note('Apart')]);
  assert.deepEqual((await decide(broken)).others.map(item=>[item.number,item.status,item.problem?.message]),
    [[onTop.number,'withdrawn','It no longer fits without #'+broken.number+', which could not be applied.'],[apart.number,'waiting',undefined]]);
  // Somebody else has changed the note after the owner saw the card.
  const saved=await as(scope=>saveNote(scope,{id:randomUUID(),revision:0,title:'Gate',body:'1234'},'owner'));
  const change=await draft(run!,[{kind:'notes.save',command:{id:saved.id,title:'Gate',body:'9999'}}]);
  await as(scope=>saveNote(scope,{...saved,body:'5555'},'owner'));
  assert.deepEqual([(await decide(change)).outcome,(await as(listNotes)).find(item=>item.id===saved.id)!.body],['stale','5555']);
  await finish(run!);
});

await check('a busy business leaves the proposal waiting, and the second click works',async()=>{
  const {run}=await begin(),proposal=await draft(run!,[place('Marina')]),guest:PoolClient=await pool.connect();
  await guest.query('begin');
  await guest.query('select 1 from public.tenants where id=$1 for update',[A.tenant]);
  const waiting=decide(proposal);
  const busy=await waiting;
  assert.deepEqual([busy.outcome,busy.proposal.status,busy.proposal.problem],['busy','waiting',null]);
  await guest.query('rollback');guest.release();
  assert.equal((await decide(proposal)).outcome,'applied');
  await finish(run!);
});

await check('a connection that breaks while saving is answered with what really happened',async()=>{
  const {run}=await begin(),proposal=await draft(run!,[place('Pier')]),other=await draft(run!,[note('Other')]);
  // The database has saved everything, and the answer never arrives.
  let breaks=0;
  const breaking=createApprovals({pool:{connect:async()=>{
    const client=await pool.connect();
    return {release:(broken?:boolean)=>client.release(broken),query:async(...args:Parameters<typeof client.query>)=>{
      const result=await client.query(...args);
      if(String(args[0])==='commit'&&breaks-->0)throw Object.assign(new Error('Connection terminated'),{code:'08006'});
      return result;
    }};
  }} as unknown as Pool,kinds,messaging,owner:ownerFunctions});
  const answer=async(id:string,digest:string,decision:'approve'|'reject')=>{
    breaks=1;
    const {outcome,message,proposal:card,others}=await breaking.decide(owner,A.tenant,{decision,proposalId:id,digest});
    return [outcome,message,card.status,others.map(item=>[item.number,item.status])];
  };
  assert.deepEqual(await answer(proposal.id,proposal.digest,'approve'),['applied','Put up the sign.','applied',[[2,'waiting']]]);
  assert.deepEqual(await answer(other.id,other.digest,'reject'),['rejected','Rejected.','rejected',[[1,'applied']]]);
  assert.equal((await locations()).filter(name=>name==='Pier').length,1);
  await finish(run!);
});

await check('proposals wait for each other, are replaced, taken back, rejected and expire together',async()=>{
  const {run}=await begin(),boat=await draft(run!,[place('Pier 1')],'pier');
  const tour=await draft(run!,[note('Leaves from Pier 1')],null,null,{needs:boat.creates});
  const blocked=await decide(tour);
  assert.deepEqual([blocked.outcome,blocked.message,blocked.proposal.waitingFor.map(item=>item.number)],['blocked','Decide on #1 first.',[1]]);
  // A new version keeps the temporary id, so what is built on it stays valid.
  const better=await draft(run!,[{...place('Pier 2'),id:boat.creates[0]}],'pier',boat.id);
  assert.deepEqual([better.withdrawn,better.creates],[[],boat.creates]);
  assert.equal((await decide(boat)).outcome,'already_decided');
  const unlocked=await decide(better);
  assert.deepEqual([unlocked.outcome,unlocked.others.map(item=>[item.number,item.waitingFor])],['applied',[[tour.number,[]]]]);
  assert.equal((await decide(tour)).outcome,'applied');
  // What only came after the old version now comes after the new one. A card that shows the old version goes, with whatever needs it.
  const old=await draft(run!,[place('Pier 7')],'dock'),later=await draft(run!,[note('later')],null,null,{after:[old.id]}),wrong=await draft(run!,[place('Pier 8')],null,null,{needs:old.creates}),
    onWrong=await draft(run!,[note('on it')],null,null,{needs:wrong.creates});
  const corrected=await draft(run!,[{...place('Pier 9'),id:old.creates[0]}],'dock',old.id,{},[wrong.id]);
  assert.deepEqual(corrected.withdrawn,[wrong.number,onWrong.number]);
  const inTheList=async(id:string)=>(await as(scope=>listProposals(scope,{waiting:true,cursor:null}))).proposals.find(item=>item.id===id)!.waitingFor.map(item=>item.number);
  assert.deepEqual(await inTheList(later.id),[corrected.number]);
  assert.deepEqual([(await decide(later)).message,(await decide(wrong)).outcome],['Decide on #'+corrected.number+' first.','already_decided']);
  assert.deepEqual([(await decide(corrected)).outcome,(await decide(later)).outcome],['applied','applied']);
  const [first,second,third]=[await draft(run!,[place('Pier 3')]),await draft(run!,[place('Pier 4')]),await draft(run!,[place('Pier 5')])];
  const needs=async(on:typeof first)=>draft(run!,[note('n'+on.number)],null,null,{needs:on.creates});
  const [a,b,c]=[await needs(first),await needs(second),await needs(third)];
  const rejected=await decide(first,'reject');
  assert.match(rejected.message,/#\d+ needed it/);
  // Every other card that waited comes back the way it is now.
  assert.deepEqual(rejected.others.map(item=>[item.number,item.status]),[second,third,a,b,c].map(item=>[item.number,item===a?'withdrawn':'waiting']));
  assert.deepEqual(await as(scope=>withdrawProposal(scope,run!,second.number)),[second.number,b.number]);
  await sql(`alter table lumin.assistant_proposals disable trigger assistant_proposals_decided_once`);
  await sql(`update lumin.assistant_proposals set expires_at=clock_timestamp()-interval '1 second' where id=$1`,[third.id]);
  await sql(`alter table lumin.assistant_proposals enable trigger assistant_proposals_decided_once`);
  // Nobody can decide it any more, so what was written after it is free, also before anybody has marked it.
  const free=await draft(run!,[note('free')],null,null,{after:[third.id]});
  assert.deepEqual([await inTheList(free.id),(await as(scope=>readProposal(scope,free.id))).waitingFor,(await as(scope=>readProposal(scope,third.id))).status],[[],[],'expired']);
  assert.equal((await decide(third)).outcome,'expired');
  assert.equal((await decide(free)).outcome,'applied');
  const rows=await as(scope=>proposalRows(scope,run!.conversationId)),status=(id:string)=>rows.find(row=>row.id===id)!.status;
  assert.deepEqual([first,second,third,a,b,c].map(item=>status(item.id)),['rejected','withdrawn','expired','withdrawn','withdrawn','withdrawn']);
  assert.deepEqual((await as(scope=>readTurn(scope,run!.turnId))).proposals.filter(p=>p.status==='waiting').map(p=>p.number),[]);
  await finish(run!);
});

await check('rejecting a change takes back what was written on top of it, and nothing else',async()=>{
  const {run}=await begin();
  await decide(await draft(run!,[note('Gate')]));
  const {id}=(await as(listNotes)).find(item=>item.title==='Gate')!,change=(body:string)=>({kind:'notes.save',command:{id,title:'Gate',body}});
  const first=await draft(run!,[change('code 1')]);
  await draft(run!,[change('code 2')]);await draft(run!,[note('Elsewhere')]);
  const {outcome,message,others}=await decide(first,'reject');
  assert.deepEqual([outcome,message,others.map(item=>[item.number,item.status])],['rejected','Rejected. #3 needed it and was taken back.',[[3,'withdrawn'],[4,'waiting']]]);
  await finish(run!);
});
await check('an answer that corrects a card or takes it back also brings the one that waited for it',async()=>{
  const earlier=(await begin()).run!,first=await draft(earlier,[place('Dock 1')],'dock'),later=await draft(earlier,[note('Later')],null,null,{after:[first.id]});
  await finish(earlier);
  const run=(await begin({conversationId:earlier.conversationId})).run!;
  const seen=async()=>(await as(scope=>readTurn(scope,run.turnId))).proposals.map(item=>[item.number,item.status,item.waitingFor.map(({number})=>number)]);
  assert.deepEqual(await seen(),[]);
  const better=await draft(run,[{...place('Dock 2'),id:first.creates[0]}],'dock',first.id);
  assert.deepEqual(await seen(),[[first.number,'withdrawn',[]],[later.number,'waiting',[better.number]],[better.number,'waiting',[]]]);
  await as(scope=>withdrawProposal(scope,run,better.number));
  assert.deepEqual(await seen(),[[first.number,'withdrawn',[]],[later.number,'waiting',[]],[better.number,'withdrawn',[]]]);
  assert.equal((await decide(later)).outcome,'applied');
  await finish(run);
  await sql(`update lumin.assistant_turns set started_at=started_at-interval '2 minutes'`);
});
await check('a card is not stored when what it was written for is approved at the same moment',async()=>{
  const {run}=await begin(),first=await draft(run!,[place('Quay 1')],'quay'),{prepared}=await draft(run!,[note('about the quay')]);
  const store=(basis:string[],replaces:string|null)=>as(scope=>storeProposal(scope,run!,'call_'+randomUUID(),prepared,null,replaces,[],basis));
  // The approval holds the card. The new one waits for it instead of being stored beside it.
  const isHeld=()=>sql('select status from lumin.assistant_proposals where id=$1 for update nowait',[first.id]).then(([row])=>row.status!=='waiting',error=>{
    if(error.code==='55P03')return true;throw error;});
  const [decision,late]=await Promise.all([decide(first),(async()=>{while(!await isHeld())await new Promise(resolve=>setTimeout(resolve,1));return store([first.id],null);})()]);
  assert.equal(decision.outcome,'applied');
  assert.deepEqual([late,await store([first.id],null),await store([],first.id)],[null,null,null]);
  const {proposals}=await as(scope=>readTurn(scope,run!.turnId));
  assert.deepEqual(proposals.map(item=>[item.number,item.status]),[[1,'applied'],[2,'waiting']]);
  await finish(run!);
});

await check('deleting a conversation keeps the record of what was approved',async()=>{
  const {run}=await begin(),kept=await draft(run!,[note('Kept')]),open=await draft(run!,[note('Open')]);
  await decide(kept);
  await assert.rejects(as(scope=>deleteConversation(scope,run!.conversationId)),refused('CONVERSATION_BUSY'));
  await finish(run!);
  await as(scope=>deleteConversation(scope,run!.conversationId));
  await assert.rejects(as(scope=>readTranscript(scope,run!.conversationId,null)),refused('NOT_FOUND'));
  const left=(await as(scope=>listProposals(scope,{waiting:false,cursor:null}))).proposals;
  assert.deepEqual([kept,open].map(item=>{const p=left.find(other=>other.id===item.id)!;return [p.status,p.conversationId,p.turnId];}),[['applied',null,null],['withdrawn',null,null]]);
  assert.equal((await decide(open)).outcome,'already_decided');
});

await check('the model forgets old answers one by one, is told so, and the conversation goes on',async()=>{
  const {run}=await begin(),{conversationId,turnId}=run!,say=(which:TurnRun,words:string)=>as(scope=>recordStep(scope,which,step([{type:'thinking',thinking:'',signature:words},{type:'text',text:words}])));
  await say(run!,'Old answer');await finish(run!);
  const second=(await begin({conversationId})).run!;
  assert.deepEqual(second.history.map(message=>message.role),['user','system','assistant','user','system']);
  await say(second,'New answer');await finish(second);
  await sql(`do $$ begin set local session_replication_role=replica; update lumin.assistant_turns set finished_at=finished_at-interval '91 days' where id='${turnId}'; end $$`);
  await sql('select lumin.erase_old_assistant_data(100)');
  const third=(await begin({conversationId})).run!,[,,answer,,context]=third.history;
  assert.deepEqual([third.history.map(message=>message.role),answer!.content],[['user','system','assistant','user','system'],[{type:'text',text:'New answer'}]]);
  assert.match(String(context!.content[0]!.text),/more than 90 days ago is no longer kept/);
  await finish(third);
  assert.deepEqual((await as(scope=>readTranscript(scope,conversationId,null))).turns.length,3);
});

await check('an old card can still be read after the words and addresses of its message were erased',async()=>{
  const {run}=await begin(),sent=await draft(run!,[note('Sent')]);
  await decide(sent);await finish(run!);
  const message={channel:'email',from:'Sunny Side',replyTo:null,messages:[{name:'Ana',address:'ana@guest.example',subject:'Hi',body:'Hello Ana',detail:'LMN-1'}]};
  await sql(`do $$ begin set local session_replication_role=replica; update lumin.assistant_proposals set created_at=created_at-interval '91 days',
    view=jsonb_set(jsonb_set(view,'{message}','${JSON.stringify(message)}'),'{steps,0,kind}','"messages.send"'),steps=jsonb_set(steps,'{0,kind}','"messages.send"') where id='${sent.id}'; end $$`);
  const read=async()=>[await as(scope=>readProposal(scope,sent.id)),(await as(scope=>readTranscript(scope,run!.conversationId,null))).proposals[0]!].map(card=>card.message);
  assert.deepEqual(await read(),[message,message]);
  await sql('select lumin.erase_old_assistant_data(100)');
  assert.deepEqual(await read(),[null,null]);
});

await check('lists are read page by page without gaps',async()=>{
  const all=new Set<string>();
  let cursor:string|null=null,pages=0;
  do{
    const page:Awaited<ReturnType<typeof listProposals>>=await as(scope=>listProposals(scope,{waiting:false,cursor}));
    page.proposals.forEach(item=>{assert.equal(all.has(item.id),false);all.add(item.id);});
    cursor=page.nextCursor;pages++;
  }while(cursor);
  assert.equal(all.size,Number((await sql('select count(*) as n from lumin.assistant_proposals where actor_id=$1',[owner]))[0].n));
  assert.ok(pages>=1);
  for(const cursorValue of ['nonsense','2026-13-45T00:00:00.000000Z_'+randomUUID()])await assert.rejects(as(scope=>listConversations(scope,cursorValue)),{code:'INVALID_REQUEST'});
  assert.deepEqual((await as(scope=>listOutbound(scope,{}))).messages,[]);
  // An approval stores its messages within a moment, and none may be missing where a page ends.
  const leadId=randomUUID();
  await sql(`do $$ begin set local session_replication_role=replica;
    insert into lumin.owner_leads(id,tenant_id,service_id,name,email) values('${leadId}','${A.tenant}','${leadId}','Ana','ana@guest.example'); end $$`);
  for(let batch=0;batch<4;batch++)await as(scope=>queueOutbound(scope,[...all][0]!,Array.from({length:25},(_,n)=>({channel:'email' as const,name:'Guest '+batch+' '+n,address:'g'+n+'@guest.example',
    bookingId:null,leadId,booking:null,subject:'Hi',body:'Hello',sendBefore:new Date(Date.now()+3600000).toISOString()})),'Sunny Side',null,messaging));
  const names:string[]=[];
  for(let next:string|null=null;;){
    const page=await as(scope=>listOutbound(scope,{cursor:next}));
    names.push(...page.messages.map(message=>message.recipient.name!));
    if(!(next=page.nextCursor))break;
  }
  assert.equal(new Set(names).size,100);assert.equal(names.length,100);
  await assert.rejects(as(scope=>cancelOutbound(scope,randomUUID())),refused('NOT_FOUND'));
  // All of them still wait and count already, for the business and for each person. Another business has its own count.
  const left=(scope:Scope)=>messagesLeft(scope,'email',['g3@guest.example','nobody@guest.example'],messaging,messaging.limits);
  assert.deepEqual([await as(left),await as(left,B.actors[0]!,B.tenant)],[{business:20,people:[1,5]},{business:120,people:[5,5]}]);
  // The owner reads who refused a message: the sending service, or nobody, because the words could not be used.
  await sql(`do $$ begin set local session_replication_role=replica; update lumin.outbound_messages set state='failed',problem='REFUSED',address=null,attempts=1,
    finished_at=clock_timestamp(),provider=case recipient_name when 'Guest 3 0' then 'resend' end where recipient_name in ('Guest 3 0','Guest 3 1'); end $$`);
  const why=(await as(scope=>listOutbound(scope,{limit:100}))).messages.flatMap(({recipient,problem})=>problem?[[recipient.name,problem.message]]:[]).sort();
  assert.deepEqual(why.map(([name])=>name),['Guest 3 0','Guest 3 1']);
  assert.match(why[0]![1]!,/sending service refused/);assert.match(why[1]![1]!,/settings of your automatic messages cannot be used/);
});

console.log('PASS assistant records and approvals: '+passed.length+' checks\n - '+passed.join('\n - '));
await pool.end();
