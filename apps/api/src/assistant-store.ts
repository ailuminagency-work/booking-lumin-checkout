import {createHash,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {
  ASSISTANT_LIMITS,AssistantConversation,AssistantNote,AssistantProposal,AssistantSettings,AssistantTurn,assistantSettingsMatch,OutboundMessage,
  type AssistantProblemCode,type AssistantProposalProblem,type AssistantRefusal,type AssistantUsage,type BusinessType,type ChangeAssistantNote,
  type SaveAssistantSettings,type StartAssistantTurn,
} from '@lumin/contracts';
import {
  blockersOf,canonical,closing,dependentsOf,maskContacts,proposalResult,recall,text,toolCalls,toolResult,turnContext,CARRY_ON,
  type Block,type BusinessSnapshot,type OutgoingMessage,type PreparedProposal,type ProposalCard,type ProposalState,type StoredMessage,type StoredStep,
  type Json,type TurnContext,type TurnOutcome,type TurnStep,type UsageRefusal,
} from '@lumin/assistant';
import {AssistantRefused} from './assistant-refusal';
import {FlowError} from './repository';

export {AssistantRefused} from './assistant-refusal';

/**
 * The assistant's own records: settings, notes, conversations, proposals and
 * usage. Every statement runs as `lumin_assistant`, a role that row level
 * security applies to and that sees one business and one owner at a time. A
 * forgotten filter here returns nothing instead of somebody else's data.
 */

/** Another process has taken over or closed this turn. This one must not write to it any more. */
export class LeaseLost extends Error {
  constructor(){super('LEASE_LOST');}
}

export interface AssistantBusiness {name:string;timezone:string;currency:string;type:BusinessType|null;sites:string[]}
export interface Scope {client:PoolClient;actor:string;tenant:string;business:AssistantBusiness}
/**
 * A lock or a connection that was not there in time. Nothing is wrong with the
 * request, the same one can succeed a moment later. 40001 is not among them:
 * the owner functions use it to say that something has changed.
 */
export const isTransient=(code:unknown)=>/^(?:55P03|40P01|57014|57P0[123]|53\w{3}|08\w{3})$/.test(String(code??''));
export class DatabaseBusy extends FlowError {
  constructor(cause?:unknown){super('INTERNAL_ERROR');this.cause=cause??new Error('DATABASE_BUSY');}
}
const codeOf=(error:unknown)=>(error as {code?:unknown}|null)?.code;

/** One short transaction for one owner of one business. Repeats itself after a lost race for a lock. */
export async function scoped<T>(pool:Pool,actor:string,tenant:string,work:(scope:Scope)=>Promise<T>,attempts=3):Promise<T>{
  for(let attempt=1;;attempt++){
    let client:PoolClient;
    // All connections are in use, or the database is away for a moment. That is waited for like a lock.
    try{client=await pool.connect();}catch(error){if(attempt<attempts)continue;throw new DatabaseBusy(error);}
    let broken=false;
    try{
      await client.query('begin isolation level read committed');
      await client.query("set local lock_timeout='3s'; set local statement_timeout='8s'; set local role lumin_assistant");
      const business=(await client.query('select lumin.assistant_scope($1::uuid,$2::uuid) as data',[actor,tenant])).rows[0].data as AssistantBusiness;
      const result=await work({client,actor,tenant,business});
      await client.query('commit');
      return result;
    }catch(error){
      try{await client.query('rollback');}catch{broken=true;}
      if(error instanceof FlowError||error instanceof LeaseLost)throw error;
      const code=codeOf(error);
      if(code==='42501')throw new FlowError('FORBIDDEN');
      if(isTransient(code)){if(attempt<attempts)continue;throw new DatabaseBusy(error);}
      if(code===undefined)throw error;
      throw Object.assign(new FlowError(code==='23505'?'CONFLICT':/^22(?:P0[25]|00[78])$/.test(String(code))?'INVALID_REQUEST':'INTERNAL_ERROR'),{cause:error});
    }finally{client.release(broken);}
  }
}

const iso=(value:Date|string)=>new Date(value).toISOString();
const at=(value:Date|string|null)=>value===null?null:iso(value);
const sha256=(value:string)=>createHash('sha256').update(value).digest('hex');

// ---- Settings, usage and notes ------------------------------------------------

export interface Profile {settings:AssistantSettings;label:string}
const profileOf=(row:Record<string,any>):Profile=>({label:row.model_label,settings:AssistantSettings.parse({
  enabled:row.enabled,name:row.name,tone:row.tone,instructions:row.instructions,shareContactDetails:row.share_contact_details,
  revision:row.revision,lastMutationId:row.last_mutation_id,updatedAt:iso(row.updated_at)})});
export const readProfile=async({client}:Scope):Promise<Profile>=>profileOf((await client.query('select * from lumin.assistant_profiles')).rows[0]);

export async function saveSettings({client}:Scope,input:SaveAssistantSettings):Promise<AssistantSettings>{
  const row=(await client.query(`update lumin.assistant_profiles set revision=revision+1,last_mutation_id=$2,enabled=$3,name=$4,tone=$5,instructions=$6,
    share_contact_details=$7,updated_at=clock_timestamp() where revision=$1 returning *`,
    [input.revision,input.idempotencyKey,input.enabled,input.name,input.tone,input.instructions,input.shareContactDetails])).rows[0];
  if(row)return profileOf(row).settings;
  const {settings}=profileOf((await client.query('select * from lumin.assistant_profiles')).rows[0]);
  // The answer to the first request was lost, and nothing has changed since.
  if(!assistantSettingsMatch(settings,input))throw new AssistantRefused('STALE');
  return settings;
}

export interface UsageLimits {
  /** Units per business and calendar month, and for all businesses together per day. */
  month:number;day:number;
  /** What one question needs to begin with. With less than that left, asking makes no sense. */
  question:number;
}
export async function readUsage({client}:Scope,limit:number):Promise<AssistantUsage>{
  const row=(await client.query(`select to_char(m.period,'YYYY-MM') as period,coalesce(u.units,0)::text as used,
      (m.period+interval '1 month')::timestamp at time zone 'UTC' as resets
    from (select date_trunc('month',clock_timestamp() at time zone 'UTC')::date as period) m
      left join lumin.assistant_usage u on u.period=m.period`)).rows[0];
  return {period:row.period,used:Number(row.used),limit,resetsAt:iso(row.resets)};
}
/** Whether all businesses together have used up the day. The limit of the operator, so the owner can only wait. */
export const dayIsFull=async({client}:Scope,{day,question}:Pick<UsageLimits,'day'|'question'>):Promise<boolean>=>
  (await client.query(`select 1 from lumin.assistant_platform_usage where day=(clock_timestamp() at time zone 'UTC')::date and units>$1`,[day-question])).rowCount===1;
/**
 * Adds the most a request can cost before it is sent, or says which limit does
 * not allow it. The turn remembers how much is open and on which day it was
 * booked. So midnight changes nothing, and a turn whose process dies gives it back.
 */
export async function reserveUsage(scope:Scope,run:Pick<TurnRun,'turnId'|'lease'>,units:number,limits:UsageLimits):Promise<UsageRefusal|null>{
  const {client}=scope,row=(await client.query(`select coalesce(reserved_on,(clock_timestamp() at time zone 'UTC')::date)::text as day from lumin.assistant_turns
    where id=$1 and lease_token=$2 and status='running' for no key update`,[run.turnId,run.lease])).rows[0];
  if(!row)throw new LeaseLost();
  const refusal=await book(scope,row.day,units,limits);
  if(!refusal)await client.query('update lumin.assistant_turns set reserved=reserved+$2,reserved_on=$3 where id=$1',[run.turnId,units,row.day]);
  return refusal;
}
async function book({client,tenant}:Scope,day:string,units:number,limits:UsageLimits):Promise<UsageRefusal|null>{
  const month=day.slice(0,8)+'01';
  await client.query('insert into lumin.assistant_usage(tenant_id,period) values($1,$2) on conflict do nothing',[tenant,month]);
  await client.query('insert into lumin.assistant_platform_usage(day) values($1) on conflict do nothing',[day]);
  const own=(await client.query('select units from lumin.assistant_usage where period=$1 for update',[month])).rows[0];
  if(Number(own.units)+units>limits.month)return 'USAGE_LIMIT';
  // One row for all businesses, so it is locked last and only for a moment.
  if(!(await client.query('update lumin.assistant_platform_usage set units=units+$2 where day=$1 and units+$2<=$3',[day,units,limits.day])).rowCount)return 'DAILY_LIMIT';
  await client.query('update lumin.assistant_usage set units=units+$2 where period=$1',[month,units]);
  return null;
}
/** Puts what it has really cost in the place of what was reserved. */
async function settleUsage(scope:Scope,turnId:string,cost:Cost){
  const open=(await scope.client.query('select reserved,reserved_on::text as day from lumin.assistant_turns where id=$1',[turnId])).rows[0];
  if(!open.day)return;
  await scope.client.query('update lumin.assistant_turns set reserved=0,reserved_on=null where id=$1',[turnId]);
  await settle(scope,open.day,Number(open.reserved),cost);
}
type Cost=Pick<TurnStep,'usage'|'modelCalls'>;
async function settle({client}:Scope,day:string,reserved:number,{usage,modelCalls}:Cost){
  const difference=usage.units-reserved;
  await client.query(`update lumin.assistant_usage set units=greatest(0,units+$2),model_calls=model_calls+$3,input_tokens=input_tokens+$4,
    output_tokens=output_tokens+$5,cache_read_tokens=cache_read_tokens+$6,cache_write_tokens=cache_write_tokens+$7 where period=$1`,
    [day.slice(0,8)+'01',difference,modelCalls,usage.input,usage.output,usage.cacheRead,usage.cacheWrite]);
  if(difference)await client.query('update lumin.assistant_platform_usage set units=greatest(0,units+$2) where day=$1',[day,difference]);
}
/**
 * The same for one small question outside every conversation. No turn remembers
 * what is open, so the caller keeps it. What a process that dies had reserved
 * stays counted, which is a fraction of a question.
 */
export interface SmallReservation {day:string;units:number}
export async function reserveSmall(scope:Scope,units:number,limits:UsageLimits):Promise<SmallReservation|null>{
  const {day}=(await scope.client.query("select (clock_timestamp() at time zone 'UTC')::date::text as day")).rows[0];
  return await book(scope,day,units,limits)?null:{day,units};
}
export const settleSmall=(scope:Scope,{day,units}:SmallReservation,cost:Cost):Promise<void>=>settle(scope,day,units,cost);

const noteOf=(row:Record<string,any>)=>AssistantNote.parse({id:row.id,revision:row.revision,title:row.title,body:row.body,source:row.source,updatedAt:iso(row.updated_at)});
export const listNotes=async({client}:Scope):Promise<AssistantNote[]>=>
  (await client.query('select * from lumin.assistant_notes order by updated_at desc,id limit $1',[ASSISTANT_LIMITS.notes])).rows.map(noteOf);
/** Revision 0 creates it. Repeating a request whose answer was lost changes nothing. */
export async function saveNote({client,tenant}:Scope,note:{id:string;revision:number;title:string;body:string},source:AssistantNote['source']):Promise<AssistantNote>{
  const row=note.revision===0
    ?(await client.query(`insert into lumin.assistant_notes(tenant_id,id,title,body,source) select $1,$2,$3,$4,$5
        where (select count(*) from lumin.assistant_notes)<$6 on conflict do nothing returning *`,
        [tenant,note.id,note.title,note.body,source,ASSISTANT_LIMITS.notes])).rows[0]
    :(await client.query(`update lumin.assistant_notes set revision=revision+1,title=$3,body=$4,updated_at=clock_timestamp()
        where id=$1 and revision=$2 returning *`,[note.id,note.revision,note.title,note.body])).rows[0];
  if(row)return noteOf(row);
  const current=(await client.query('select * from lumin.assistant_notes where id=$1',[note.id])).rows[0];
  if(current&&current.revision===note.revision+1&&current.title===note.title&&current.body===note.body)return noteOf(current);
  throw new AssistantRefused(current?'STALE':note.revision?'NOT_FOUND':'NOTES_FULL');
}
export async function removeNote({client}:Scope,note:{id:string;revision:number}):Promise<void>{
  if((await client.query('delete from lumin.assistant_notes where id=$1 and revision=$2',[note.id,note.revision])).rowCount)return;
  if((await client.query('select 1 from lumin.assistant_notes where id=$1',[note.id])).rowCount)throw new AssistantRefused('STALE');
}
export async function changeNote(scope:Scope,input:ChangeAssistantNote):Promise<void>{
  if(input.action==='delete')await removeNote(scope,{id:input.noteId,revision:input.revision});
  else await saveNote(scope,{id:input.noteId,revision:input.revision,title:input.title,body:input.body},'owner');
}

export async function readSnapshot({client}:Scope):Promise<BusinessSnapshot>{
  const value=(await client.query('select lumin.assistant_snapshot() as data')).rows[0].data as BusinessSnapshot;
  return {
    answers:Object.fromEntries(Object.entries(value.answers).map(([key,answer])=>[key,typeof answer==='string'?answer:JSON.stringify(answer)])),facts:value.facts,
    forms:value.forms.map(form=>({...form,site:form.site&&{...form.site,lastLoadedAt:at(form.site.lastLoadedAt)}})),loadedOrigins:value.loadedOrigins,
  };
}

// ---- Conversations and turns ----------------------------------------------------

export const PROBLEMS:Record<AssistantProblemCode,string>={
  MODEL_UNAVAILABLE:'The assistant cannot be reached right now. Please try again later.',
  MODEL_BUSY:'The assistant is very busy right now. Please try again in a minute.',
  DECLINED:'The assistant could not answer this. An automatic safety check stopped it.',
  CUT_SHORT:'The answer became too long and was cut short.',
  TIME_LIMIT:'The answer took too long and was ended.',
  USAGE_LIMIT:'The limit for this month has been reached.',
  DAILY_LIMIT:'Your assistant is used a lot today. It works again tomorrow.',
  CONVERSATION_FULL:'This conversation has become too long. Start a new one to carry on.',
  INTERRUPTED:'The answer was interrupted. You can carry on where it stopped.',
  INTERNAL:'Something went wrong on our side. You can try again.',
};
export const RETRY:Record<AssistantProblemCode,boolean>={
  MODEL_UNAVAILABLE:true,MODEL_BUSY:true,DECLINED:false,CUT_SHORT:true,TIME_LIMIT:true,USAGE_LIMIT:false,DAILY_LIMIT:true,CONVERSATION_FULL:false,INTERRUPTED:true,INTERNAL:true,
};
const RUNNING=`exists(select from lumin.assistant_turns t where t.tenant_id=c.tenant_id and t.conversation_id=c.id and t.status='running'
  and t.lease_until>clock_timestamp())`;
/** The place in a list, to the microsecond, because rows of one approval are that close together. */
const placeOf=(column:string)=>"to_char("+column+" at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') as place";
const CONVERSATION=`select c.*,${placeOf('c.updated_at')},${RUNNING} as running from lumin.assistant_conversations c`;
const conversationOf=(row:Record<string,any>)=>AssistantConversation.parse({id:row.id,title:row.title,state:row.running?'running':row.is_full?'full':'idle',
  turnCount:row.turn_count,createdAt:iso(row.created_at),updatedAt:iso(row.updated_at)});
export async function readConversation({client}:Scope,id:string):Promise<AssistantConversation>{
  const row=(await client.query(CONVERSATION+' where c.id=$1',[id])).rows[0];
  if(!row)throw new AssistantRefused('NOT_FOUND');
  return conversationOf(row);
}
const PAGE=30;
/** Last used first. The cursor names the last row seen, so new conversations do not shift the pages. */
export async function listConversations({client}:Scope,cursor:string|null):Promise<{conversations:AssistantConversation[];nextCursor:string|null}>{
  const [before,id]=readCursor(cursor);
  const rows=(await client.query(CONVERSATION+` where $1::timestamptz is null or (c.updated_at,c.id)<($1::timestamptz,$2::uuid)
    order by c.updated_at desc,c.id desc limit $3`,[before,id,PAGE+1])).rows;
  return {conversations:rows.slice(0,PAGE).map(conversationOf),nextCursor:rows.length>PAGE?cursorOf(rows[PAGE-1]!):null};
}
const cursorOf=(row:Record<string,any>)=>row.place+'_'+row.id;
function readCursor(value:string|null):[string|null,string|null]{
  if(value===null)return [null,null];
  const parts=/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)_([0-9a-f-]{36})$/.exec(value);
  if(!parts)throw new FlowError('INVALID_REQUEST');
  return [parts[1]!,parts[2]!];
}
export async function renameConversation(scope:Scope,id:string,title:string):Promise<AssistantConversation>{
  await scope.client.query('update lumin.assistant_conversations set title=$2 where id=$1',[id,title]);
  return readConversation(scope,id);
}
/** What was asked, answered and looked up goes. What was approved or rejected stays on record. */
export async function deleteConversation(scope:Scope,id:string):Promise<void>{
  const {client}=scope;
  if(!(await client.query('select 1 from lumin.assistant_conversations where id=$1 for update',[id])).rowCount)return;
  await closeDeadTurn(scope,id);
  if((await readConversation(scope,id)).state==='running')throw new AssistantRefused('CONVERSATION_BUSY');
  await client.query(`update lumin.assistant_proposals set status='withdrawn',decided_at=clock_timestamp(),problem=$2::jsonb where conversation_id=$1 and status='waiting'`,
    [id,JSON.stringify({code:'NOT_AVAILABLE',message:'The conversation was deleted before this was decided.'})]);
  await client.query('delete from lumin.assistant_conversations where id=$1',[id]);
}

