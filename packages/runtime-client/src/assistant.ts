import {
  AssistantConversationChanged,AssistantConversations,AssistantDecision,AssistantEvent,AssistantNotes,AssistantOverview,AssistantProposals,AssistantProposalView,
  AssistantRefusal,AssistantSettings,AssistantSetup,AssistantTranscript,AssistantTurnState,OutboundMessage,OutboundMessages,StartAssistantTurn,
  type AssistantConversation,type AssistantProposal,type AssistantTurn,type SaveAssistantSettings,
} from '@lumin/contracts';

/**
 * Everything a screen needs to talk to the assistant of a business. It streams
 * answers, reconnects by itself, and never asks a question twice. The guide is
 * docs/ASSISTANT_FRONTEND.md.
 */

/**
 * - `session`: signed out or signed in again. Show the sign-in.
 * - `forbidden`: this person may not manage this business.
 * - `off`: this deployment has no assistant.
 * - `refused`: not possible now, see `reason`.
 * - `invalid`: the input is not allowed, for example too long.
 * - `dependency`: could not be loaded. Offer to try again.
 * - `unknown`: sent, but the answer got lost. Load it again before you repeat it.
 */
export type AssistantErrorKind='session'|'forbidden'|'off'|'refused'|'invalid'|'dependency'|'unknown';
export class AssistantError extends Error {
  constructor(readonly kind:AssistantErrorKind,readonly reason:AssistantRefusal|null=null){
    super(reason??kind);this.name='AssistantError';
  }
}
/** One answer while it is being written. Always the complete state: render it, do not merge anything. */
export interface LiveTurn {
  conversation:AssistantConversation;turn:AssistantTurn;proposals:AssistantProposal[];
  /** `reconnecting`: the connection is gone, the answer goes on. Nothing has to be done. */
  link:'live'|'reconnecting';
}
export interface FollowOptions {onChange?:(state:LiveTurn)=>void;signal?:AbortSignal}
export type AssistantQuestion=Omit<StartAssistantTurn,'conversationId'|'turnId'>&{conversationId?:string;turnId?:string};

type Actor={token?:string|undefined;generation:number};
/** Reading the answer ends in one of these ways. Anything but `done` starts again. */
type End='done'|'broken'|'silent';
const SILENCE=25000,PAUSES=[1000,2000,5000,10000],GIVE_UP=180000,POLL=3000;
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const FAILED:Partial<Record<number,AssistantErrorKind>>={400:'invalid',401:'session',403:'forbidden',404:'refused',409:'refused',422:'off',429:'refused'};

