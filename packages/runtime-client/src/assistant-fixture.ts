import {
  ASSISTANT_LIMITS,AssistantRefusal,ChangeAssistantConversation,ChangeAssistantNote,DecideAssistantProposal,SaveAssistantSettings,StartAssistantTurn,
  type AssistantConversation,type AssistantDecision,type AssistantDomainView,type AssistantEvent,type AssistantNote,type AssistantOverview,type AssistantProposal,
  type AssistantSetup,type AssistantSetupStep,type AssistantTurn,type OutboundMessage,
} from '@lumin/contracts';
import {ArrangementQuestion,eligibleArrangements} from '@lumin/workflow';
import recordings from './assistant-fixture.json';
import {createAssistantClient,titleOf,TRIES,type AssistantClient} from './assistant';

/**
 * Sample data for building screens and for visual tests. It is the real client,
 * only the server behind it is played from a recording, so a component that
 * works with this works with the real one. Every card and answer was made by the
 * real engine (apps/api/src/assistant-fixture.test.ts records them again).
 * Import it only in tests and previews, never in the app itself.
 */
export const ASSISTANT_SCENARIOS=[
  'new-business','set-up','conversation','writing','decided','outdated','many-texts','cancellation','problems','strange-text','history','full',
  'limit-reached','switched-off','not-connected',
] as const;
export type AssistantScenario=typeof ASSISTANT_SCENARIOS[number];
/** What goes wrong, on top of the scenario. */
export type AssistantFault=
  /** Every question, or every change of a note or a setting, is refused with this reason. */
  AssistantRefusal
  /** The connection breaks once in the middle of an answer and comes back. */
  |'connection-lost'
  /** The first question does not get through and is given back as `unknown`. Sending it again works. */
  |'question-lost'
  /** A customer is in the middle of a checkout, so an approval has to wait. */
  |'checkout-running'
  /** Nothing can be loaded, the owner is signed out, may not manage this business, or this deployment has no assistant. */
  |'offline'|'signed-out'|'forbidden'|'off';
export interface FixtureOptions {fault?:AssistantFault;/** Milliseconds between two words of an answer. */pace?:number}

type Chat={conversation:AssistantConversation;turns:AssistantTurn[];proposals:AssistantProposal[]};
type Change=Pick<AssistantProposal,'number'|'status'|'decidedAt'|'receipt'|'problem'>;
/** `messages` and `steps`: what is new in the list of sent messages, and what has changed in the setup checklist. */
type Outcome=Pick<AssistantDecision,'outcome'|'message'>&{changes:Change[];messages:OutboundMessage[];steps:AssistantSetupStep[]};
export interface RecordedScenario {
  overview:AssistantOverview;setup:AssistantSetup;notes:AssistantNote[];messages:OutboundMessage[];chats:Chat[];
  /** The answer to whatever is asked next, or the rest of the one that is being written. */
  next:AssistantEvent[]|null;
  /** What deciding leads to, by the number of the proposal. */
  decisions:Record<string,{approve:Outcome;reject:Outcome}>;
  /** What it can do for each part of the product. Recorded once, because it is the same for all. */
  domains?:AssistantDomainView[];
}
class Refused extends Error {constructor(readonly status:number,readonly reason:string|null=null){super(String(status));}}
const REFUSALS:Partial<Record<AssistantRefusal,number>>={TOO_FAST:429,BUSINESS_BUSY:429,NOT_FOUND:404};
const refuse=(reason:AssistantRefusal):never=>{throw new Refused(REFUSALS[reason]??409,reason);};
const DOORS:Partial<Record<AssistantFault,number>>={offline:503,'signed-out':401,forbidden:403,off:422};
const OTHER='This is sample data, so there is only one answer in it. `npm run assistant:demo` answers more questions.';
/** The server sends 30 at a time. Fewer here, so that a next page is seen with little data. */
const PAGE=10;

