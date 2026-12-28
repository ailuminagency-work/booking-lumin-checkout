import type {Pool} from 'pg';
import {ZodError} from 'zod';
import {receiptMessage,type AssistantConnectionStatus,type AssistantDecision,type AssistantProposalProblem,type DecideAssistantProposal} from '@lumin/contracts';
import {applyProposal,blockersOf,BusyBusiness,createdObjects,dependentsOf,kindOf,realView,RefusedProposal,StaleProposal,unfitWithout,type AppliedProposal,type Kinds,type WritePort} from '@lumin/assistant';
import {
  AssistantRefused,DatabaseBusy,digestOf,expireProposals,isTransient,listNotes,listOutbound,lockProposals,proposalOf,proposalRows,queueOutbound,readProposal,
  messagesLeft,numbers,readSnapshot,rejectedMessage,removeNote,saveNote,scoped,stateOf,suppressedAddresses,withdraw,type AddressTools,type ProposalRow,type Scope,
} from './assistant-store';
import {nestedPool} from './nested-transaction';
import {FlowError} from './repository';

/**
 * Carries out what an owner approved. The change, the record that it was
 * applied and the receipt are one transaction: either all of it is there
 * afterwards or none of it, whatever fails and whenever the process dies.
 */

export type OwnerPort=Omit<WritePort,'notes'|'snapshot'|'messages'>;
export interface Messaging extends AddressTools {
  status():{email:AssistantConnectionStatus;sms:AssistantConnectionStatus};
  sender():{email:string|null;sms:string|null};
  smsAllowed(number:string):boolean;
  limits:{perAddress:number;perBusiness:number};
}
type Run=<T>(work:(scope:Scope)=>Promise<T>)=>Promise<T>;
/** Everything the assistant can reach for one owner: the owner functions plus its own records. */
export function completePort(owner:OwnerPort,own:Run,messaging:Messaging|null,proposalId='00000000-0000-4000-8000-000000000000'):WritePort{
  return {
    ...owner,
    snapshot:{read:()=>own(readSnapshot)},
    notes:{list:()=>own(listNotes),save:note=>own(scope=>saveNote(scope,note,'assistant')),remove:note=>own(scope=>removeNote(scope,note))},
    // Messages are about bookings and enquiries, so there are none without them.
    ...(messaging&&owner.operations?{messages:{
      status:()=>messaging.status(),sender:()=>messaging.sender(),smsAllowed:number=>messaging.smsAllowed(number),
      suppressed:(channel,addresses)=>own(scope=>suppressedAddresses(scope,channel,addresses,messaging)),
      left:(channel,addresses)=>own(scope=>messagesLeft(scope,channel,addresses,messaging,messaging.limits)),
      list:filter=>own(async scope=>(await listOutbound(scope,filter)).messages),
      queue:(messages,from,replyTo)=>own(scope=>queueOutbound(scope,proposalId,messages,from,replyTo,messaging)),
    }}:{}),
  };
}

/** Nothing was changed, and the same approval can succeed a little later. */
class TryAgain extends Error {
  constructor(message:string){super(message);this.name='TryAgain';}
}
/** Something else had the business locked, or the connection broke. */
const BUSY='This was not possible at this very moment. Nothing was changed. Please try again.';
const CHECKOUT='A customer is booking this right now. Nothing was changed. Try again in about ten minutes.';
const SERVER:Partial<Record<string,AssistantProposalProblem>>={
  CONFLICT:{code:'STALE',message:'This no longer fits: something has changed since the proposal was written, or a booking stands in the way. Ask your assistant to look at it again.'},
  NOT_AVAILABLE:{code:'NOT_AVAILABLE',message:'Something this proposal is about does not exist any more.'},
  INVALID_REQUEST:{code:'NOT_ALLOWED',message:'Booking Lumin did not accept these values. Ask your assistant to look at it again.'},
  UNSUPPORTED_CONFIG:{code:'NOT_CONNECTED',message:'This part of Booking Lumin is not switched on.'},
};
/** Why it was not applied, for good. Null when that cannot be said. */
function problemOf(error:unknown):AssistantProposalProblem|null{
  if(error instanceof StaleProposal)return {code:'STALE',message:error.message};
  if(error instanceof RefusedProposal)return {code:'NOT_ALLOWED',message:error.message};
  if(error instanceof AssistantRefused)return {code:error.reason==='STALE'?'STALE':'NOT_ALLOWED',
    message:error.reason==='NOTES_FULL'?'All notes are in use. Delete one first.':'This has changed since the proposal was written.'};
  if(error instanceof FlowError)return SERVER[error.code]??null;
  return null;
}
/** For the operator's log: a code or fixed words, never a message that could quote business data. */
export function describe(error:unknown):string{
  if(error instanceof FlowError)return error.code+(error.cause===undefined?'':' ('+describe(error.cause)+')');
  // Only where something does not fit, not what is there.
  if(error instanceof ZodError)return 'ZodError at '+error.issues.slice(0,3).map(issue=>issue.path.join('.')||'the top').join(', ').slice(0,200);
  return error instanceof Error?[error.name,(error as {code?:unknown}).code,/^[A-Z][A-Z_]+(?: [\w.]+)?$/.test(error.message)?error.message:''].filter(Boolean).join(' '):'unknown';
}
export interface ApprovalEvent {event:'assistant_approval_failed'|'assistant_check_failed';proposalId:string;kinds:string[];error:string}