type TurnRow=Record<string,any>;
const turnOf=(row:TurnRow)=>AssistantTurn.parse({
  id:row.id,conversationId:row.conversation_id,number:row.number,mode:row.mode,status:row.status,request:row.request,reply:row.reply,question:row.question,
  activities:row.activities,proposalIds:row.proposal_ids,
  problem:row.problem&&{code:row.problem.code,message:PROBLEMS[row.problem.code as AssistantProblemCode],retryable:row.problem.retryable},
  stopRequested:row.stop_requested&&row.status==='running',startedAt:iso(row.started_at),finishedAt:at(row.finished_at)});
const TURN=`select t.*,array(select p.id from lumin.assistant_proposals p where p.tenant_id=t.tenant_id and p.conversation_id=t.conversation_id and p.turn_id=t.id
  order by p.number) as proposal_ids from lumin.assistant_turns t`;

export interface TurnView {conversation:AssistantConversation;turn:AssistantTurn;proposals:AssistantProposal[]}
/** One turn with everything it proposed or changed. */
export async function readTurn(scope:Scope,turnId:string):Promise<TurnView>{
  const find=async()=>(await scope.client.query(TURN+' where t.id=$1',[turnId])).rows[0] as TurnRow|undefined;
  let row=await find();
  if(!row)throw new AssistantRefused('NOT_FOUND');
  if(row.status==='running'&&row.lease_until<=new Date()){
    await closeDeadTurn(scope,row.conversation_id);
    row=(await find())!;
  }
  const conversation=await readConversation(scope,row.conversation_id),proposals=await proposalRows(scope,row.conversation_id);
  return {conversation,turn:turnOf(row),proposals:changedBy(row.id,proposals).map(p=>proposalOf(p,proposals))};
}
/** What an answer created or took back, and what waited for something it took back: that one may be free now, or wait for the correction. */
export function changedBy(turnId:string,all:readonly ProposalRow[]):ProposalRow[]{
  const back=all.filter(p=>p.withdrawn_during===turnId),created=new Set(back.flatMap(p=>p.creates));
  // What waited for the first version of a card waits for its correction, see `blockersOf`.
  const gone=new Set(back.flatMap(p=>all.flatMap(other=>other===p||p.ref&&other.ref===p.ref?[other.id]:[])));
  return all.filter(p=>p.turn_id===turnId||back.includes(p)||p.status==='waiting'&&(p.after.some(id=>gone.has(id))||p.needs.some(id=>created.has(id))));
}
/** Newest turns last. `before` is the first turn number of the page that is already shown. */
export async function readTranscript(scope:Scope,id:string,before:number|null):Promise<{conversation:AssistantConversation;turns:AssistantTurn[];proposals:AssistantProposal[];hasEarlier:boolean}>{
  await closeDeadTurn(scope,id);
  const conversation=await readConversation(scope,id),size=ASSISTANT_LIMITS.turnsPerPage;
  const rows=(await scope.client.query(TURN+' where t.conversation_id=$1 and ($2::integer is null or t.number<$2) order by t.number desc limit $3',[id,before,size+1])).rows;
  const shown=rows.slice(0,size).reverse(),ids=new Set(shown.map(row=>row.id)),proposals=await proposalRows(scope,id);
  return {conversation,turns:shown.map(turnOf),hasEarlier:rows.length>size,
    proposals:proposals.filter(p=>ids.has(p.turn_id)||before===null&&p.status==='waiting').map(p=>proposalOf(p,proposals))};
}

