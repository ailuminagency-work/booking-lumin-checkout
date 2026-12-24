import type {Pool} from 'pg';
import type {
  AssistantDecision,AssistantProposal,ChangeAssistantConversation,ChangeAssistantNote,DecideAssistantProposal,SaveAssistantSettings,StartAssistantTurn,
} from '@lumin/contracts';
import type {Kinds,PreparedProposal,ProposalState,TurnOutcome,TurnStep,WritePort} from '@lumin/assistant';
import {completePort,createApprovals,type ApprovalEvent,type Messaging,type OwnerPort} from './assistant-approvals';
import {
  cancelOutbound,changeNote,countWaiting,dayIsFull,deleteConversation,failTurn,finishTurn,listConversations,listNotes,listOutbound,listProposals,proposalRows,readProfile,
  readProposal,readTranscript,readTurn,readUsage,recordStep,renameConversation,renewLease,requestStop,reserveUsage,saveSettings,scoped,startTurn,stateOf,
  storeProposal,withdrawProposal,type Scope,type StartOptions,type TurnRun,type UsageLimits,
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
  return (actor:string,tenant:string)=>{
    const own=<T>(work:(scope:Scope)=>Promise<T>)=>scoped(pool,actor,tenant,work);
    return {
      port:():WritePort=>completePort(options.owner(pool,actor,tenant),own,messaging),
      summary:(limits:UsageLimits)=>own(async scope=>
        ({business:scope.business,profile:await readProfile(scope),usage:await readUsage(scope,limits.month),dayIsFull:await dayIsFull(scope,limits.day),waiting:await countWaiting(scope)})),
      saveSettings:(input:SaveAssistantSettings)=>own(scope=>saveSettings(scope,input)),

      conversations:(cursor:string|null)=>own(scope=>listConversations(scope,cursor)),
      transcript:(id:string,before:number|null)=>own(scope=>readTranscript(scope,id,before)),
      changeConversation:(input:ChangeAssistantConversation)=>own(async scope=>
        input.action==='rename'?renameConversation(scope,input.conversationId,input.title):(await deleteConversation(scope,input.conversationId),null)),

      start:(input:StartAssistantTurn,start:StartOptions)=>own(async scope=>({business:scope.business,...await startTurn(scope,input,start)})),
      turn:(id:string)=>own(scope=>readTurn(scope,id)),
      requestStop:(id:string)=>own(scope=>requestStop(scope,id)),
      reserve:(units:number,limits:UsageLimits)=>own(scope=>reserveUsage(scope,units,limits)),
      record:(run:TurnRun,step:TurnStep)=>own(scope=>recordStep(scope,run,step)),
      renew:(run:TurnRun,progress:Pick<TurnStep,'reply'|'activities'>)=>own(scope=>renewLease(scope,run,progress)),
      finish:(run:TurnRun,outcome:TurnOutcome)=>own(scope=>finishTurn(scope,run,outcome)),
      fail:(run:TurnRun)=>own(scope=>failTurn(scope,run)),

      states:(run:TurnRun):Promise<ProposalState[]>=>own(async scope=>(await proposalRows(scope,run.conversationId)).map(stateOf)),
      propose:(run:TurnRun,call:string,prepared:PreparedProposal,ref:string|null,replaces:string|null,outdated:readonly string[])=>
        own(scope=>storeProposal(scope,run,call,prepared,ref,replaces,outdated)),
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
