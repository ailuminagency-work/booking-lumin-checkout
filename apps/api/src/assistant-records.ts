import type {Pool} from 'pg';
import type {
  AssistantDecision,AssistantProposal,ChangeAssistantConversation,ChangeAssistantNote,DecideAssistantProposal,SaveAssistantSettings,StartAssistantTurn,
} from '@lumin/contracts';
import type {Kinds,PreparedProposal,ProposalState,TurnOutcome,TurnStep,WritePort} from '@lumin/assistant';
import {completePort,createApprovals,type ApprovalEvent,type Messaging,type OwnerPort} from './assistant-approvals';
import {
  cancelOutbound,changeNote,countWaiting,dayIsFull,deleteConversation,failTurn,finishTurn,listConversations,listNotes,listOutbound,listProposals,proposalRows,readProfile,
  readProposal,readTranscript,readTurn,readUsage,recordStep,renameConversation,renewLease,requestStop,reserveSmall,reserveUsage,saveSettings,scoped,settleSmall,
  startTurn,stateOf,storeProposal,withdrawProposal,type Scope,type SmallReservation,type StartOptions,type TurnRun,type UsageLimits,
} from './assistant-store';

/**
 * Everything the service needs from storage, for one verified owner of one
 * business. Every call is its own short transaction and checks the owner again.
 * The demo has a second implementation that lives in memory.
 */
export function databaseRecords(options:{
  /** Its own small pool, so that look-ups never use up the connections of checkout. */
  pool:Pool;kinds:Kinds;messaging:Messaging|null;
  /** The owner functions this deployment has switched on, working on the given connections. */
  owner(db:Pool,actor:string,tenant:string):OwnerPort;
  report?:(event:ApprovalEvent)=>void;
}){
  const {pool,messaging}=options,approvals=createApprovals(options);
  /**
   * Reading all bookings of a business locks that business and keeps this
   * process busy for a moment. So all answers together do it one after the
   * other, and customers in checkout get their turn in between.
   */
  let lane:Promise<unknown>=Promise.resolve();
  const inTurn=<Input extends unknown[],T>(work:(...input:Input)=>Promise<T>)=>(...input:Input):Promise<T>=>{
    const next=lane.then(()=>work(...input));
    lane=next.catch(()=>undefined);
    return next;
  };
  function patient(port:WritePort):WritePort{
    const {settings,inventory,calendar,operations,journey,website,media,appearance,notifications}=port;
    return {...port,
      ...(settings?{settings:{...settings,read:inTurn(settings.read)}}:{}),
      ...(inventory?{inventory:{...inventory,read:inTurn(inventory.read)}}:{}),
      ...(calendar?{calendar:{...calendar,read:inTurn(calendar.read),check:inTurn(calendar.check)}}:{}),
      ...(operations?{operations:{...operations,read:inTurn(operations.read),preview:inTurn(operations.preview)}}:{}),
      ...(journey?{journey:{...journey,read:inTurn(journey.read)}}:{}),
      ...(website?{website:{...website,read:inTurn(website.read)}}:{}),
      ...(media?{media:{...media,read:inTurn(media.read)}}:{}),
      ...(appearance?{appearance:{...appearance,read:inTurn(appearance.read)}}:{}),
      ...(notifications?{notifications:{...notifications,read:inTurn(notifications.read)}}:{}),
    };
  }
  return (actor:string,tenant:string)=>{
    const own=<T>(work:(scope:Scope)=>Promise<T>)=>scoped(pool,actor,tenant,work);
    return {
      port:():WritePort=>patient(completePort(options.owner(pool,actor,tenant),own,messaging)),
      /** Only checks that this person owns this business. */
      verify:():Promise<void>=>own(async()=>undefined),
      summary:(limits:UsageLimits)=>own(async scope=>
        ({business:scope.business,profile:await readProfile(scope),usage:await readUsage(scope,limits.month),dayIsFull:await dayIsFull(scope,limits),waiting:await countWaiting(scope)})),
      saveSettings:(input:SaveAssistantSettings)=>own(scope=>saveSettings(scope,input)),
      profile:()=>own(readProfile),
      /** For one small question outside every conversation. Null when a limit does not allow it. */
      reserveSmall:(units:number,limits:UsageLimits)=>own(scope=>reserveSmall(scope,units,limits)),
      settleSmall:(reservation:SmallReservation,cost:Pick<TurnStep,'usage'|'modelCalls'>)=>own(scope=>settleSmall(scope,reservation,cost)),

      conversations:(cursor:string|null)=>own(scope=>listConversations(scope,cursor)),
      transcript:(id:string,before:number|null)=>own(scope=>readTranscript(scope,id,before)),
      changeConversation:(input:ChangeAssistantConversation)=>own(async scope=>
        input.action==='rename'?renameConversation(scope,input.conversationId,input.title):(await deleteConversation(scope,input.conversationId),null)),

      start:(input:StartAssistantTurn,start:StartOptions)=>own(async scope=>({business:scope.business,...await startTurn(scope,input,start)})),
      turn:(id:string)=>own(scope=>readTurn(scope,id)),
      requestStop:(id:string)=>own(scope=>requestStop(scope,id)),
      reserve:(run:TurnRun,units:number,limits:UsageLimits)=>own(scope=>reserveUsage(scope,run,units,limits)),
      record:(run:TurnRun,step:TurnStep)=>own(scope=>recordStep(scope,run,step)),
      renew:(run:TurnRun,progress:Pick<TurnStep,'reply'|'activities'>)=>own(scope=>renewLease(scope,run,progress)),
      finish:(run:TurnRun,outcome:TurnOutcome)=>own(scope=>finishTurn(scope,run,outcome)),
      fail:(run:TurnRun)=>own(scope=>failTurn(scope,run)),

      states:(run:TurnRun):Promise<ProposalState[]>=>own(async scope=>(await proposalRows(scope,run.conversationId)).map(stateOf)),
      propose:(run:TurnRun,call:string,prepared:PreparedProposal,ref:string|null,replaces:string|null,outdated:readonly string[],basis:readonly string[])=>
        own(scope=>storeProposal(scope,run,call,prepared,ref,replaces,outdated,basis)),
      withdraw:(run:TurnRun,number:number)=>own(scope=>withdrawProposal(scope,run,number)),
      proposals:(filter:{waiting:boolean;cursor:string|null})=>own(scope=>listProposals(scope,filter)),
      proposal:(id:string):Promise<AssistantProposal>=>own(scope=>readProposal(scope,id)),
      decide:(input:DecideAssistantProposal):Promise<Omit<AssistantDecision,'tenantId'>>=>approvals.decide(actor,tenant,input),

      notes:()=>own(listNotes),
      changeNote:(input:ChangeAssistantNote)=>own(async scope=>{await changeNote(scope,input);return listNotes(scope);}),
      outbound:(filter:{bookingId?:string|undefined;cursor:string|null})=>own(scope=>listOutbound(scope,filter)),
      cancelOutbound:(id:string)=>own(scope=>cancelOutbound(scope,id)),
    };
  };
}
export type OwnerRecords=ReturnType<ReturnType<typeof databaseRecords>>;