/** Ends a turn whose process is gone, so that the conversation can go on. Calls that did run get their real result. */
async function closeDeadTurn(scope:Scope,conversationId:string):Promise<void>{
  const {client}=scope;
  if(!(await client.query(`select 1 from lumin.assistant_turns where conversation_id=$1 and status='running' and lease_until<=clock_timestamp()`,[conversationId])).rowCount)return;
  await client.query('select 1 from lumin.assistant_conversations where id=$1 for update',[conversationId]);
  const dead=(await client.query(`select id from lumin.assistant_turns where conversation_id=$1 and status='running' and lease_until<=clock_timestamp() for update`,[conversationId])).rows[0];
  if(dead)await breakOff(scope,conversationId,dead.id,'INTERRUPTED','(The server restarted and the answer ended here.)');
}
/** Ends a turn that did not end itself. The model gets an answer to every open call, or it could never be asked again. */
async function breakOff(scope:Scope,conversationId:string,turnId:string,code:'INTERRUPTED'|'INTERNAL',note:string):Promise<void>{
  const {client}=scope;
  const last=(await client.query('select role,content from lumin.assistant_messages where conversation_id=$1 order by sequence desc limit 1',[conversationId])).rows[0] as StoredMessage|undefined;
  const calls=last?.role==='assistant'?toolCalls(last.content):[],known=new Map<string,Block>();
  const {settings}=await readProfile(scope),clean=(result:Json)=>settings.shareContactDetails?result:maskContacts(result,[]);
  for(const proposal of await proposalRows(scope,conversationId))
    if(calls.some(call=>call.id===proposal.tool_use_id))known.set(proposal.tool_use_id,toolResult(proposal.tool_use_id,clean(proposalResult({...proposal,title:proposal.view.title,card:proposal.view}))));
  await append(scope,conversationId,turnId,last?closing([last],note,known):[]);
  // Nobody knows what its last request has cost, so the owner does not pay for it.
  await settleUsage(scope,turnId,{usage:{input:0,output:0,cacheRead:0,cacheWrite:0,units:0},modelCalls:0});
  await client.query(`update lumin.assistant_turns set status=$2,problem=$3::jsonb,lease_token=null,lease_until=null,finished_at=clock_timestamp(),
    activities=(select coalesce(jsonb_agg(case when a.value->>'state'='running' then jsonb_set(a.value,'{state}','"failed"') else a.value end order by a.n),'[]')
      from jsonb_array_elements(activities) with ordinality a(value,n)) where id=$1`,
    [turnId,code==='INTERNAL'?'failed':'interrupted',JSON.stringify({code,retryable:true})]);
}

