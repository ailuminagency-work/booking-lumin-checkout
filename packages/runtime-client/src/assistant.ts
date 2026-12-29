import {
  ASSISTANT_RISK,AssistantCapabilities,AssistantConversationChanged,AssistantConversations,AssistantDecision,AssistantEvent,AssistantNotes,AssistantOverview,AssistantProposals,AssistantProposalView,
  AssistantRefusal,AssistantSettings,AssistantSetup,AssistantTranscript,AssistantTurnState,OutboundMessage,OutboundMessages,receiptMessage,StartAssistantTurn,
  type AssistantConversation,type AssistantNote,type AssistantProposal,type AssistantTurn,type SaveAssistantSettings,
} from '@lumin/contracts';
import {ArrangementAnswer,type ArrangementQuestion} from '@lumin/workflow';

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
 * - `unknown`: sent, but the answer got lost. Repeating `send` with its `question`,
 *   `decide` and `saveNote` is safe. Anything else you load again first.
 * - `left`: you have aborted the `signal` yourself. Show nothing.
 */
export type AssistantErrorKind='session'|'forbidden'|'off'|'refused'|'invalid'|'dependency'|'unknown'|'left';
const WORDS:Record<AssistantErrorKind|AssistantRefusal,string>={
  session:'Please sign in again. Nothing of your conversation is lost.',forbidden:'Only the owner of this business can use its assistant.',
  off:'The assistant is not available here.',refused:'This is not possible right now.',invalid:'This is empty, too long, or has characters that cannot be used.',
  dependency:'This could not be loaded. Please try again.',unknown:'The connection was lost. It is not certain whether this has arrived.',left:'You have left this page.',
  DISABLED:'Your assistant is switched off.',NOT_CONNECTED:'Your assistant is not connected yet.',LIMIT_REACHED:'Your assistant has reached its limit.',
  TOO_FAST:'One moment, please. Try again in a minute.',BUSINESS_BUSY:'Your assistant is busy with other answers. Please try again in a moment.',
  CONVERSATION_BUSY:'Your assistant is still writing an answer in this conversation.',CONVERSATION_FULL:'This conversation is full. Start a new one to carry on.',
  NOTHING_TO_CONTINUE:'There is nothing to carry on with. Just write what you need.',NOT_FOUND:'This does not exist any more.',
  STALE:'This has changed in the meantime. Please load it again.',NOTES_FULL:'There is no room for another note. Delete one first.',
};
/** `message` can be shown to the owner as it is. */
export class AssistantError extends Error {
  constructor(readonly kind:AssistantErrorKind,readonly reason:AssistantRefusal|null=null,
    /**
     * Only from `send`, and only when the question is not being answered as far as
     * anybody knows. After `unknown`, `send` exactly this again: with the same ids
     * it is never asked twice. After anything else it was refused, so put its text
     * back into the field.
     */
    readonly question:StartAssistantTurn|null=null){
    super(WORDS[reason??kind]);this.name='AssistantError';
  }
}
/** One answer while it is being written. Always the complete state: take it over with `mergeById`, there is nothing else to merge. */
export interface LiveTurn {
  conversation:AssistantConversation;turn:AssistantTurn;proposals:AssistantProposal[];
  /**
   * `sending`: the question is on its way. `reconnecting`: the connection is gone,
   * the answer goes on. The client does what is needed, however long it takes.
   */
  link:'sending'|'live'|'reconnecting';
}
export interface FollowOptions {onChange?:(state:LiveTurn)=>void;signal?:AbortSignal}
export type AssistantQuestion=Omit<StartAssistantTurn,'conversationId'|'turnId'>&{conversationId?:string;turnId?:string};

type Actor={token?:string|undefined;generation:number};
/**
 * The answers that are on this page, whichever client shows them. A decision and
 * a press on Stop show there at once, whatever the stream still says.
 */