export function createApprovals(options:{
  pool:Pool;kinds:Kinds;messaging:Messaging|null;
  /** The owner functions, working on the given connections. */
  owner(db:Pool,actor:string,tenant:string):OwnerPort;
  report?:(event:ApprovalEvent)=>void;
}){
  const {pool,kinds,messaging}=options;

  async function execute(scope:Scope,row:ProposalRow,created:ReadonlyMap<string,string>):Promise<AppliedProposal>{
    const {client,actor,tenant}=scope,nested=nestedPool(client);
    const own:Run=async work=>{await client.query('set local role lumin_assistant');return work(scope);};
    try{
      const applied=await applyProposal(completePort(options.owner(nested,actor,tenant),own,messaging,row.id),row.steps,created,kinds,
        (serviceId,resourceId)=>own(async()=>(await client.query('select lumin.assistant_checkout_running($1::uuid,$2::uuid) as running',[serviceId,resourceId])).rows[0].running));
      // Whatever the database checks only at the end has to be checked while it can still be undone.
      await client.query('set constraints all immediate');
      await client.query('release savepoint execution');
      return applied;
    }catch(error){
      if(error instanceof BusyBusiness)throw new TryAgain(CHECKOUT);
      if(isTransient(nested.failure)||isTransient((error as {code?:unknown}|null)?.code))throw new TryAgain(BUSY);
      throw error;
    }
  }

  /**
   * What was written while a proposal counted that is not applied now, and says something else without it. Whatever stays is
   * checked again when it is approved, so nothing that goes wrong here may keep the owner from rejecting something.
   */
  async function withoutIt(scope:Scope,rejected:ProposalRow,before:readonly ProposalRow[]):Promise<Set<string>>{
    const {client,actor,tenant}=scope,nested=nestedPool(client),states=before.map(stateOf);
    const own:Run=async work=>{await client.query('set local role lumin_assistant');return work(scope);};
    await client.query('savepoint look');
    try{
      const unfit=await unfitWithout(rejected.id,states,realView(completePort(options.owner(nested,actor,tenant),own,messaging)),kinds);
      return new Set([...unfit,...dependentsOf(states.filter(item=>unfit.includes(item.id)).flatMap(item=>item.creates),states.filter(item=>item.id!==rejected.id))]);
    }catch(error){
      if(!nested.failure&&!(error as {code?:unknown}|null)?.code)options.report?.({event:'assistant_check_failed',proposalId:rejected.id,kinds:rejected.steps.map(step=>step.kind),error:describe(error)});
      await client.query('rollback to savepoint look');
      return new Set();
    }finally{await client.query('set local role lumin_assistant');}
  }

  async function decide(scope:Scope,input:DecideAssistantProposal):Promise<Omit<AssistantDecision,'tenantId'>>{
    const {client,actor}=scope;
    const found=(await client.query('select conversation_id from lumin.assistant_proposals where id=$1',[input.proposalId])).rows[0];
    if(!found)throw new AssistantRefused('NOT_FOUND');
    const conversationId=found.conversation_id as string|null;
    if(!conversationId)return {outcome:'already_decided',message:'The conversation of this proposal was deleted.',proposal:await readProposal(scope,input.proposalId),others:[]};
    const waited=new Set((await proposalRows(scope,conversationId)).filter(row=>row.status==='waiting').map(row=>row.id));
    await expireProposals(scope,conversationId);
    const before=await proposalRows(scope,conversationId),target=before.find(row=>row.id===input.proposalId)!;
    const done=async(outcome:AssistantDecision['outcome'],message:string)=>{
      const now=await proposalRows(scope,conversationId);
      return {outcome,message,proposal:proposalOf(now.find(row=>row.id===input.proposalId)!,now),
        others:now.filter(row=>row.id!==input.proposalId&&waited.has(row.id)).map(row=>proposalOf(row,now))};
    };
    const needing=(rows:readonly ProposalRow[])=>dependentsOf(target.creates,rows.filter(row=>row.id!==target.id));
    const row=(await lockProposals(scope,[target.id,...needing(before)])).find(item=>item.id===target.id)!;
    if(row.status==='expired')return done('expired','This proposal was not decided in time. Ask your assistant to prepare it again.');
    if(row.status!=='waiting')return done('already_decided','This was decided before. Nothing was done now.');
    // The owner approves exactly what was on the screen, and exactly that is stored.
    if(input.digest!==row.digest||digestOf({id:row.id,view:row.view,steps:row.steps,expiresAt:row.expires_at.toISOString()})!==row.digest)throw new AssistantRefused('STALE');
    // Read under the lock, because a card that was stored while this waited for it may need it as well.
    const all=await proposalRows(scope,conversationId),dependents=needing(all);
    for(const other of all)if(other.status==='waiting')waited.add(other.id);

    if(input.decision==='reject'){
      await client.query(`update lumin.assistant_proposals set status='rejected',decided_at=clock_timestamp(),decided_by=$2 where id=$1`,[row.id,actor]);
      await withdraw(scope,dependents,'It needs #'+row.number+', which was rejected.');
      await client.query(`select lumin.assistant_audit('rejected',$1)`,[row.id]);
      const unfit=await withoutIt(scope,row,all);
      await withdraw(scope,unfit,'It no longer fits without #'+row.number+', which was rejected.');
      return done('rejected',rejectedMessage(all.filter(item=>dependents.has(item.id)||unfit.has(item.id))));
    }

    const blockers=blockersOf(row,all);
    if(blockers.length)return done('blocked','Decide on '+numbers(blockers)+' first.');
    const bookings=new Set(row.steps.flatMap(step=>kindOf(kinds,step.kind).booking?.(step.command)??[]));
    if(bookings.size>1)throw new Error('SEVERAL_BOOKINGS_IN_ONE_PROPOSAL');
    // The same locks in the same order as a customer's checkout, so that the two can never wait for each other.
    await client.query('set local role service_role');
    await client.query('select public.owner_operation_scope($1::uuid,$2::uuid,$3::uuid)',[scope.actor,scope.tenant,[...bookings][0]??null]);
    await client.query('savepoint execution');
    let applied:AppliedProposal;
    try{applied=await execute(scope,row,createdObjects(all.map(stateOf)));}
    catch(error){
      if(error instanceof TryAgain||error instanceof FlowError&&['FORBIDDEN','UNAUTHENTICATED'].includes(error.code))throw error;
      const known=problemOf(error);
      if(!known)options.report?.({event:'assistant_approval_failed',proposalId:row.id,kinds:row.steps.map(step=>step.kind),
        error:describe(error)});
      const problem=known??{code:'INTERNAL' as const,message:'Something went wrong on our side. Nothing was changed.'};
      await client.query('rollback to savepoint execution');
      await client.query('set local role lumin_assistant');
      const status=problem.code==='STALE'?'stale':'failed';
      await client.query('update lumin.assistant_proposals set status=$2,problem=$3::jsonb,decided_at=clock_timestamp(),decided_by=$4 where id=$1',[row.id,status,JSON.stringify(problem),actor]);
      await withdraw(scope,dependents,'It needs #'+row.number+', which could not be applied.');
      await withdraw(scope,await withoutIt(scope,row,all),'It no longer fits without #'+row.number+', which could not be applied.');
      return done(status,problem.message);
    }
    await client.query('set local role lumin_assistant');
    await client.query(`update lumin.assistant_proposals set status='applied',decided_at=clock_timestamp(),decided_by=$2,objects=$3::jsonb,
      receipt=$4::jsonb||jsonb_build_object('at',to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) where id=$1`,
      [row.id,actor,JSON.stringify(applied.objects),JSON.stringify(applied.receipt)]);
    await client.query(`select lumin.assistant_audit('applied',$1)`,[row.id]);
    return done('applied',receiptMessage(applied.receipt));
  }

  return {
    async decide(actor:string,tenant:string,input:DecideAssistantProposal):Promise<Omit<AssistantDecision,'tenantId'>>{
      let problem:unknown;
      try{return await scoped(pool,actor,tenant,scope=>decide(scope,input),1);}catch(error){problem=error;}
      if(problem instanceof FlowError&&!(problem instanceof DatabaseBusy))throw problem;
      // Nothing was changed, unless the connection broke at the very last moment. The proposal itself tells.
      const {proposal,others}=await scoped(pool,actor,tenant,async scope=>{
        const proposal=await readProposal(scope,input.proposalId),all=proposal.conversationId?await proposalRows(scope,proposal.conversationId):[];
        return {proposal,others:all.filter(row=>row.id!==proposal.id).map(row=>proposalOf(row,all))};
      }),{status,receipt}=proposal,answer=(outcome:AssistantDecision['outcome'],message:string)=>({outcome,message,proposal,others});
      if(status==='waiting'){
        if(problem instanceof TryAgain||problem instanceof DatabaseBusy)return answer('busy',problem instanceof TryAgain?problem.message:BUSY);
        throw problem;
      }
      if(input.decision==='reject'?status==='rejected':receipt||status==='stale'||status==='failed')
        return answer(status as 'applied'|'rejected'|'stale'|'failed',receipt?receiptMessage(receipt):proposal.problem?.message??rejectedMessage([]));
      return answer('already_decided','This was decided before. Nothing was done now.');
    },
  };
}
export type Approvals=ReturnType<typeof createApprovals>;