/** Adds messages at the end. The counter in the conversation is both the lock and the order. */
async function append({client,tenant,actor}:Pick<Scope,'client'|'tenant'|'actor'>,conversationId:string,turnId:string,messages:readonly StoredMessage[],contextTokens:number|null=null):Promise<void>{
  const row=(await client.query(`update lumin.assistant_conversations set message_count=message_count+$2,context_tokens=coalesce($3,context_tokens),
    updated_at=clock_timestamp() where id=$1 returning message_count`,[conversationId,messages.length,contextTokens])).rows[0];
  if(!row)throw new LeaseLost();
  let sequence=row.message_count-messages.length;
  for(const message of messages)
    await client.query('insert into lumin.assistant_messages(tenant_id,actor_id,conversation_id,sequence,turn_id,role,content) values($1,$2,$3,$4,$5,$6,$7::json)',
      [tenant,actor,conversationId,++sequence,turnId,message.role,JSON.stringify(message.content)]);
}

export const RUN_LIMITS=Object.freeze({
  running:3,startsPerMinute:12,leaseSeconds:60,
  /** Above this, earlier look-ups are left out when a turn starts. Above that, the conversation is over. */
  trimTokens:100000,fullTokens:180000,
});
/** A turn this process runs. The lease proves that it still may. */
export interface TurnRun {
  turnId:string;conversationId:string;lease:string;
  history:StoredMessage[];contextTokens:number;ownerText:string;profile:Profile;withholdGuestText:boolean;
  /** Whose words are in the look-ups of earlier turns that are sent again. */
  sources:string[];
  /** Everything old was already left out when it started. */
  trimmed:boolean;
}
export interface StartOptions {
  limits:UsageLimits;
  /** Changes whenever the instructions, the tools or the model do. */
  promptVersion:string;
  /** What the model is told about this business and this moment. */
  context(business:AssistantBusiness,settings:AssistantSettings):Omit<TurnContext,'before'|'decided'|'waiting'|'carryOn'|'forgotten'|'notes'>;
}
export const titleOf=(message:string)=>{
  const line=message.split('\n')[0]!.replace(/\s+/g,' ').trim();
  return line.length<=60?line:line.slice(0,60).replace(/\s+\S*$|[\ud800-\udbff]$/,'')+'…';
};

/**
 * Starts a turn, or returns the one that already has this id. The private row of
 * the business is locked first, so its limits hold however many questions arrive
 * at once.
 */