export function createAssistantClient(origin:string|undefined,transport:typeof fetch,auth:()=>Actor,invalidate:()=>void,
  wait:(ms:number,signal?:AbortSignal)=>Promise<void>=pause){
  /** One sign-in covers the whole operation. Never go on with somebody else's. */
  const check=(actor:Actor)=>{if(!actor.token||actor.generation!==auth().generation||actor.token!==auth().token)throw new AssistantError('session');};

  async function open(actor:Actor,path:string,tenant:string,query:Record<string,string|undefined>,body:unknown,signal:AbortSignal):Promise<Response>{
    check(actor);
    if(!origin)throw new AssistantError('off');
    if(!uuid.test(tenant))throw new AssistantError('invalid');
    const url=new URL(origin+'/api/assistant'+path);
    url.searchParams.set('tenantId',tenant.toLowerCase());
    for(const [key,value] of Object.entries(query))if(value!==undefined)url.searchParams.set(key,value);
    const response=await transport(url.href,{method:body===undefined?'GET':'POST',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal,
      headers:{Authorization:'Bearer '+actor.token,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    check(actor);
    if(response.status===200)return response;
    const kind=FAILED[response.status],reason=AssistantRefusal.safeParse(((await response.json().catch(()=>null)) as {reason?:unknown}|null)?.reason).data??null;
    check(actor);
    if(kind==='session')invalidate();
    // Without a reason "not found" means that this server does not know the assistant at all.
    throw new AssistantError(kind==='refused'&&!reason?response.status===404?'off':'dependency':kind??'dependency',kind==='refused'?reason:null);
  }
  async function call<T extends {tenantId:string}|object>(schema:{safeParse(value:unknown):{success:boolean;data?:T}},path:string,tenant:string,
    query:Record<string,string|undefined>={},body?:unknown,signal?:AbortSignal,actor:Actor={...auth()}):Promise<T>{
    const control=new AbortController(),timer=setTimeout(()=>control.abort(),body===undefined?20000:40000),stop=()=>control.abort();
    signal?.addEventListener('abort',stop,{once:true});
    try{
      const response=await open(actor,path,tenant,query,body,control.signal),result=await response.json() as {ok?:unknown;data?:unknown};
      check(actor);
      const parsed=result?.ok===true?schema.safeParse(result.data):{success:false};
      const data=(parsed as {data?:T&{tenantId?:string}}).data;
      if(!parsed.success||!data||data.tenantId!==undefined&&data.tenantId!==tenant.toLowerCase())throw new AssistantError('dependency');
      return data;
    }catch(error){
      if(error instanceof AssistantError&&!(error.kind==='dependency'&&body!==undefined))throw error;
      signal?.throwIfAborted();
      check(actor);
      throw new AssistantError(body===undefined?'dependency':'unknown');
    }finally{clearTimeout(timer);signal?.removeEventListener('abort',stop);}
  }

  /** Reads one connection to its end. Every event goes through `take`, which returns true at the last one. */
  async function read(response:Response,actor:Actor,take:(event:AssistantEvent)=>boolean,shown:()=>void,signal:AbortSignal|undefined):Promise<End>{
    const reader=response.body?.getReader();
    if(!reader)return 'broken';
    const decoder=new TextDecoder();
    let rest='',timer:ReturnType<typeof setTimeout>|undefined,silent=false;
    const leave=()=>{void reader.cancel().catch(()=>undefined);};
    const listen=()=>{clearTimeout(timer);timer=setTimeout(()=>{silent=true;leave();},SILENCE);};
    signal?.addEventListener('abort',leave,{once:true});
    try{
      listen();
      for(;;){
        const {done,value}=await reader.read();
        signal?.throwIfAborted();
        check(actor);
        if(done)return silent?'silent':'broken';
        listen();
        rest+=decoder.decode(value,{stream:true});
        const messages=rest.split('\n\n');
        rest=messages.pop()!;
        let last=false,changed=false;
        for(const message of messages){
          const line=message.split('\n').find(row=>row.startsWith('data: '));
          if(!line)continue;
          let written:unknown;
          try{written=JSON.parse(line.slice(6));}catch{continue;}
          const event=AssistantEvent.safeParse(written);
          // An event this version does not know. The next `turn` or `done` has everything.
          if(!event.success)continue;
          changed=true;
          if(take(event.data)){last=true;break;}
        }
        if(changed)shown();
        if(last)return 'done';
      }
    }catch(error){
      signal?.throwIfAborted();
      if(error instanceof AssistantError)throw error;
      check(actor);
      return 'broken';
    }finally{clearTimeout(timer);signal?.removeEventListener('abort',leave);leave();}
  }

  async function follow(tenant:string,turnId:string,question:StartAssistantTurn|null,{onChange,signal}:FollowOptions):Promise<LiveTurn>{
    const actor={...auth()};
    let state:LiveTurn|null=null,failures=0,silences=0,down=0;
    const show=()=>{if(state)onChange?.(state);};
    const take=(event:AssistantEvent):boolean=>{
      if(event.type==='turn'||event.type==='done'){
        const {type,...all}=event;
        state={...all,link:'live'};
        return type==='done';
      }
      if(!state)return false;
      const {turn,proposals}=state;
      if(event.type==='text')state={...state,turn:{...turn,reply:turn.reply+event.delta}};
      else if(event.type==='reply')state={...state,turn:{...turn,reply:event.reply}};
      else if(event.type==='activity')state={...state,turn:{...turn,activities:put(turn.activities,event.activity)}};
      else state={...state,proposals:put(proposals,event.proposal).sort((a,b)=>a.number-b.number),turn:event.proposal.turnId!==turn.id||turn.proposalIds.includes(event.proposal.id)?turn
        :{...turn,proposalIds:[...turn.proposalIds,event.proposal.id]}};
      return false;
    };
    for(;;){
      let end:End='broken';
      signal?.throwIfAborted();
      try{
        if(silences>=2){
          // Something between here and the server holds the stream back. Asking now and then works anyway.
          const {tenantId:_,...now}=await call(AssistantTurnState,'/turn',tenant,{turnId},undefined,signal,actor);
          state={...now,link:'live'};show();down=0;
          if(now.turn.status!=='running')return state;
          await wait(POLL,signal);
          continue;
        }
        const control=new AbortController(),stop=()=>control.abort();
        signal?.addEventListener('abort',stop,{once:true});
        try{
          // Asking again with the same ids is safe: the server knows the turn and only shows it.
          const response=question&&!state?await open(actor,'/turns',tenant,{},question,control.signal):await open(actor,'/turn/events',tenant,{turnId},undefined,control.signal);
          end=await read(response,actor,take,()=>{failures=0;down=0;show();},signal);
        }finally{signal?.removeEventListener('abort',stop);control.abort();}
      }catch(error){
        signal?.throwIfAborted();
        if(error instanceof AssistantError&&error.kind!=='dependency')throw error;
        check(actor);
      }
      const current=state as LiveTurn|null;
      if(end==='done')return current!;
      if(end==='silent')silences++;
      down||=Date.now();
      if(Date.now()-down>GIVE_UP)throw new AssistantError(current?'dependency':'unknown');
      if(current&&current.link==='live'){state={...current,link:'reconnecting'};show();}
      await wait(PAUSES[Math.min(failures++,PAUSES.length-1)]!,signal);
    }
  }

  const client={
    /** Status, settings, usage and what the assistant can do. Cheap, load it again after every answer and decision. */
    overview:(tenant:string,signal?:AbortSignal)=>call(AssistantOverview,'',tenant,{},undefined,signal),
    /** The setup checklist. Looks at the whole business, so load it after the chat is usable. */
    setup:(tenant:string,signal?:AbortSignal)=>call(AssistantSetup,'/setup',tenant,{},undefined,signal),
    /** Pass the settings from the overview with the changed fields. `STALE`: somebody else has changed them, load them again. */
    saveSettings:(tenant:string,settings:Omit<SaveAssistantSettings,'idempotencyKey'>)=>{
      const {enabled,name,tone,instructions,shareContactDetails,revision}=settings;
      return call(AssistantSettings,'/settings',tenant,{},{enabled,name,tone,instructions,shareContactDetails,revision,idempotencyKey:crypto.randomUUID()});
    },

    conversations:(tenant:string,cursor?:string|null)=>call(AssistantConversations,'/conversations',tenant,{cursor:cursor??undefined}),
    /** The newest 20 turns, or the 20 before turn number `before`. */
    conversation:(tenant:string,conversationId:string,before?:number)=>call(AssistantTranscript,'/conversation',tenant,{conversationId,before:before===undefined?undefined:String(before)}),
    renameConversation:async(tenant:string,conversationId:string,title:string)=>(await call(AssistantConversationChanged,'/conversations',tenant,{},{action:'rename',conversationId,title})).conversation!,
    deleteConversation:async(tenant:string,conversationId:string):Promise<void>=>{await call(AssistantConversationChanged,'/conversations',tenant,{},{action:'delete',conversationId});},

    /**
     * Asks and follows the answer until it is finished. Without a conversationId
     * it starts a new conversation. Leaving the page does not stop the answer:
     * open the conversation again and `watch` its running turn.
     */
    async send(tenant:string,question:AssistantQuestion,options:FollowOptions={}):Promise<LiveTurn>{
      const parsed=StartAssistantTurn.safeParse({...question,conversationId:question.conversationId??crypto.randomUUID(),turnId:question.turnId??crypto.randomUUID()});
      if(!parsed.success)throw new AssistantError('invalid');
      return follow(tenant,parsed.data.turnId,parsed.data,options);
    },
    /** Follows an answer that is being written, for example after the page was opened again. */
    watch:(tenant:string,turnId:string,options:FollowOptions={})=>follow(tenant,turnId,null,options),
    stop:(tenant:string,turnId:string)=>call(AssistantTurnState,'/stop',tenant,{},{turnId}),

    /** Newest first. `waiting` leaves out everything that is decided. */
    proposals:(tenant:string,filter:{waiting?:boolean;cursor?:string|null}={})=>
      call(AssistantProposals,'/proposals',tenant,{waiting:filter.waiting?'1':undefined,cursor:filter.cursor??undefined}),
    proposal:async(tenant:string,proposalId:string)=>(await call(AssistantProposalView,'/proposal',tenant,{proposalId})).proposal,
    /** Approves or rejects exactly the proposal that is on the screen. Safe to repeat: it is applied at most once. */
    async decide(tenant:string,proposal:Pick<AssistantProposal,'id'|'digest'>,decision:'approve'|'reject'):Promise<AssistantDecision>{
      try{return await call(AssistantDecision,'/decision',tenant,{},{decision,proposalId:proposal.id,digest:proposal.digest});}
      catch(error){
        if(!(error instanceof AssistantError)||error.kind!=='unknown')throw error;
        // The answer got lost. The proposal itself says what happened.
        const now=await client.proposal(tenant,proposal.id).catch(()=>{throw error;});
        if(now.status==='waiting')throw error;
        const outcome=now.status==='applied'||now.status==='rejected'||now.status==='stale'||now.status==='failed'||now.status==='expired'?now.status:'already_decided';
        return {tenantId:tenant.toLowerCase(),outcome,message:now.problem?.message??now.receipt?.nextStep?.text??'Done.',proposal:now};
      }
    },
    /**
     * Approves several proposals one after the other, each when nothing before it
     * is open. Leaves out what cannot be undone, because that needs its own
     * second question, and stops at the first one that is not applied.
     */
    async approveAll(tenant:string,proposals:readonly AssistantProposal[],onDecision?:(decision:AssistantDecision)=>void):Promise<AssistantDecision[]>{
      const open=proposals.filter(proposal=>proposal.status==='waiting').sort((a,b)=>a.number-b.number),decided:AssistantDecision[]=[];
      for(;;){
        const next=open.find(proposal=>proposal.risk!=='high'&&!decided.some(done=>done.proposal.id===proposal.id)&&
          proposal.waitingFor.every(first=>decided.some(done=>done.proposal.id===first.id)));
        if(!next)return decided;
        const decision=await client.decide(tenant,next,'approve');
        decided.push(decision);onDecision?.(decision);
        if(decision.outcome!=='applied'&&decision.outcome!=='already_decided')return decided;
      }
    },

    notes:(tenant:string)=>call(AssistantNotes,'/notes',tenant),
    /** Without an id it creates a note. */
    saveNote:(tenant:string,note:{id?:string;revision?:number;title:string;body:string})=>
      call(AssistantNotes,'/notes',tenant,{},{action:'save',noteId:note.id??crypto.randomUUID(),revision:note.id?note.revision:0,title:note.title,body:note.body}),
    deleteNote:(tenant:string,note:{id:string;revision:number})=>call(AssistantNotes,'/notes',tenant,{},{action:'delete',noteId:note.id,revision:note.revision}),

    /** What was sent to customers, newest first, and what became of it. */
    outboundMessages:(tenant:string,filter:{bookingId?:string;cursor?:string|null}={})=>
      call(OutboundMessages,'/outbound-messages',tenant,{bookingId:filter.bookingId,cursor:filter.cursor??undefined}),
    /** Works only while the message is still queued. Look at the returned status. */
    cancelMessage:(tenant:string,messageId:string)=>call(OutboundMessage,'/outbound-messages',tenant,{},{action:'cancel',messageId}),
  };
  return client;
}
export type AssistantClient=ReturnType<typeof createAssistantClient>;

const put=<T extends {id:string}>(list:readonly T[],item:T):T[]=>list.some(other=>other.id===item.id)?list.map(other=>other.id===item.id?item:other):[...list,item];
function pause(ms:number,signal?:AbortSignal):Promise<void>{
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{signal?.removeEventListener('abort',stop);resolve();},ms);
    const stop=()=>{clearTimeout(timer);reject(signal!.reason);};
    signal?.addEventListener('abort',stop,{once:true});
  });
}
