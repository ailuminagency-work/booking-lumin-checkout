import {randomUUID} from 'node:crypto';
import {
  ASSISTANT_LIMITS,assistantSettingsMatch,receiptMessage,type AssistantConversation,type AssistantNote,type AssistantSettings,type AssistantTurn,type OutboundMessage,
} from '@lumin/contracts';
import {blockersOf,closing,dependentsOf,recall,text,CARRY_ON,type AreaModule,type StoredMessage} from '@lumin/assistant';
import type {PracticeBusiness} from '@lumin/assistant/src/testing/business';
import {PracticeConversation} from '@lumin/assistant/src/testing/conversation';
import type {OwnerRecords} from './assistant-records';
import {AssistantRefused,changedBy,digestOf,fromServerContext,isExpired,numbers,PROBLEMS,proposalOf,rejectedMessage,RETRY,RUN_LIMITS,stateOf,titleOf,type ProposalRow,type TurnRun,type TurnView} from './assistant-store';
import {FlowError} from './repository';

/**
 * The assistant's records in memory, for the demo: the real service, engine,
 * tools and cards on made-up businesses, without a database, a key or a
 * network. Everything is gone when the process ends. Never used by the API.
 */
interface Chat {
  id:string;title:string;createdAt:string;updatedAt:string;talk:PracticeConversation;turns:AssistantTurn[];running:string|null;full:boolean;
  /** Something a customer wrote may be why an answer was declined. It is left out from then on. */
  withhold:boolean;
  /** What the practice conversation does not keep about a proposal. */
  about:Map<string,{turnId:string;decidedAt:string|null;withdrawnDuring:string|null}>;
}
const CANCEL_FOR=5000;
/** `deleted`: what was approved in a conversation stays on record after it is gone. */
export interface DemoBusiness {business:PracticeBusiness;chats:Map<string,Chat>;deleted:Chat[];settings:AssistantSettings;used:number}
export const demoBusiness=(business:PracticeBusiness):DemoBusiness=>({business,chats:new Map(),deleted:[],used:0,settings:{
  enabled:true,name:'Lumin',tone:'friendly',instructions:'',shareContactDetails:false,revision:0,lastMutationId:null,updatedAt:new Date().toISOString()}});

/** The same functions, and each one refuses. */
const refusing=<T extends object>(functions:T):T=>Object.fromEntries(Object.keys(functions).map(name=>[name,async()=>{throw new FlowError('FORBIDDEN');}])) as T;