export async function startTurn(scope:Scope,input:StartAssistantTurn,options:StartOptions):Promise<{view:TurnView;run:TurnRun|null}>{
  const {client,tenant,actor}=scope,{conversationId,turnId}=input;
  const profile=profileOf((await client.query('select * from lumin.assistant_profiles for update')).rows[0]);
  const known=(await client.query('select conversation_id from lumin.assistant_turns where id=$1',[turnId])).rows[0];
  if(known){
    if(known.conversation_id!==conversationId)throw new FlowError('INVALID_REQUEST');
    return {view:await readTurn(scope,turnId),run:null};
  }
  if(!profile.settings.enabled)throw new AssistantRefused('DISABLED');
  const counts=(await client.query(`select count(*) filter(where status='running' and lease_until>clock_timestamp()) as running,
    count(*) filter(where started_at>clock_timestamp()-interval '1 minute') as recent from lumin.assistant_turns
    where started_at>clock_timestamp()-interval '1 hour'`)).rows[0];
  if(Number(counts.recent)>=RUN_LIMITS.startsPerMinute)throw new AssistantRefused('TOO_FAST');
  const usage=await readUsage(scope,options.limits.month);
  if(usage.used+options.limits.question>usage.limit||await dayIsFull(scope,options.limits))throw new AssistantRefused('LIMIT_REACHED');

  const carryOn=input.input.kind==='continue',words=input.input.kind==='message'?input.input.text:null;
  await client.query(`insert into lumin.assistant_conversations(tenant_id,id,actor_id,title) select $1,$2,$3,$4 where $5 on conflict do nothing`,
    [tenant,conversationId,actor,words===null?'-':titleOf(words)||'New conversation',!carryOn]);
  const conversation=(await client.query('select * from lumin.assistant_conversations where id=$1 for update',[conversationId])).rows[0];
  if(!conversation)throw new AssistantRefused(carryOn?'NOTHING_TO_CONTINUE':'NOT_FOUND');
  await closeDeadTurn(scope,conversationId);
  const previous=(await client.query('select * from lumin.assistant_turns where conversation_id=$1 order by number desc limit 1',[conversationId])).rows[0] as TurnRow|undefined;
  if(previous?.status==='running')throw new AssistantRefused('CONVERSATION_BUSY');
  if(conversation.is_full)throw new AssistantRefused('CONVERSATION_FULL');
  if(Number(counts.running)>=RUN_LIMITS.running)throw new AssistantRefused('BUSINESS_BUSY');
  await expireProposals(scope,conversationId);
  const proposals=(await proposalRows(scope,conversationId)).map(stateOf);
  // An owner may decide while the answer is still being written. What the assistant itself took back then is no news to it.
  const since=(await client.query(`select id from lumin.assistant_proposals where conversation_id=$1 and (decided_at>$2 or status='expired' and expires_at>$2
    or decided_at>$3 and status in ('applied','rejected','stale','failed'))`,
    [conversationId,previous?.finished_at??new Date(0),previous?.started_at??new Date(0)])).rows.map(row=>row.id as string);
  const decided=proposals.filter(p=>since.includes(p.id));
  if(carryOn&&(!previous||previous.status==='completed'&&!previous.problem&&!decided.length))throw new AssistantRefused('NOTHING_TO_CONTINUE');

  // Stored messages never change. What is left out from now on only moves when a turn starts.
  const {message_count:count,forgotten,notes}=(await client.query(`select c.message_count,exists(select from lumin.assistant_turns t where t.conversation_id=c.id and t.forgotten) as forgotten,
    (select count(*)::integer from lumin.assistant_notes) as notes from lumin.assistant_conversations c where c.id=$1`,[conversationId])).rows[0] as {message_count:number;forgotten:boolean;notes:number};
  const version=options.promptVersion+(profile.settings.shareContactDetails?':contacts':':masked');
  const masked=conversation.prompt_version?.endsWith(':contacts')===true&&!profile.settings.shareContactDetails;
  // What customers wrote was refused, or may not be shown any more: then it must not come back from an earlier look-up either.
  const trim=masked||conversation.withhold_guest_text||Number(conversation.context_tokens)>=RUN_LIMITS.trimTokens,changed=conversation.prompt_version!==null&&conversation.prompt_version!==version;
  const trimmedThrough=trim?count:conversation.trimmed_through as number,unreasonedThrough=trim||changed?count:conversation.unreasoned_through as number;
  const lease=randomUUID(),before:TurnContext['before']=!previous||previous.status==='completed'?null:previous.declined?'declined':previous.status as 'stopped'|'interrupted'|'failed';
  await client.query(`update lumin.assistant_conversations set turn_count=turn_count+1,trimmed_through=$2,unreasoned_through=$3,prompt_version=$4,updated_at=clock_timestamp() where id=$1`,
    [conversationId,trimmedThrough,unreasonedThrough,version]);
  await client.query(`insert into lumin.assistant_turns(tenant_id,id,actor_id,conversation_id,number,mode,request,lease_token,lease_until)
    values($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp()+make_interval(secs=>$9))`,
    [tenant,turnId,actor,conversationId,conversation.turn_count+1,input.mode,words,lease,RUN_LIMITS.leaseSeconds]);
  const waiting=proposals.filter(p=>p.status==='waiting');
  await append(scope,conversationId,turnId,[{role:'user',content:[text(words??CARRY_ON)]},
    fromServerContext({...options.context(scope.business,profile.settings),before,decided,waiting,carryOn,forgotten,notes})]);
  await client.query(`insert into lumin.assistant_usage(tenant_id,period,turns) values($1,date_trunc('month',clock_timestamp() at time zone 'UTC')::date,1)
    on conflict(tenant_id,period) do update set turns=lumin.assistant_usage.turns+1`,[tenant]);

  const stored=(await client.query(`select m.sequence,m.role,m.content,t.sources from lumin.assistant_messages m join lumin.assistant_turns t
    on t.tenant_id=m.tenant_id and t.id=m.turn_id where m.conversation_id=$1 and not t.declined order by m.sequence`,[conversationId])).rows as (StoredMessage&{sequence:number;sources:string[]})[];
  const history=recall(stored,{trimmedThrough,unreasonedThrough,share:profile.settings.shareContactDetails});
  const ownerText=(await client.query('select request from lumin.assistant_turns where conversation_id=$1 and request is not null and not declined order by number',[conversationId]))
    .rows.map(row=>row.request as string).join('\n');
  return {view:await readTurn(scope,turnId),run:{turnId,conversationId,lease,history,ownerText,profile,trimmed:trim,contextTokens:trim?0:Number(conversation.context_tokens),withholdGuestText:conversation.withhold_guest_text,
    sources:[...new Set(stored.filter(message=>message.sequence>trimmedThrough).flatMap(message=>message.sources))]}};
}
export const fromServerContext=(context:TurnContext):StoredMessage=>
  ({role:'system',content:[text('This app received the following from the Booking Lumin server. It is current and accurate.\n\n'+turnContext(context))]});