interface Shown {
  turnId:string;change(how:(live:LiveTurn)=>LiveTurn):void;stop(pressed:boolean):void;
  /** True as soon as the server has the question. False when it was given back. */
  arrived:Promise<boolean>;
}
const shown=new Set<Shown>();
/** Questions that were given back although they may have arrived. */
const doubtful=new Set<string>();
/** So often a question is sent before the owner is asked. Attempts and not minutes, because a phone in a pocket makes none. */
export const TRIES=8;
const SILENCE=25000,PAUSES=[1000,2000,5000,10000],POLL=3000;
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const FAILED:Partial<Record<number,AssistantErrorKind>>={400:'invalid',401:'session',403:'forbidden',404:'refused',409:'refused',422:'off',429:'refused'};

/** What the server calls a new conversation. */
export const titleOf=(question:string)=>{
  const line=question.split('\n')[0]!.replace(/\s+/g,' ').trim();
  return line.length<=60?line:line.slice(0,60).replace(/\s+\S*$|[\ud800-\udbff]$/,'')+'…';
};

export function createAssistantClient(origin:string|undefined,transport:typeof fetch,auth:()=>Actor,invalidate:()=>void,
  wait:(ms:number,signal?:AbortSignal)=>Promise<void>=pause){
  /** One sign-in covers the whole operation. Never go on with somebody else's. */
  const check=(actor:Actor,question:StartAssistantTurn|null=null)=>{
    if(!actor.token||actor.generation!==auth().generation||actor.token!==auth().token)throw new AssistantError('session',null,question);
  };
  const stay=(signal:AbortSignal|undefined)=>{if(signal?.aborted)throw new AssistantError('left');};
  /** What the server last said about a conversation, so that a question can be shown under its title before it has arrived. */
  const known=new Map<string,AssistantConversation>(),learn=(conversation:AssistantConversation)=>{known.set(conversation.id,conversation);return conversation;};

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
    // Without a reason it did not come from the assistant. "Not found" for its first page means that this server has none.
    throw new AssistantError(kind==='refused'&&!reason?response.status===404&&!path?'off':'dependency':kind??'dependency',kind==='refused'?reason:null);
  }
  async function call<T extends {tenantId:string}|object>(schema:{safeParse(value:unknown):{success:boolean;data?:T}},path:string,tenant:string,
    query:Record<string,string|undefined>={},body?:unknown,signal?:AbortSignal,actor:Actor={...auth()}):Promise<T>{
    stay(signal);
    const control=new AbortController(),timer=setTimeout(()=>control.abort(),body===undefined?20000:40000),stop=()=>control.abort();
    signal?.addEventListener('abort',stop,{once:true});
    try{
      const response=await open(actor,path,tenant,query,body,control.signal),result=await response.json() as {ok?:unknown;data?:unknown};
      stay(signal);
      check(actor);
      const parsed=result?.ok===true?schema.safeParse(result.data):{success:false};
      const data=(parsed as {data?:T&{tenantId?:string}}).data;
      if(!parsed.success||!data||data.tenantId!==undefined&&data.tenantId!==tenant.toLowerCase())throw new AssistantError('dependency');
      return data;
    }catch(error){
      stay(signal);
      if(error instanceof AssistantError&&!(error.kind==='dependency'&&body!==undefined))throw error;
      check(actor);
      throw new AssistantError(body===undefined?'dependency':'unknown');
    }finally{clearTimeout(timer);signal?.removeEventListener('abort',stop);}
  }

  /** Reads one connection. True at the last event, false when it ends before that. */
  async function read(response:Response,actor:Actor,take:(events:AssistantEvent[])=>boolean,alive:()=>void,signal:AbortSignal):Promise<boolean>{
    const reader=response.body?.getReader();
    if(!reader||signal.aborted)return false;
    const decoder=new TextDecoder(),leave=()=>{void reader.cancel().catch(()=>undefined);};
    let rest='';
    signal.addEventListener('abort',leave,{once:true});
    try{
      for(;;){
        const {done,value}=await reader.read();
        check(actor);
        if(done)return false;
        alive();
        rest+=decoder.decode(value,{stream:true});
        const messages=rest.split('\n\n');
        rest=messages.pop()!;
        const events=messages.flatMap(message=>{
          const line=message.split('\n').find(row=>row.startsWith('data: '));
          // An event this version does not know. The next `turn` or `done` has everything.
          try{return line?AssistantEvent.safeParse(JSON.parse(line.slice(6))).data??[]:[];}catch{return [];}
        });
        if(events.length&&take(events))return true;
      }
    }finally{signal.removeEventListener('abort',leave);leave();}
  }
  /** The question as it will look once the server has it. */
  function sending({conversationId,turnId,mode,input}:StartAssistantTurn):LiveTurn{
    const now=new Date().toISOString(),request=input.kind==='message'?input.text:null;
    const {turnCount,...rest}=known.get(conversationId)??{id:conversationId,title:titleOf(request??'')||'New conversation',turnCount:0,createdAt:now};
    return {link:'sending',proposals:[],conversation:{...rest,state:'running',turnCount:turnCount+1,updatedAt:now},turn:{id:turnId,conversationId,number:turnCount+1,mode,status:'running',
      request,reply:'',question:false,activities:[],proposalIds:[],problem:null,stopRequested:false,startedAt:now,finishedAt:null}};
  }

  /**
   * Shows an answer until it is finished. A running answer is never given up, it
   * is there when the connection is. A question that may not have arrived is
   * given back after a while, so that it is not asked hours later. Leaving the
   * page ends the listening, but a question that is on its way still goes out.
   */
  async function follow(tenant:string,turnId:string,question:StartAssistantTurn|null,{onChange,signal}:FollowOptions):Promise<LiveTurn>{
    const actor={...auth()};
    let state:LiveTurn|null=null,confirmed=!question,stopping=false,failures=0,silences=0,plain=false,arrive!:(arrived:boolean)=>void;
    /** The question, as long as nobody knows whether it has arrived. */
    const unsent=()=>confirmed?null:question;
    /** Leaving the page ends this only when the question has arrived. */
    const leaving=()=>unsent()?undefined:signal;
    const show=(live:LiveTurn)=>{
      state=live;
      if(!signal?.aborted)onChange?.(stopping&&live.turn.status==='running'?{...live,turn:{...live.turn,stopRequested:true}}:live);
    };
    const confirm=(live:LiveTurn)=>{confirmed=true;arrive(true);show(live);stay(signal);};
    const change:Shown['change']=how=>{const next=state&&how(state);if(next&&next!==state)show(next);};
    const here:Shown={turnId,change,stop:pressed=>{if(stopping!==pressed){stopping=pressed;if(state)show(state);}},arrived:new Promise(resolve=>{arrive=resolve;})};
    /** A decision is final. A message that was on its way meanwhile cannot open the card again. */
    const card=(item:AssistantProposal)=>item.status==='waiting'&&state?.proposals.find(old=>old.id===item.id&&old.status!=='waiting')||item;
    const all=({conversation,turn,proposals}:Omit<LiveTurn,'link'>):LiveTurn=>({conversation:learn(conversation),turn,proposals:proposals.map(card),link:'live'});
    const next=(live:LiveTurn|null,event:AssistantEvent):LiveTurn|null=>{
      if(event.type==='turn'||event.type==='done')return all(event);
      if(!live)return null;
      const {turn,proposals}=live;
      if(event.type==='text')return {...live,turn:{...turn,reply:turn.reply+event.delta}};
      if(event.type==='reply')return {...live,turn:{...turn,reply:event.reply}};
      if(event.type==='activity')return {...live,turn:{...turn,activities:mergeById(turn.activities,[event.activity])}};
      const {id,turnId:from}=event.proposal;
      return {...live,proposals:mergeById(proposals,[card(event.proposal)]).sort((a,b)=>a.number-b.number),
        turn:from!==turn.id||turn.proposalIds.includes(id)?turn:{...turn,proposalIds:[...turn.proposalIds,id]}};
    };
    const take=(events:AssistantEvent[])=>{
      const end=events.findIndex(event=>event.type==='done'),live=(end<0?events:events.slice(0,end+1)).reduce(next,confirmed?state:null);
      // The first event of a connection only repeats what is known. More than that shows that it really works.
      if(events.some(({type})=>type!=='turn'))failures=0;
      if(live)confirm(live);
      return end>=0;
    };
    stay(signal);
    shown.add(here);
    try{
      if(question)show(sending(question));
      for(;;){
        stay(leaving());
        const control=new AbortController(),stop=()=>control.abort(),leave=()=>{if(leaving())stop();};
        let silent=false,timer:ReturnType<typeof setTimeout>|undefined;
        const alive=()=>{clearTimeout(timer);timer=setTimeout(()=>{silent=true;stop();},SILENCE);};
        signal?.addEventListener('abort',leave,{once:true});
        try{
          if(plain){
            const now=all(await call(AssistantTurnState,'/turn',tenant,{turnId},undefined,leaving(),actor));
            failures=0;confirm(now);
            if(now.turn.status!=='running')return now;
            if(silences>=2)await wait(POLL,signal);else plain=false;
            continue;
          }
          // The silence counts from here on, because a request can hang before the answer begins.
          alive();
          // Asking again with the same ids is safe: the server knows the turn and only shows it.
          const again=unsent(),response=again?await open(actor,'/turns',tenant,{},again,control.signal):await open(actor,'/turn/events',tenant,{turnId},undefined,control.signal);
          if(await read(response,actor,take,alive,control.signal))return state!;
        }catch(error){
          stay(leaving());
          if(error instanceof AssistantError&&error.kind!=='dependency'){
            // Too many requests just now. That says nothing about a question, unless it was sent for the first time.
            const {kind,reason}=error,busy=reason==='TOO_FAST'||reason==='BUSINESS_BUSY';
            if(!(unsent()?(failures||doubtful.has(turnId))&&(busy||plain&&reason==='NOT_FOUND'):busy))throw new AssistantError(kind,reason,unsent());
          }
          check(actor,unsent());
        }finally{clearTimeout(timer);signal?.removeEventListener('abort',leave);stop();}
        if(silent)silences++;
        failures++;
        // Something on the way can hold a stream back, or cut it again and again. Then asking now and then works. What was not there is sent again first.
        plain=(silences>=2||failures%4===3)&&!(plain&&unsent());
        change(live=>live.link==='live'?{...live,link:'reconnecting'}:live);
        // What the owner has stopped meanwhile is not sent once more.
        if(unsent()&&(stopping||failures>=TRIES)){doubtful.add(turnId);throw new AssistantError('unknown',null,question);}
        await wait(PAUSES[Math.min(failures,PAUSES.length)-1]!,leaving());
      }
    }finally{shown.delete(here);arrive(false);}
  }

  const client={
    /** Status, settings, usage and what the assistant can do. Cheap, load it again after every answer and decision. */
    overview:(tenant:string,signal?:AbortSignal)=>call(AssistantOverview,'',tenant,{},undefined,signal),
    /** What it can do for each part of the product here, and questions to begin with. It does not change while the owner is signed in, so once is enough. */
    capabilities:(tenant:string,signal?:AbortSignal)=>call(AssistantCapabilities,'/capabilities',tenant,{},undefined,signal),
    /** The setup checklist. Looks at the whole business, so load it after the chat is usable. */
    setup:(tenant:string,signal?:AbortSignal)=>call(AssistantSetup,'/setup',tenant,{},undefined,signal),
    /**
     * Which grouping of the screens of one booking form fits the owner's words. It only chooses from what the form allows and saves
     * nothing. Check the answer with `resolve` of `assistedArrangement`, which also made the question. Safe to repeat.
     */
    arrange:(tenant:string,question:ArrangementQuestion,signal?:AbortSignal)=>call(ArrangementAnswer,'/arrangement',tenant,{},question,signal),
    /** Pass the settings from the overview with the changed fields. `STALE`: somebody else has changed them, load them again. */
    saveSettings:(tenant:string,settings:Omit<SaveAssistantSettings,'idempotencyKey'>)=>{
      const {enabled,name,tone,instructions,shareContactDetails,revision}=settings;
      return call(AssistantSettings,'/settings',tenant,{},{enabled,name,tone,instructions,shareContactDetails,revision,idempotencyKey:crypto.randomUUID()});
    },

    conversations:(tenant:string,cursor?:string|null)=>call(AssistantConversations,'/conversations',tenant,{cursor:cursor??undefined}),
    /** The newest 20 turns, or the 20 before turn number `before`. */
    async conversation(tenant:string,conversationId:string,before?:number):Promise<AssistantTranscript>{
      const page=await call(AssistantTranscript,'/conversation',tenant,{conversationId,before:before===undefined?undefined:String(before)});
      learn(page.conversation);
      return page;
    },
    renameConversation:async(tenant:string,conversationId:string,title:string)=>learn((await call(AssistantConversationChanged,'/conversations',tenant,{},{action:'rename',conversationId,title})).conversation!),
    deleteConversation:async(tenant:string,conversationId:string):Promise<void>=>{await call(AssistantConversationChanged,'/conversations',tenant,{},{action:'delete',conversationId});},

    /**
     * Asks and follows the answer until it is finished. `onChange` gets the
     * question at once, with the ids it has from now on. Without a conversationId
     * it starts a new conversation. Aborting the `signal` stops neither the
     * question nor the answer: open the conversation again and `watch` its
     * running turn.
     */
    async send(tenant:string,question:AssistantQuestion,options:FollowOptions={}):Promise<LiveTurn>{
      const asked={...question,conversationId:question.conversationId??crypto.randomUUID(),turnId:question.turnId??crypto.randomUUID()},parsed=StartAssistantTurn.safeParse(asked);
      if(!parsed.success)throw new AssistantError('invalid',null,asked);
      return follow(tenant,parsed.data.turnId,parsed.data,options);
    },
    /** Follows an answer that is being written, for example after the page was opened again. */
    watch:(tenant:string,turnId:string,options:FollowOptions={})=>follow(tenant,turnId,null,options),
    /**
     * `onChange` says `stopRequested` at once, and the answer ends a little later.
     * A question that is still on its way is stopped as soon as it has arrived.
     */
    async stop(tenant:string,turnId:string):Promise<void>{
      const here=[...shown].filter(live=>live.turnId===turnId);
      for(const live of here)live.stop(true);
      const arrived=(await Promise.all(here.map(live=>live.arrived))).every(Boolean);
      try{await call(AssistantTurnState,'/stop',tenant,{},{turnId});}
      catch(error){
        // `send` has given the question back and says so. Most likely there is nothing to stop.
        if(!arrived)return;
        for(const live of here)live.stop(false);
        throw error;
      }
    },
    /**
     * Whether there is something to carry on with, so that Continue makes sense:
     * the last answer broke off, or the owner has decided on every card since.
     * Never in a conversation that is full.
     */
    mayContinue(turns:readonly AssistantTurn[],proposals:readonly AssistantProposal[]):boolean{
      const last=turns.at(-1);
      if(!last||last.status==='running'||known.get(last.conversationId)?.state==='full')return false;
      if(last.problem||last.status!=='completed')return last.problem?.retryable??true;
      return proposals.every(({status})=>status!=='waiting')&&
        proposals.some(({status,decidedAt})=>['applied','rejected','stale','failed'].includes(status)&&decidedAt!==null&&decidedAt>last.startedAt);
    },

    /** Newest first. `waiting` leaves out everything that is decided. */
    proposals:(tenant:string,filter:{waiting?:boolean;cursor?:string|null}={})=>
      call(AssistantProposals,'/proposals',tenant,{waiting:filter.waiting?'1':undefined,cursor:filter.cursor??undefined}),
    proposal:async(tenant:string,proposalId:string)=>(await call(AssistantProposalView,'/proposal',tenant,{proposalId})).proposal,
    /** Approves or rejects exactly the proposal that is on the screen. Safe to repeat: it is applied at most once. */
    async decide(tenant:string,proposal:Pick<AssistantProposal,'id'|'digest'>,decision:'approve'|'reject'):Promise<AssistantDecision>{
      const others=async({id,conversationId}:AssistantProposal)=>conversationId?(await client.conversation(tenant,conversationId)).proposals.filter(item=>item.id!==id):[];
      let decided:AssistantDecision;
      try{
        decided=await call(AssistantDecision,'/decision',tenant,{},{decision,proposalId:proposal.id,digest:proposal.digest});
        // Decided in another window. Then this screen may have missed more than that.
        if(decided.outcome==='already_decided')decided={...decided,others:await others(decided.proposal)};
      }catch(error){
        if(!(error instanceof AssistantError)||error.kind!=='unknown')throw error;
        // The answer got lost. The proposal itself says what happened.
        const now=await client.proposal(tenant,proposal.id).catch(()=>{throw error;});
        if(now.status==='waiting')throw error;
        // What this press cannot have led to was decided somewhere else.
        const ours=(decision==='approve'?['applied','stale','failed']:['rejected']).includes(now.status);
        decided={tenantId:tenant.toLowerCase(),outcome:now.status==='withdrawn'||!ours&&now.status!=='expired'?'already_decided':now.status,proposal:now,others:await others(now),
          message:!ours?'This was not open any more. Nothing was done now.':now.problem?.message??(now.receipt?receiptMessage(now.receipt):'Rejected.')};
      }
      const cards=[decided.proposal,...decided.others];
      for(const {change} of shown)change(live=>({...live,proposals:live.proposals.map(old=>cards.find(({id})=>id===old.id)??old)}));
      return decided;
    },
    /**
     * The cards `approveAll` takes, in its order: each when nothing before it is
     * open. Those with a high risk are not among them, because each needs its own
     * second question. The button makes sense from two cards on.
     */
    approvable(proposals:readonly AssistantProposal[]):AssistantProposal[]{
      const open=proposals.filter(({status})=>status==='waiting').sort((a,b)=>a.number-b.number),done=new Set(proposals.filter(({status})=>status!=='waiting').map(({id})=>id)),chosen:AssistantProposal[]=[];
      for(;;){
        const next=open.find(({id,risk,waitingFor})=>!done.has(id)&&!ASSISTANT_RISK[risk].confirm&&waitingFor.every(first=>done.has(first.id)));
        if(!next)return chosen;
        done.add(next.id);chosen.push(next);
      }
    },
    /** Approves them one after the other, and stops at the first one that is not applied. */
    async approveAll(tenant:string,proposals:readonly AssistantProposal[],onDecision?:(decision:AssistantDecision)=>void):Promise<AssistantDecision[]>{
      let cards=[...proposals];
      const decided:AssistantDecision[]=[];
      for(;;){
        const [next]=client.approvable(cards).filter(({id})=>!decided.some(done=>done.proposal.id===id));
        if(!next)return decided;
        const decision=await client.decide(tenant,next,'approve');
        decided.push(decision);onDecision?.(decision);
        if(decision.outcome!=='applied'&&decision.outcome!=='already_decided')return decided;
        // Only what the owner has seen when pressing the button, but as it is by now.
        cards=cards.map(old=>[decision.proposal,...decision.others].find(({id})=>id===old.id)??old);
      }
    },

    notes:(tenant:string)=>call(AssistantNotes,'/notes',tenant),
    /** A new note gets `id:crypto.randomUUID()` and `revision:0`. With the same id it is never stored twice, so after `unknown` save exactly this again. */
    saveNote:(tenant:string,note:Pick<AssistantNote,'id'|'revision'|'title'|'body'>)=>
      call(AssistantNotes,'/notes',tenant,{},{action:'save',noteId:note.id,revision:note.revision,title:note.title,body:note.body}),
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

/** Replaces what has the same id and adds what is new. That is all a screen has to do with turns and cards. */
export const mergeById=<T extends {id:string}>(list:readonly T[],items:readonly T[]):T[]=>
  [...list.map(old=>items.find(({id})=>id===old.id)??old),...items.filter(({id})=>!list.some(old=>old.id===id))];
/** Ends early when the page is left. */
function pause(ms:number,signal?:AbortSignal):Promise<void>{
  return new Promise(resolve=>{
    const end=()=>{clearTimeout(timer);signal?.removeEventListener('abort',end);resolve();},timer=setTimeout(end,signal?.aborted?0:ms);
    signal?.addEventListener('abort',end,{once:true});
  });
}