/** The assistant of one business in one of the scenarios. Every call starts from the beginning again. */
export function createAssistantFixture(scenario:AssistantScenario,{fault,pace=30}:FixtureOptions={}):AssistantClient{
  const data=structuredClone((recordings as unknown as Record<AssistantScenario,RecordedScenario>)[scenario]),{overview,setup,notes,chats}=data;
  // The clock goes on from the recording, so that all times on a screen fit together.
  const start=Date.parse(overview.now)-Date.now(),now=()=>new Date(start+Date.now()).toISOString(),sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
  const listeners=new Map<string,Set<(event:AssistantEvent|null)=>void>>(),stopped=new Set<string>(),decidedOnly:AssistantProposal[]=[];
  let breaks=fault==='connection-lost',lost=fault==='question-lost'?TRIES:0;
  const switchedOn:Pick<AssistantOverview,'status'|'notice'>=overview.status==='disabled'?{status:'ready',notice:null}:{status:overview.status,notice:overview.notice};
  /** Like the server: only a card that waits can wait for others, and only for those that still wait. */
  const cardsOf=({proposals}:Chat)=>proposals.map(card=>({...card,waitingFor:card.status!=='waiting'?[]:card.waitingFor.filter(first=>proposals.some(({id,status})=>id===first.id&&status==='waiting'))}));
  const all=()=>[...chats.flatMap(cardsOf),...decidedOnly],find=<T>(item:T|undefined):T=>item??refuse('NOT_FOUND');
  const chatOf=(id:string)=>find(chats.find(chat=>chat.conversation.id===id)),turnOf=(id:string)=>find(chats.flatMap(chat=>chat.turns).find(turn=>turn.id===id));
  const stateOf=(chat:Chat,turn:AssistantTurn)=>structuredClone({conversation:chat.conversation,turn,proposals:cardsOf(chat).filter(({turnId})=>turnId===turn.id)});
  /** Newest first. The next page begins after a place in this order, like on the server, because the last row may be gone by then. */
  const page=<T>(rows:T[],query:URLSearchParams,placeOf:(row:T)=>string):[T[],string|null]=>{
    const cursor=query.get('cursor'),left=rows.filter(row=>!cursor||placeOf(row)<cursor).sort((a,b)=>placeOf(a)<placeOf(b)?1:-1),shown=left.slice(0,PAGE);
    return [shown,left.length>PAGE?placeOf(shown.at(-1)!):null];
  };

  /** Plays the recorded events one after the other, like the server. */
  async function play(chat:Chat,turn:AssistantTurn,events:readonly AssistantEvent[]){
    const send=(event:AssistantEvent)=>{for(const listen of listeners.get(turn.id)??[])listen(structuredClone(event));};
    const finish=(change:Partial<AssistantTurn>,state:AssistantConversation['state']='idle')=>{
      Object.assign(turn,{stopRequested:false,finishedAt:now()},change);
      Object.assign(chat.conversation,{state,updatedAt:now()});
      send({type:'done',...stateOf(chat,turn)});
    };
    const halt=()=>finish({status:'stopped',activities:turn.activities.map(item=>item.state==='running'?{...item,state:'failed'}:item)});
    for(const event of events){
      if(event.type==='text')for(const delta of event.delta.split(/(?<=\s)(?=\S)/)){
        await sleep(pace);
        if(stopped.has(turn.id))return halt();
        turn.reply+=delta;
        send({...event,turnId:turn.id,delta});
      }else{
        await sleep(pace*8);
        if(stopped.has(turn.id))return halt();
        if(event.type==='reply')turn.reply=event.reply;
        else if(event.type==='activity')turn.activities=[...turn.activities.filter(item=>item.id!==event.activity.id),event.activity];
        else if(event.type==='proposal'){
          const {proposal}=event;
          chat.proposals=[...chat.proposals.filter(({id})=>id!==proposal.id),proposal].sort((a,b)=>a.number-b.number);
          turn.proposalIds=[...new Set([...turn.proposalIds,proposal.id])];
          send({...event,turnId:turn.id,proposal:cardsOf(chat).find(({id})=>id===proposal.id)!});
          continue;
        }else if(event.type==='done')return finish({status:event.turn.status,question:event.turn.question,problem:event.turn.problem,reply:event.turn.reply},event.conversation.state);
        if(event.type!=='turn')send({...event,turnId:turn.id});
      }
      if(breaks&&turn.reply.length>40){
        breaks=false;
        for(const listen of [...listeners.get(turn.id)??[]])listen(null);
      }
    }
  }
  function follow(turnId:string):Response{
    const turn=turnOf(turnId),chat=chatOf(turn.conversationId),encoder=new TextEncoder(),own=listeners.get(turnId)??new Set();
    let leave=()=>{};
    listeners.set(turnId,own);
    return new Response(new ReadableStream<Uint8Array>({
      start(stream){
        const listen=(event:AssistantEvent|null)=>{
          if(event)stream.enqueue(encoder.encode('data: '+JSON.stringify(event)+'\n\n'));
          if(!event||event.type==='done'){leave();stream.close();}
        };
        leave=()=>own.delete(listen);
        own.add(listen);
        listen({type:turn.status==='running'?'turn':'done',...stateOf(chat,turn)});
      },
      cancel(){leave();},
    }),{headers:{'Content-Type':'text/event-stream'}});
  }

  function ask(body:unknown):Response{
    const {conversationId,turnId,mode,input}=StartAssistantTurn.parse(body);
    if(chats.some(chat=>chat.turns.some(turn=>turn.id===turnId)))return follow(turnId);
    if(overview.status!=='ready')refuse(overview.status==='disabled'?'DISABLED':overview.status==='limit_reached'?'LIMIT_REACHED':'NOT_CONNECTED');
    let chat=chats.find(item=>item.conversation.id===conversationId);
    if(chat&&chat.conversation.state!=='idle')refuse(chat.conversation.state==='full'?'CONVERSATION_FULL':'CONVERSATION_BUSY');
    const last=chat?.turns.at(-1);
    if(input.kind==='continue'&&(!last||last.status==='completed'&&!last.problem&&!chat!.proposals.some(({status,decidedAt})=>status!=='withdrawn'&&decidedAt!==null&&decidedAt>last.startedAt)))
      refuse('NOTHING_TO_CONTINUE');
    const request=input.kind==='message'?input.text:null;
    if(!chat)chats.unshift(chat={turns:[],proposals:[],conversation:{id:conversationId,title:titleOf(request!),state:'idle',turnCount:0,createdAt:now(),updatedAt:now()}});
    const turn:AssistantTurn={id:turnId,conversationId,number:chat.turns.length+1,mode,status:'running',request,reply:'',question:false,activities:[],proposalIds:[],problem:null,
      stopRequested:false,startedAt:now(),finishedAt:null};
    const {next}=data,first=next?.[0],recorded=first?.type==='turn'?first:null;
    data.next=null;
    chat.turns.push(turn);
    Object.assign(chat.conversation,{state:'running',turnCount:chat.turns.length,updatedAt:now()});
    // The recording has its own ids. The browser has chosen others.
    void play(chat,turn,recorded?JSON.parse(JSON.stringify(next).replaceAll(recorded.turn.id,turnId).replaceAll(recorded.conversation.id,conversationId)):
      [{type:'text',turnId,delta:OTHER},{type:'done',...stateOf({...chat,conversation:{...chat.conversation,state:'idle'}},{...turn,status:'completed',reply:OTHER,finishedAt:now()})}]);
    return follow(turnId);
  }
  function decide(body:unknown):AssistantDecision{
    const {proposalId,digest,decision}=DecideAssistantProposal.parse(body),{tenantId}=overview,old=decidedOnly.find(({id})=>id===proposalId);
    if(old)return {tenantId,outcome:'already_decided',message:'The conversation of this proposal was deleted.',proposal:old,others:[]};
    const chat=find(chats.find(item=>item.proposals.some(({id})=>id===proposalId))),before=cardsOf(chat),proposal=before.find(({id})=>id===proposalId)!;
    /** With every other card that waited until now, as it is after the decision. */
    const answer=(outcome:AssistantDecision['outcome'],message:string):AssistantDecision=>{
      const cards=structuredClone(cardsOf(chat)),waited=new Set(before.filter(({status})=>status==='waiting').map(({id})=>id));
      return {tenantId,outcome,message,proposal:cards.find(({id})=>id===proposalId)!,others:cards.filter(({id})=>id!==proposalId&&waited.has(id))};
    };
    if(proposal.status!=='waiting')return answer('already_decided','This was decided before. Nothing was done now.');
    if(digest!==proposal.digest)refuse('STALE');
    if(decision==='approve'&&proposal.waitingFor.length)return answer('blocked','Decide on '+proposal.waitingFor.map(first=>'#'+first.number).join(' and ')+' first.');
    if(decision==='approve'&&fault==='checkout-running')return answer('busy','A customer is booking this right now. Nothing was changed. Try again in about ten minutes.');
    const {outcome,message,changes,messages,steps}=find(data.decisions[proposal.number])[decision],at=now();
    chat.proposals=chat.proposals.map(card=>{
      const change=card.status==='waiting'&&changes.find(({number})=>number===card.number);
      return change?{...card,...change,decidedAt:change.decidedAt&&at,receipt:change.receipt&&{...change.receipt,at}}:card;
    });
    data.messages.unshift(...messages.map(item=>({...item,proposalId,createdAt:at})));
    setup.steps=setup.steps.map(step=>steps.find(({key})=>key===step.key)??step);
    return answer(outcome,message);
  }
  function changeNote(body:unknown){
    const change=ChangeAssistantNote.parse(body),at=notes.findIndex(note=>note.id===change.noteId),old=notes[at];
    // Like the server: repeating a request whose answer was lost changes nothing.
    if(change.action==='delete'?old:old?.revision!==change.revision+1||old.title!==change.title||old.body!==change.body){
      if((old?.revision??0)!==change.revision)refuse(old?'STALE':'NOT_FOUND');
      if(old)notes.splice(at,1);
      if(change.action==='save')notes.unshift({id:change.noteId,revision:change.revision+1,title:change.title,body:change.body,source:old?.source??'owner',updatedAt:now()});
    }
    return {tenantId:overview.tenantId,notes};
  }
  function changeConversation(body:unknown){
    const change=ChangeAssistantConversation.parse(body),chat=chats.find(({conversation})=>conversation.id===change.conversationId);
    if(change.action==='rename')find(chat).conversation.title=change.title;
    // Deleting it once more is no mistake.
    else if(chat){
      if(chat.conversation.state==='running')refuse('CONVERSATION_BUSY');
      // What was asked and answered goes. What was decided stays on record.
      const at=now(),problem={code:'NOT_AVAILABLE' as const,message:'The conversation was deleted before this was decided.'};
      decidedOnly.push(...cardsOf(chat).map(card=>({...card,conversationId:null,turnId:null,...(card.status==='waiting'?{status:'withdrawn' as const,decidedAt:at,waitingFor:[],problem}:{})})));
      chats.splice(chats.indexOf(chat),1);
    }
    return {tenantId:overview.tenantId,conversation:change.action==='rename'?chat!.conversation:null};
  }
  function cancelMessage(body:unknown){
    const message=find(data.messages.find(item=>item.id===(body as {messageId:string}).messageId));
    if(message.status==='queued')Object.assign(message,{status:'cancelled',problem:{code:'CANCELLED',message:'You cancelled this message.'}});
    return message;
  }

  function answer(path:string,query:URLSearchParams,body:unknown):unknown{
    const {tenantId}=overview,waiting=()=>all().filter(({status})=>status==='waiting');
    if(body!==undefined){
      const reason=AssistantRefusal.safeParse(fault);
      if(reason.success&&path!=='/stop'&&path!=='/decision')refuse(reason.data);
      switch(path){
        case '/turns':return ask(body);
        case '/stop':{
          const {turnId}=body as {turnId:string},turn=turnOf(turnId);
          if(turn.status==='running'){stopped.add(turnId);turn.stopRequested=true;}
          return {tenantId,...stateOf(chatOf(turn.conversationId),turn)};
        }
        case '/decision':return decide(body);
        case '/arrangement':{
          const {requestId,serviceId,revision,document}=ArrangementQuestion.parse(body),[one,...more]=eligibleArrangements(document);
          return {requestId,serviceId,revision,arrangements:[more.find(({layout})=>layout==='guided')??one],answer:'Sample answer: customers decide one thing after the other.'};
        }
        case '/notes':return changeNote(body);
        case '/conversations':return changeConversation(body);
        case '/outbound-messages':return cancelMessage(body);
        case '/settings':{
          const {idempotencyKey,...settings}=SaveAssistantSettings.parse(body);
          if(settings.revision!==overview.settings.revision)refuse('STALE');
          overview.settings={...settings,revision:settings.revision+1,lastMutationId:idempotencyKey,updatedAt:now()};
          Object.assign(overview,settings.enabled?switchedOn:{status:'disabled',notice:'Your assistant is switched off. You can switch it on in its settings.'});
          return overview.settings;
        }
      }
    }
    switch(path){
      case '':return {...overview,waitingProposals:waiting().length};
      case '/capabilities':return {tenantId,domains:(recordings as unknown as Record<AssistantScenario,RecordedScenario>)['new-business'].domains};
      case '/setup':return setup;
      case '/notes':return {tenantId,notes};
      case '/conversations':{
        const [conversations,nextCursor]=page(chats.map(({conversation})=>conversation),query,row=>row.updatedAt+row.id);
        return {tenantId,conversations,nextCursor};
      }
      case '/conversation':{
        const chat=chatOf(query.get('conversationId')!),before=Number(query.get('before')??Infinity),older=chat.turns.filter(turn=>turn.number<before),turns=older.slice(-ASSISTANT_LIMITS.turnsPerPage);
        return {tenantId,conversation:chat.conversation,turns,hasEarlier:older.length>turns.length,
          proposals:cardsOf(chat).filter(({turnId,status})=>turns.some(({id})=>id===turnId)||before===Infinity&&status==='waiting')};
      }
      case '/turn':{const turn=turnOf(query.get('turnId')!);return {tenantId,...stateOf(chatOf(turn.conversationId),turn)};}
      case '/turn/events':return follow(query.get('turnId')!);
      case '/proposals':{
        const [proposals,nextCursor]=page(query.has('waiting')?waiting():all(),query,row=>row.createdAt+String(row.number).padStart(4,'0')+row.id);
        return {tenantId,proposals,nextCursor};
      }
      case '/proposal':return {tenantId,proposal:find(all().find(({id})=>id===query.get('proposalId')))};
      case '/outbound-messages':{
        const [messages,nextCursor]=page(data.messages.filter(({bookingId})=>!query.has('bookingId')||bookingId===query.get('bookingId')),query,row=>row.createdAt+row.id);
        return {tenantId,messages,nextCursor};
      }
      default:throw new Refused(404,'NOT_FOUND');
    }
  }
  // An answer that is being written when the page opens goes on by itself.
  const running=chats.find(chat=>chat.conversation.state==='running');
  if(running&&data.next){void play(running,running.turns.at(-1)!,data.next);data.next=null;}
  const transport=async(input:string|URL|Request,init?:RequestInit):Promise<Response>=>{
    const url=new URL(String(input)),door=fault&&DOORS[fault];
    await sleep(pace?80:0);
    if(lost&&/\/turns?$/.test(url.pathname)){lost--;throw new TypeError('Failed to fetch');}
    try{
      if(door)throw new Refused(door);
      const result=answer(url.pathname.replace(/^\/api\/assistant/,''),url.searchParams,init?.body?JSON.parse(String(init.body)):undefined);
      return result instanceof Response?result:Response.json({ok:true,data:result});
    }catch(error){
      const {status,reason}=error instanceof Refused?error:new Refused(400);
      return Response.json({ok:false,code:'REFUSED',...(reason?{reason}:{})},{status});
    }
  };
  return createAssistantClient('https://assistant.fixture',transport as typeof fetch,()=>({token:'fixture',generation:0}),()=>undefined,(ms,signal)=>sleep(signal?.aborted?0:pace&&Math.min(ms,1000)));
}
/** The business in the sample data. */
export const FIXTURE_TENANT=(recordings as unknown as Record<string,RecordedScenario>)['new-business']!.overview.tenantId;