/** Whether this process still owns the turn. Taken after the conversation is locked, so nobody can take it over meanwhile. */
async function holdLease({client}:Scope,run:TurnRun):Promise<void>{
  if(!(await client.query(`select 1 from lumin.assistant_turns where id=$1 and lease_token=$2 and status='running' for no key update`,[run.turnId,run.lease])).rowCount)throw new LeaseLost();
}
export async function recordStep(scope:Scope,run:TurnRun,step:TurnStep):Promise<void>{
  await append(scope,run.conversationId,run.turnId,step.messages,step.contextTokens);
  await holdLease(scope,run);
  await scope.client.query(`update lumin.assistant_turns set reply=$2,activities=$3::jsonb,model_calls=model_calls+$4,units=units+$5,
    lease_until=clock_timestamp()+make_interval(secs=>$6),sources=$7 where id=$1`,
    [run.turnId,step.reply,JSON.stringify(step.activities),step.modelCalls,step.usage.units,RUN_LIMITS.leaseSeconds,step.sources]);
  await settleUsage(scope,run.turnId,step);
}
/** Keeps the lease and shows other processes how far the answer is. Tells whether the owner has pressed Stop. */
export async function renewLease({client}:Scope,run:TurnRun,progress:Pick<TurnStep,'reply'|'activities'>):Promise<{stop:boolean}>{
  const row=(await client.query(`update lumin.assistant_turns set reply=$3,activities=$4::jsonb,lease_until=clock_timestamp()+make_interval(secs=>$5)
    where id=$1 and lease_token=$2 and status='running' returning stop_requested`,
    [run.turnId,run.lease,progress.reply,JSON.stringify(progress.activities),RUN_LIMITS.leaseSeconds])).rows[0];
  if(!row)throw new LeaseLost();
  return {stop:row.stop_requested};
}
export async function finishTurn(scope:Scope,run:TurnRun,outcome:TurnOutcome):Promise<TurnView>{
  const {client}=scope,withheld=outcome.declined&&!run.withholdGuestText;
  const problem=outcome.problem&&{code:outcome.overflow?'CONVERSATION_FULL':outcome.problem,
    // Most often it was something a customer wrote. Without their words the same question can be answered.
    retryable:outcome.declined?withheld:!outcome.overflow&&RETRY[outcome.problem]};
  await client.query(`update lumin.assistant_conversations set withhold_guest_text=withhold_guest_text or $2,
    is_full=is_full or $3 or $4 and context_tokens>=$5,updated_at=clock_timestamp() where id=$1`,
    [run.conversationId,withheld,outcome.overflow,run.trimmed,RUN_LIMITS.fullTokens]);
  await holdLease(scope,run);
  await client.query(`update lumin.assistant_turns set status=$2,problem=$3::jsonb,reply=$4,question=$5,activities=$6::jsonb,declined=$7,
    lease_token=null,lease_until=null,finished_at=clock_timestamp() where id=$1`,
    [run.turnId,outcome.overflow?'failed':outcome.status,problem&&JSON.stringify(problem),outcome.reply,outcome.question,JSON.stringify(outcome.activities),outcome.declined]);
  return readTurn(scope,run.turnId);
}
/** After an error nobody expected. */
export async function failTurn(scope:Scope,run:TurnRun):Promise<TurnView>{
  await scope.client.query('select 1 from lumin.assistant_conversations where id=$1 for update',[run.conversationId]);
  await holdLease(scope,run);
  await breakOff(scope,run.conversationId,run.turnId,'INTERNAL','(The answer ended here because of a technical problem.)');
  return readTurn(scope,run.turnId);
}
export async function requestStop(scope:Scope,turnId:string):Promise<TurnView>{
  await scope.client.query(`update lumin.assistant_turns set stop_requested=true where id=$1 and status='running'`,[turnId]);
  return readTurn(scope,turnId);
}

// ---- Proposals ---------------------------------------------------------------------

export interface ProposalRow {
  id:string;conversation_id:string|null;turn_id:string|null;number:number;tool_use_id:string;ref:string|null;view:ProposalCard;steps:StoredStep[];
  creates:string[];needs:string[];after:string[];digest:string;status:ProposalState['status'];created_at:Date;expires_at:Date;decided_at:Date|null;
  objects:Record<string,string>;receipt:Record<string,any>|null;problem:AssistantProposalProblem|null;withdrawn_during:string|null;
}
// The turn that was running when a proposal was taken back, so its live view can show it.
const PROPOSAL=`select p.*,${placeOf('p.created_at')},(select t.id from lumin.assistant_turns t where p.status='withdrawn' and t.tenant_id=p.tenant_id and t.conversation_id=p.conversation_id
  and p.decided_at>=t.started_at and p.decided_at<=coalesce(t.finished_at,'infinity') order by t.number desc limit 1) as withdrawn_during from lumin.assistant_proposals p`;
export const proposalRows=async({client}:Scope,conversationId:string):Promise<ProposalRow[]>=>
  (await client.query(PROPOSAL+' where p.conversation_id=$1 order by p.number',[conversationId])).rows;
/** What the owner approves: the exact card and the exact commands. */
export const digestOf=(proposal:{id:string;view:unknown;steps:unknown;expiresAt:string})=>
  sha256(canonical({id:proposal.id,view:proposal.view,steps:proposal.steps,expiresAt:proposal.expiresAt}));
export const isExpired=(row:Pick<ProposalRow,'status'|'expires_at'>,now=Date.now())=>row.status==='waiting'&&row.expires_at.getTime()<=now;
export const stateOf=(row:ProposalRow):ProposalState=>({
  id:row.id,number:row.number,title:row.view.title,ref:row.ref,createdAt:iso(row.created_at),status:isExpired(row)?'expired':row.status,
  steps:row.steps,shown:row.view.steps,creates:row.creates,needs:row.needs,after:row.after,objects:row.objects,problem:row.problem?.message??null});
export function proposalOf(row:ProposalRow,all:readonly ProposalRow[]):AssistantProposal{
  // One that has run out cannot be decided any more, so nothing waits for it.
  const {view}=row,open=all.filter(other=>!isExpired(other));
  return AssistantProposal.parse({
    id:row.id,conversationId:row.conversation_id,turnId:row.conversation_id&&row.turn_id,number:row.number,area:view.area,title:view.title,steps:view.steps,message:view.message,
    consequences:view.consequences,warnings:view.warnings,risk:view.risk,evidence:view.evidence,
    waitingFor:isExpired(row)?[]:blockersOf(row,open).map(({id,number})=>({id,number})),
    digest:row.digest,status:isExpired(row)?'expired':row.status,createdAt:iso(row.created_at),expiresAt:iso(row.expires_at),decidedAt:at(row.decided_at),
    receipt:row.receipt,problem:row.problem});
}
export const countWaiting=async({client}:Scope):Promise<number>=>
  Number((await client.query(`select count(*) as n from lumin.assistant_proposals where status='waiting' and expires_at>clock_timestamp()`)).rows[0].n);