export function memoryRecords(businesses:ReadonlyMap<string,DemoBusiness>,areas:readonly AreaModule[],month:number,clock:()=>Date=()=>new Date()){
  const recordsOf=(demo:DemoBusiness,tenant:string):OwnerRecords=>{
    const now=()=>clock().toISOString(),{business,chats}=demo,reserved=new Map<string,number>();
    business.now=now();
    const chatOf=(id:string)=>chats.get(id)??(()=>{throw new AssistantRefused('NOT_FOUND');})();
    const conversationOf=(chat:Chat):AssistantConversation=>({id:chat.id,title:chat.title,state:chat.running?'running':chat.full?'full':'idle',turnCount:chat.turns.length,createdAt:chat.createdAt,updatedAt:chat.updatedAt});
    const rows=(chat:Chat):ProposalRow[]=>chat.talk.proposals.map(p=>{
      const about=chat.about.get(p.id)!,decided=p.status!=='waiting'&&p.status!=='expired';
      if(decided&&!about.decidedAt)Object.assign(about,{decidedAt:now(),withdrawnDuring:p.status==='withdrawn'?chat.running:null});
      return {id:p.id,conversation_id:demo.deleted.includes(chat)?null:chat.id,turn_id:about.turnId,number:p.number,tool_use_id:p.id,ref:p.ref,view:p.card,steps:[...p.steps],creates:[...p.creates],needs:[...p.needs],
        after:[...p.after],digest:digestOf({id:p.id,view:p.card,steps:p.steps,expiresAt:new Date(p.expiresAt).toISOString()}),status:p.status,created_at:new Date(p.createdAt),
        expires_at:new Date(p.expiresAt),decided_at:about.decidedAt?new Date(about.decidedAt):null,objects:p.objects,withdrawn_during:about.withdrawnDuring,
        receipt:p.receipt&&{at:about.decidedAt,...p.receipt},problem:p.problem?{code:p.status==='stale'?'STALE':p.status==='withdrawn'?'NOT_AVAILABLE':'NOT_ALLOWED',message:p.problem}:null};
    });
    /** Like the server, before a question and before a decision: what has run out is over, and so is what needs it. */
    const expire=(chat:Chat)=>{
      const all=rows(chat),over=all.filter(row=>isExpired(row,clock().getTime())),lost=dependentsOf(over.flatMap(row=>row.creates),all.filter(row=>!over.includes(row)));
      chat.talk.proposals=chat.talk.proposals.map(p=>over.some(({id})=>id===p.id)?{...p,status:'expired'}
        :lost.has(p.id)?{...p,status:'withdrawn',problem:'It needs a proposal that was not decided in time.'}:p);
      rows(chat);
    };
    const find=(turnId:string)=>{
      for(const chat of chats.values()){const turn=chat.turns.find(item=>item.id===turnId);if(turn)return {chat,turn};}
      throw new AssistantRefused('NOT_FOUND');
    };
    const view=(turnId:string):TurnView=>{
      const {chat,turn}=find(turnId),all=rows(chat);
      return structuredClone({conversation:conversationOf(chat),turn:{...turn,proposalIds:all.filter(p=>p.turn_id===turnId).map(p=>p.id)},
        proposals:changedBy(turnId,all).map(p=>proposalOf(p,all))});
    };
    const finish=(run:TurnRun,change:Partial<AssistantTurn>)=>{
      const {chat,turn}=find(run.turnId);
      Object.assign(turn,{stopRequested:false,finishedAt:now()},change);
      chat.running=null;chat.updatedAt=now();
      return view(run.turnId);
    };
    const usage=()=>{const at=clock();return {period:at.toISOString().slice(0,7),used:demo.used,limit:month,resetsAt:new Date(Date.UTC(at.getUTCFullYear(),at.getUTCMonth()+1,1)).toISOString()};};
    const proposalsOf=()=>[...chats.values(),...demo.deleted].flatMap(chat=>{const all=rows(chat);return all.map(row=>({chat,row,all}));});
    const port=()=>business.port();
    /** Nobody sends anything here. A message counts as sent when it could have been cancelled for a few seconds. */
    const sent=()=>business.state.sent.map(message=>message.status!=='queued'||clock().getTime()-Date.parse(message.createdAt)<CANCEL_FOR?message:Object.assign(message,{status:'sent',sentAt:now()}));
    const {settings}=business.state,own=()=>({name:settings.name,timezone:settings.timezone,currency:settings.currency,type:business.type,sites:[settings.websiteUrl].filter(Boolean)});

    return {
      port,
      verify:async()=>undefined,
      summary:async()=>({business:own(),profile:{settings:demo.settings,label:tenant},usage:usage(),dayIsFull:false,waiting:proposalsOf().filter(({row})=>row.status==='waiting'&&!isExpired(row,clock().getTime())).length}),
      profile:async()=>({settings:demo.settings,label:tenant}),
      async reserveSmall(units){if(demo.used+units>month)return null;demo.used+=units;return {day:now().slice(0,10),units};},
      async settleSmall({units},{usage}){demo.used=Math.max(0,demo.used+usage.units-units);},
      async saveSettings(input){
        if(input.revision!==demo.settings.revision){
          if(assistantSettingsMatch(demo.settings,input))return demo.settings;
          throw new AssistantRefused('STALE');
        }
        const {idempotencyKey,...next}=input;
        return demo.settings={...next,revision:input.revision+1,lastMutationId:idempotencyKey,updatedAt:now()};
      },
      conversations:async()=>({conversations:[...chats.values()].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).map(conversationOf),nextCursor:null}),
      async transcript(id,before){
        const chat=chatOf(id),size=ASSISTANT_LIMITS.turnsPerPage,older=chat.turns.filter(turn=>before===null||turn.number<before),turns=older.slice(-size),all=rows(chat);
        return {conversation:conversationOf(chat),turns:turns.map(turn=>view(turn.id).turn),hasEarlier:older.length>size,
          proposals:all.filter(p=>turns.some(turn=>turn.id===p.turn_id)||before===null&&p.status==='waiting').map(p=>proposalOf(p,all))};
      },
      async changeConversation(input){
        // Deleting it once more is no mistake.
        if(input.action==='delete'&&!chats.has(input.conversationId))return null;
        const chat=chatOf(input.conversationId);
        if(input.action==='rename'){chat.title=input.title;return conversationOf(chat);}
        if(chat.running)throw new AssistantRefused('CONVERSATION_BUSY');
        chat.talk.proposals=chat.talk.proposals.map(p=>p.status==='waiting'?{...p,status:'withdrawn',problem:'The conversation was deleted before this was decided.'}:p);
        rows(chat);
        chats.delete(chat.id);demo.deleted.push(chat);
        return null;
      },

      async start(input,options){
        const known=[...chats.values()].some(chat=>chat.turns.some(turn=>turn.id===input.turnId));
        if(known)return {business:own(),view:view(input.turnId),run:null};
        if(!demo.settings.enabled)throw new AssistantRefused('DISABLED');
        if(demo.used>=month)throw new AssistantRefused('LIMIT_REACHED');
        const words=input.input.kind==='message'?input.input.text:null;
        let chat=chats.get(input.conversationId);
        if(chat?.running)throw new AssistantRefused('CONVERSATION_BUSY');
        if(chat?.full)throw new AssistantRefused('CONVERSATION_FULL');
        if([...chats.values()].filter(item=>item.running).length>=RUN_LIMITS.running)throw new AssistantRefused('BUSINESS_BUSY');
        if(chat)expire(chat);
        const previous=chat?.turns.at(-1),all=chat?rows(chat):[],states=all.map(stateOf);
        // Like the server: a decision during the previous answer counts, what the assistant took back itself does not.
        const decided=all.filter(row=>row.status==='expired'?row.expires_at.toISOString()>previous!.finishedAt!
          :row.decided_at&&row.decided_at.toISOString()>(row.status==='withdrawn'?previous?.finishedAt:previous?.startedAt)!).map(stateOf);
        if(words===null&&(!previous||previous.status==='completed'&&!previous.problem&&!decided.length))throw new AssistantRefused('NOTHING_TO_CONTINUE');
        if(!chat){
          const talk=new PracticeConversation(business,areas);
          talk.newId=randomUUID;
          chats.set(input.conversationId,chat={id:input.conversationId,title:titleOf(words!),createdAt:now(),updatedAt:now(),talk,turns:[],running:null,full:false,withhold:false,about:new Map()});
        }
        const waiting=states.filter(state=>state.status==='waiting'),carryOn=words===null,messages:StoredMessage[]=chat.talk.messages;
        // What customers wrote was refused, so it must not come back from an earlier look-up either.
        const leftOut=chat.withhold?messages.length:0;
        messages.push({role:'user',content:[text(words??CARRY_ON)]},fromServerContext({...options.context(own(),demo.settings),decided,waiting,carryOn,forgotten:false,notes:demo.business.state.notes.length,
          before:!previous||previous.status==='completed'?null:previous.problem?.code==='DECLINED'?'declined':previous.status as 'stopped'}));
        chat.talk.ownerText+=(chat.talk.ownerText?'\n':'')+(words??'');
        chat.running=input.turnId;chat.updatedAt=now();
        chat.turns.push({id:input.turnId,conversationId:chat.id,number:chat.turns.length+1,mode:input.mode,status:'running',request:words,reply:'',question:false,activities:[],proposalIds:[],
          problem:null,stopRequested:false,startedAt:now(),finishedAt:null});
        return {business:own(),view:view(input.turnId),run:{turnId:input.turnId,conversationId:chat.id,lease:'memory',trimmed:false,contextTokens:0,withholdGuestText:chat.withhold,sources:[],
          history:recall(messages.map((message,sequence)=>({...message,sequence:sequence+1})),{trimmedThrough:leftOut,unreasonedThrough:leftOut,share:true}),
          ownerText:chat.talk.ownerText,profile:{settings:demo.settings,label:tenant}}};
      },
      turn:async id=>view(id),
      async requestStop(id){const {turn}=find(id);if(turn.status==='running')turn.stopRequested=true;return view(id);},
      async reserve(run,units){if(demo.used+units>month)return 'USAGE_LIMIT';demo.used+=units;reserved.set(run.turnId,(reserved.get(run.turnId)??0)+units);return null;},
      async record(run,step){
        const {chat,turn}=find(run.turnId);
        chat.talk.messages.push(...structuredClone(step.messages) as StoredMessage[]);
        demo.used=Math.max(0,demo.used+step.usage.units-(reserved.get(run.turnId)??0));
        reserved.delete(run.turnId);
        Object.assign(turn,{reply:step.reply,activities:[...step.activities]});
      },
      async renew(run,progress){const {turn}=find(run.turnId);Object.assign(turn,{reply:progress.reply,activities:[...progress.activities]});return {stop:turn.stopRequested};},
      async finish(run,outcome){
        const {chat}=find(run.turnId),withheld=outcome.declined&&!run.withholdGuestText;
        if(outcome.declined)chat.talk.messages.splice(chat.talk.messages.map(message=>message.role).lastIndexOf('user'));
        chat.full||=outcome.overflow;
        chat.withhold||=withheld;
        const code=outcome.overflow?'CONVERSATION_FULL' as const:outcome.problem;
        return finish(run,{status:outcome.overflow?'failed':outcome.status,reply:outcome.reply,question:outcome.question,activities:[...outcome.activities],
          problem:code&&{code,message:PROBLEMS[code],retryable:outcome.declined?withheld:RETRY[code]}});
      },
      async fail(run){
        const {chat,turn}=find(run.turnId);
        chat.talk.messages.push(...closing(chat.talk.messages,'(The answer ended here because of a technical problem.)'));
        return finish(run,{status:'failed',problem:{code:'INTERNAL',message:PROBLEMS.INTERNAL,retryable:true},activities:turn.activities.map(item=>({...item,state:item.state==='running'?'failed':item.state}))});
      },

      states:async run=>rows(chatOf(run.conversationId)).map(stateOf),
      async propose(run,call,prepared,ref,replaces,outdated,basis){
        const chat=chatOf(run.conversationId),stored=await chat.talk.host.propose(call,prepared,ref,replaces,outdated,basis);
        if(!stored)return null;
        chat.about.set(stored.id,{turnId:run.turnId,decidedAt:null,withdrawnDuring:null});
        rows(chat);
        return stored;
      },
      async withdraw(run,number){const chat=chatOf(run.conversationId),withdrawn=await chat.talk.host.withdraw(number);rows(chat);return withdrawn;},
      proposals:async({waiting})=>({nextCursor:null,proposals:proposalsOf().filter(({row})=>!waiting||row.status==='waiting'&&!isExpired(row,clock().getTime()))
        .sort((a,b)=>b.row.created_at.getTime()-a.row.created_at.getTime()||b.row.number-a.row.number).map(({row,all})=>proposalOf(row,all))}),
      async proposal(id){
        const found=proposalsOf().find(({row})=>row.id===id);
        if(!found)throw new AssistantRefused('NOT_FOUND');
        return proposalOf(found.row,found.all);
      },
      async decide({proposalId,decision,digest}){
        const found=proposalsOf().find(({row})=>row.id===proposalId);
        if(!found)throw new AssistantRefused('NOT_FOUND');
        const {chat}=found,waited=new Set(rows(chat).filter(item=>item.status==='waiting').map(item=>item.id)),done=(outcome:Awaited<ReturnType<OwnerRecords['decide']>>['outcome'],message:string)=>{
          const all=rows(chat);
          return {outcome,message,proposal:proposalOf(all.find(item=>item.id===proposalId)!,all),
            others:all.filter(item=>item.id!==proposalId&&waited.has(item.id)).map(item=>proposalOf(item,all))};
        };
        if(!found.row.conversation_id)return done('already_decided','The conversation of this proposal was deleted.');
        expire(chat);
        const all=rows(chat),row=all.find(item=>item.id===proposalId)!,blockers=blockersOf(row,all);
        if(row.status==='expired')return done('expired','This proposal was not decided in time. Ask your assistant to prepare it again.');
        if(row.status!=='waiting')return done('already_decided','This was decided before. Nothing was done now.');
        if(digest!==row.digest)throw new AssistantRefused('STALE');
        if(decision==='reject'){
          await chat.talk.reject(row.number);
          return done('rejected',rejectedMessage(chat.talk.proposals.filter(item=>item.id!==proposalId&&item.status==='withdrawn'&&waited.has(item.id))));
        }
        if(blockers.length)return done('blocked','Decide on '+numbers(blockers)+' first.');
        const {outcome,message}=await chat.talk.approve(row.number);
        return done(outcome,outcome==='applied'?receiptMessage(chat.talk.proposal(row.number).receipt!):message);
      },

      notes:async():Promise<AssistantNote[]>=>port().notes.list(),
      async changeNote(input){
        const current=business.state.notes.find(note=>note.id===input.noteId);
        // Like the server: repeating a request whose answer was lost changes nothing.
        if(input.action==='delete'?current:current?.revision!==input.revision+1||current.title!==input.title||current.body!==input.body){
          if((current?.revision??0)!==input.revision)throw new AssistantRefused(current?'STALE':'NOT_FOUND');
          if(!current&&business.state.notes.length>=ASSISTANT_LIMITS.notes)throw new AssistantRefused('NOTES_FULL');
          if(input.action==='delete')await port().notes.remove({id:input.noteId,revision:input.revision});
          else{
            await port().notes.save({id:input.noteId,revision:input.revision,title:input.title,body:input.body});
            if(!current)business.state.notes.find(note=>note.id===input.noteId)!.source='owner';
          }
        }
        return port().notes.list();
      },
      outbound:async({bookingId})=>({nextCursor:null,messages:structuredClone(sent().filter(message=>!bookingId||message.bookingId===bookingId))}),
      async cancelOutbound(id):Promise<OutboundMessage>{
        const message=sent().find(item=>item.id===id);
        if(!message)throw new AssistantRefused('NOT_FOUND');
        if(message.status==='queued')Object.assign(message,{status:'cancelled',problem:{code:'CANCELLED',message:'You cancelled this message.'}});
        return structuredClone(message);
      },
    };
  };
  return (_actor:string,tenant:string):OwnerRecords=>{
    const demo=businesses.get(tenant);
    if(demo)return recordsOf(demo,tenant);
    // Like on the server, nothing of a business that is not yours can be read or changed. The service still sees which functions there are.
    const {port,...others}=recordsOf([...businesses.values()][0]!,tenant);
    return {...refusing(others),port:()=>Object.fromEntries(Object.entries(port()).map(([part,functions])=>[part,refusing(functions)])) as unknown as ReturnType<typeof port>};
  };
}