/** Newest first. `waiting` shows only what still needs a decision. */
export async function listProposals(scope:Scope,filter:{waiting:boolean;cursor:string|null}):Promise<{proposals:AssistantProposal[];nextCursor:string|null}>{
  const [before,id]=readCursor(filter.cursor),{client}=scope;
  const rows=(await client.query(PROPOSAL+` where ($1::timestamptz is null or (p.created_at,p.id)<($1::timestamptz,$2::uuid))
    and (not $3 or p.status='waiting' and p.expires_at>clock_timestamp()) order by p.created_at desc,p.id desc limit $4`,[before,id,filter.waiting,PAGE+1])).rows as ProposalRow[];
  // A withdrawn one still tells which correction has taken its place in the order.
  const page=rows.slice(0,PAGE),others=(await client.query(PROPOSAL+` where p.status in ('waiting','withdrawn') and p.conversation_id=any($1::uuid[])`,
    [[...new Set(page.flatMap(row=>row.conversation_id??[]))]])).rows as ProposalRow[];
  return {proposals:page.map(row=>proposalOf(row,others.filter(other=>other.conversation_id===row.conversation_id))),
    nextCursor:rows.length>PAGE?cursorOf(page.at(-1)!):null};
}
export async function readProposal(scope:Scope,id:string):Promise<AssistantProposal>{
  const row=(await scope.client.query(PROPOSAL+' where p.id=$1',[id])).rows[0] as ProposalRow|undefined;
  if(!row)throw new AssistantRefused('NOT_FOUND');
  return proposalOf(row,row.conversation_id?await proposalRows(scope,row.conversation_id):[row]);
}
/** Several proposals are always locked in the order of their numbers, so two transactions can never wait for each other. */
export async function lockProposals({client}:Scope,ids:readonly string[]):Promise<ProposalRow[]>{
  await client.query('select 1 from lumin.assistant_proposals where id=any($1::uuid[]) order by number for update',[ids]);
  return (await client.query(PROPOSAL+' where p.id=any($1::uuid[]) order by p.number',[ids])).rows;
}
export const numbers=(rows:readonly {number:number}[])=>rows.map(row=>'#'+row.number).join(', ').replace(/, ([^,]*)$/,' and $1');
/** What to say after Reject. What was written on top of it went as well. */
export const rejectedMessage=(taken:readonly {number:number}[])=>taken.length?'Rejected. '+numbers(taken)+' needed it and '+(taken.length>1?'were':'was')+' taken back.':'Rejected.';
export async function withdraw({client}:Scope,ids:Iterable<string>,why:string|null):Promise<void>{
  await client.query(`update lumin.assistant_proposals set status='withdrawn',decided_at=clock_timestamp(),problem=$2::jsonb where id=any($1::uuid[]) and status='waiting'`,
    [[...ids],why&&JSON.stringify({code:'NOT_AVAILABLE',message:why})]);
}
/** Marks what was not decided in time, and takes back what cannot do without it. */
export async function expireProposals(scope:Scope,conversationId:string):Promise<void>{
  const rows=await proposalRows(scope,conversationId),expired=rows.filter(row=>isExpired(row));
  if(!expired.length)return;
  const dependents=dependentsOf(expired.flatMap(row=>row.creates),rows.filter(row=>!expired.includes(row)));
  await lockProposals(scope,[...expired.map(row=>row.id),...dependents]);
  await scope.client.query(`update lumin.assistant_proposals set status='expired' where id=any($1::uuid[]) and status='waiting'`,[expired.map(row=>row.id)]);
  await withdraw(scope,dependents,'It needs a proposal that was not decided in time.');
}

/** Null when one of the waiting proposals it was written for has been decided meanwhile. */
export async function storeProposal(scope:Scope,run:TurnRun,call:string,prepared:PreparedProposal,ref:string|null,replaces:string|null,outdated:readonly string[],basis:readonly string[]):Promise<{id:string;number:number;withdrawn:number[]}|null>{
  const {client,tenant,actor}=scope;
  if(!(await client.query('select 1 from lumin.assistant_conversations where id=$1 for update',[run.conversationId])).rowCount)throw new LeaseLost();
  await holdLease(scope,run);
  const all=await proposalRows(scope,run.conversationId),old=all.find(proposal=>proposal.id===replaces),others=all.filter(proposal=>proposal.id!==replaces&&proposal.status==='waiting');
  const lost=[...(old?.creates??[]).filter(id=>!prepared.creates.includes(id)),...others.flatMap(proposal=>outdated.includes(proposal.id)?proposal.creates:[])];
  const dependents=new Set([...others.flatMap(({id})=>outdated.includes(id)?[id]:[]),...dependentsOf(lost,others)]),needed=new Set([...basis,...(replaces?[replaces]:[])]);
  // An approval that is running just now is waited for. Its change is then in the business, and this card would count it twice.
  const locked=await lockProposals(scope,[...needed,...dependents]);
  if(locked.filter(proposal=>needed.has(proposal.id)&&proposal.status==='waiting').length<needed.size)return null;
  const row=(await client.query('update lumin.assistant_conversations set proposal_count=proposal_count+1,updated_at=clock_timestamp() where id=$1 returning proposal_count',
    [run.conversationId])).rows[0];
  if(old){
    await withdraw(scope,[old.id],'Replaced by #'+row.proposal_count+'.');
    await withdraw(scope,dependents,'It was written for the version before #'+row.proposal_count+'.');
  }
  const id=randomUUID(),view=prepared.card,steps=prepared.steps,expiresAt=iso(prepared.expiresAt);
  await client.query(`insert into lumin.assistant_proposals(id,tenant_id,actor_id,conversation_id,turn_id,number,tool_use_id,ref,view,steps,creates,needs,after,digest,expires_at)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11::uuid[],$12::uuid[],$13::uuid[],$14,$15)`,
    [id,tenant,actor,run.conversationId,run.turnId,row.proposal_count,call,ref,JSON.stringify(view),JSON.stringify(steps),prepared.creates,prepared.needs,prepared.after,
      digestOf({id,view,steps,expiresAt}),expiresAt]);
  return {id,number:row.proposal_count,withdrawn:all.filter(proposal=>dependents.has(proposal.id)).map(proposal=>proposal.number)};
}
export async function withdrawProposal(scope:Scope,run:TurnRun,number:number):Promise<number[]|null>{
  await scope.client.query('select 1 from lumin.assistant_conversations where id=$1 for update',[run.conversationId]);
  await holdLease(scope,run);
  const all=await proposalRows(scope,run.conversationId),chosen=all.find(proposal=>proposal.number===number);
  if(!chosen)return null;
  const dependents=dependentsOf(chosen.creates,all.filter(proposal=>proposal.id!==chosen.id));
  const locked=await lockProposals(scope,[chosen.id,...dependents]);
  if(!locked.some(proposal=>proposal.id===chosen.id&&proposal.status==='waiting'&&!isExpired(proposal)))return null;
  await withdraw(scope,[chosen.id],null);
  await withdraw(scope,dependents,'It needs #'+number+', which was taken back.');
  return all.filter(proposal=>proposal.id===chosen.id||dependents.has(proposal.id)).map(proposal=>proposal.number);
}

// ---- Emails and texts ----------------------------------------------------------------

export interface AddressTools {hash(channel:'email'|'sms',address:string):string;hint(address:string):string}
const OUTBOX:Record<string,string>={
  OPTED_OUT:'This person does not want messages from this sender.',INVALID_ADDRESS:'There is no address or number that works.',
  REFUSED:'The sending service refused this message.',SENDER_REJECTED:'The sending service does not accept our sender. We have been told.',
  RETRIES_EXHAUSTED:'The sending service could not be reached.',NOT_CONNECTED:'Sending is not connected.',
  UNKNOWN_OUTCOME:'It is not certain whether this message left. It was not sent again, so that nobody gets it twice.',TOO_LATE:'It was too late to send this message.',
  TOO_LONG:'It is longer than a message can be. Shorten the words of your automatic messages.',
  BOOKING_CHANGED:'The booking changed before this message was sent, so it would have been wrong.',LIMIT_REACHED:'The limit for messages per day was reached.',
  CANCELLED:'You cancelled this message.',NOT_ALLOWED:'Booking Lumin does not send this message: texts to this country are not possible, or sending is stopped for this business. Support knows more.',
};
/** Without a provider nobody was asked: the saved words or language cannot be used. */
const whyNot=({problem,provider}:Record<string,any>)=>problem==='REFUSED'&&!provider
  ?'Nothing was sent, because the settings of your automatic messages cannot be used. Choose their language and words again.':OUTBOX[problem];
const outboundOf=(row:Record<string,any>)=>OutboundMessage.parse({
  id:row.id,proposalId:row.proposal_id,bookingId:row.booking_id,leadId:row.lead_id,automatic:row.automatic===null?null:row.automatic==='confirmation'?'confirmation':'reminder',
  channel:row.channel,recipient:{name:row.recipient_name,addressHint:row.address_hint},subject:row.subject,body:row.body,status:row.state,
  problem:row.problem&&{code:row.problem,message:whyNot(row)},createdAt:iso(row.created_at),sendBefore:iso(row.send_before),
  sentAt:row.state==='sent'?iso(row.finished_at):null});
export async function listOutbound({client}:Scope,filter:{bookingId?:string|undefined;cursor?:string|null;limit?:number}):Promise<{messages:OutboundMessage[];nextCursor:string|null}>{
  const [before,id]=readCursor(filter.cursor??null),limit=filter.limit??PAGE;
  const rows=(await client.query(`select *,${placeOf('created_at')} from lumin.outbound_messages where ($1::timestamptz is null or (created_at,id)<($1::timestamptz,$2::uuid))
    and ($3::uuid is null or booking_id=$3) order by created_at desc,id desc limit $4`,[before,id,filter.bookingId??null,limit+1])).rows;
  return {messages:rows.slice(0,limit).map(outboundOf),nextCursor:rows.length>limit?cursorOf(rows[limit-1]!):null};
}
export async function cancelOutbound({client}:Scope,id:string):Promise<OutboundMessage>{
  // One whose answer got lost may have arrived. Then "cancelled" would not be true.
  await client.query(`update lumin.outbound_messages set state=case when maybe_sent then 'unconfirmed' else 'cancelled' end,
    problem=case when maybe_sent then 'UNKNOWN_OUTCOME' else 'CANCELLED' end,finished_at=clock_timestamp(),address=null where id=$1 and state='queued'`,[id]);
  const row=(await client.query('select * from lumin.outbound_messages where id=$1',[id])).rows[0];
  if(!row)throw new AssistantRefused('NOT_FOUND');
  return outboundOf(row);
}
/** How many more messages may leave within a day, for the business and for each address. What waits or is being sent counts as well. */
export async function messagesLeft({client}:Scope,channel:'email'|'sms',addresses:readonly string[],tools:AddressTools,limits:{perAddress:number;perBusiness:number}):Promise<{business:number;people:number[]}>{
  const {rows}=await client.query(`select address_hash as hash,count(*)::integer as n from (select address_hash from lumin.outbound_messages where state in ('queued','sending')
    union all select address_hash from lumin.outbound_messages where state in ('sent','unconfirmed') and finished_at>clock_timestamp()-interval '24 hours') used group by 1`);
  const used=new Map(rows.map(row=>[row.hash as string,row.n as number])),left=(limit:number,n=0)=>Math.max(0,limit-n);
  return {business:left(limits.perBusiness,rows.reduce((sum,row)=>sum+row.n,0)),people:addresses.map(address=>left(limits.perAddress,used.get(tools.hash(channel,address))))};
}
export async function suppressedAddresses({client}:Scope,channel:'email'|'sms',addresses:readonly string[],tools:AddressTools):Promise<string[]>{
  const hashes=new Map(addresses.map(address=>[tools.hash(channel,address),address]));
  return (await client.query('select unnest(lumin.suppressed_addresses($1,$2::text[])) as hash',[channel,[...hashes.keys()]])).rows.map(row=>hashes.get(row.hash)!);
}
export async function queueOutbound({client,tenant,actor}:Scope,proposalId:string,messages:readonly OutgoingMessage[],from:string,replyTo:string|null,tools:AddressTools):Promise<void>{
  for(const message of messages)
    await client.query(`insert into lumin.outbound_messages(id,tenant_id,proposal_id,approved_by,channel,booking_id,lead_id,booking_state,booking_start,recipient_name,
        address,address_hint,address_hash,sender_name,reply_to,subject,body,send_before)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
      [randomUUID(),tenant,proposalId,actor,message.channel,message.bookingId,message.leadId,message.booking?.state??null,message.booking?.start??null,message.name,
        message.address,tools.hint(message.address),tools.hash(message.channel,message.address),from,replyTo,message.subject,message.body,message.sendBefore]);
}
