import {createHash} from 'node:crypto';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {z} from 'zod';
import {
  AssistantCapabilities,AssistantConversationChanged,AssistantConversations,AssistantDecision,AssistantEvent,AssistantNotes,AssistantOverview,AssistantProposals,AssistantProposalView,
  AssistantSettings,AssistantSetup,AssistantTranscript,AssistantTurnState,CancelOutboundMessage,ChangeAssistantConversation,ChangeAssistantNote,
  DecideAssistantProposal,OutboundMessage,OutboundMessages,SaveAssistantSettings,StartAssistantTurn,StopAssistantTurn,
} from '@lumin/contracts';
import {ArrangementAnswer,ArrangementQuestion} from '@lumin/workflow';
import {AssistantRefused} from './assistant-refusal';
import type {AssistantService} from './assistant-service';
import {postgresV2Strings,Uuid} from './contracts';
import {FlowError} from './repository';

/** Everything under this path has its own limits, so that a chat can never use up what checkout needs. */
export const isAssistantPath=(path:string)=>path==='/api/assistant'||path.startsWith('/api/assistant/');
export const ASSISTANT_RATES=Object.freeze({address:600,actor:90,turns:12,streams:12});
const KEEP_ALIVE=10000,STALLED=60000,MAX_BACKLOG=1024*1024;
/** Live connections that are open now, for each owner. */
const streams=new Map<string,number>();

const id=Uuid,cursor=z.string().min(1).max(100);
const QUERY:Record<string,z.ZodType<Record<string,unknown>>>={
  '/api/assistant':z.strictObject({}),'/api/assistant/capabilities':z.strictObject({}),'/api/assistant/setup':z.strictObject({}),'/api/assistant/notes':z.strictObject({}),
  '/api/assistant/conversations':z.strictObject({cursor:cursor.optional()}),
  '/api/assistant/conversation':z.strictObject({conversationId:id,before:z.coerce.number().int().min(1).max(1000000).optional()}),
  '/api/assistant/turn':z.strictObject({turnId:id}),'/api/assistant/turn/events':z.strictObject({turnId:id}),
  '/api/assistant/proposals':z.strictObject({waiting:z.enum(['1']).optional(),cursor:cursor.optional()}),
  '/api/assistant/proposal':z.strictObject({proposalId:id}),
  '/api/assistant/outbound-messages':z.strictObject({bookingId:id.optional(),cursor:cursor.optional()}),
};
const valid=<T>(schema:{safeParse(value:unknown):{success:true;data:T}|{success:false}},value:unknown):T=>{
  const parsed=schema.safeParse(value);
  if(!parsed.success)throw new FlowError('INVALID_REQUEST');
  return parsed.data;
};

export interface AssistantRoute {
  req:IncomingMessage;res:ServerResponse;url:URL;actor:string;service:AssistantService;
  body():Promise<unknown>;
  /** Counts one more question of this owner, or refuses. */
  countTurn():void;
}
const isRefusal=(error:unknown)=>error instanceof FlowError&&error.code!=='INTERNAL_ERROR';
/** Answers a request. What is nobody's mistake gets a line in the log, because the browser only hears that something went wrong. */
export async function handleAssistantRoute(input:AssistantRoute):Promise<void>{
  try{await answer(input);}
  catch(error){
    if(isRefusal(error))throw error;
    input.service.failed(input.url.pathname,error);
    throw new FlowError('INTERNAL_ERROR');
  }
}
/**
 * The routes of the assistant. The caller has checked the origin and the
 * sign-in. The tenant comes from the address, never from the body, and every
 * service call checks again that this person owns that business.
 */
async function answer(input:AssistantRoute):Promise<void>{
  const {req,res,url,actor,service}=input,path=url.pathname,params=[...url.searchParams.keys()];
  // What a reader does not fetch stays in memory. One that takes nothing for a minute is gone.
  res.setTimeout(STALLED);
  if(new Set(params).size!==params.length)throw new FlowError('INVALID_REQUEST');
  const {tenantId,...query}=Object.fromEntries(url.searchParams) as Record<string,string>,tenant=valid(id,tenantId).toLowerCase();
  // Checked against the contract on the way out as well, so a front end can rely on it.
  const send=(schema:z.ZodType,value:unknown)=>{
    const checked=schema.safeParse(value);
    if(!checked.success)throw checked.error;
    const {data}=checked;
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    res.end(JSON.stringify({ok:true,data}));
  };
  const read=async<T>(schema:z.ZodType<T>):Promise<T>=>{
    if(Object.keys(query).length)throw new FlowError('INVALID_REQUEST');
    const value=await input.body();
    if(!postgresV2Strings(value))throw new FlowError('INVALID_REQUEST');
    return valid(schema,value);
  };

  if(req.method==='GET'){
    const shape=QUERY[path];
    if(!shape)throw new FlowError('NOT_AVAILABLE');
    const q=valid(shape,query) as Record<string,any>;
    switch(path){
      case '/api/assistant':return send(AssistantOverview,await service.overview(actor,tenant));
      case '/api/assistant/capabilities':return send(AssistantCapabilities,await service.capabilities(actor,tenant));
      case '/api/assistant/setup':return send(AssistantSetup,await service.setup(actor,tenant));
      case '/api/assistant/notes':return send(AssistantNotes,await service.notes(actor,tenant));
      case '/api/assistant/conversations':return send(AssistantConversations,await service.conversations(actor,tenant,q.cursor??null));
      case '/api/assistant/conversation':return send(AssistantTranscript,await service.conversation(actor,tenant,q.conversationId,q.before??null));
      case '/api/assistant/turn':return send(AssistantTurnState,await service.turn(actor,tenant,q.turnId));
      case '/api/assistant/turn/events':openStream();return follow(actor,tenant,q.turnId);
      case '/api/assistant/proposals':return send(AssistantProposals,await service.proposals(actor,tenant,{waiting:q.waiting==='1',cursor:q.cursor??null}));
      case '/api/assistant/proposal':return send(AssistantProposalView,await service.proposal(actor,tenant,q.proposalId));
      default:return send(OutboundMessages,await service.messages(actor,tenant,{bookingId:q.bookingId,cursor:q.cursor??null}));
    }
  }
  if(req.method!=='POST')throw new FlowError('INVALID_REQUEST');
  switch(path){
    case '/api/assistant/settings':return send(AssistantSettings,await service.saveSettings(actor,tenant,await read(SaveAssistantSettings)));
    case '/api/assistant/conversations':return send(AssistantConversationChanged,await service.changeConversation(actor,tenant,await read(ChangeAssistantConversation)));
    case '/api/assistant/turns':{
      const question=await read(StartAssistantTurn);
      input.countTurn();openStream();
      const {turn}=await service.start(actor,tenant,question);
      return follow(actor,tenant,turn.id);
    }
    case '/api/assistant/arrangement':{
      const question=await read(ArrangementQuestion),gone=new AbortController();
      input.countTurn();
      if(res.destroyed)gone.abort();
      res.once('close',()=>gone.abort());
      return send(ArrangementAnswer,await service.arrange(actor,tenant,question,gone.signal));
    }
    case '/api/assistant/stop':return send(AssistantTurnState,await service.stop(actor,tenant,(await read(StopAssistantTurn)).turnId));
    case '/api/assistant/decision':return send(AssistantDecision,await service.decide(actor,tenant,await read(DecideAssistantProposal)));
    case '/api/assistant/notes':return send(AssistantNotes,await service.changeNote(actor,tenant,await read(ChangeAssistantNote)));
    case '/api/assistant/outbound-messages':return send(OutboundMessage,await service.cancelMessage(actor,tenant,(await read(CancelOutboundMessage)).messageId));
    default:throw new FlowError('NOT_AVAILABLE');
  }

  /** Counts one more live connection of this owner until it is closed, or refuses. Asked before a question is stored. */
  function openStream():void{
    // Somebody who left while the sign-in was checked is gone already, and would never give the place back.
    if(res.destroyed)throw new FlowError('INVALID_REQUEST');
    const open=streams.get(actor)??0;
    if(open>=ASSISTANT_RATES.streams)throw new AssistantRefused('TOO_FAST');
    streams.set(actor,open+1);
    res.once('close',()=>{const left=streams.get(actor)!-1;if(left)streams.set(actor,left);else streams.delete(actor);});
  }
  /** The answer while it is being written. Closing the connection does not stop it. */
  async function follow(owner:string,business:string,turnId:string):Promise<void>{
    const gone=new AbortController(),leave=()=>gone.abort();
    if(res.destroyed)leave();
    res.once('close',leave);
    let alive:ReturnType<typeof setInterval>|undefined,first=0;
    const write=(event:AssistantEvent)=>{
      if(gone.signal.aborted)return;
      // A reader that has stopped reading comes back later, the answer is stored. The first event brings everything so far and the
      // last one everything again, however large that is.
      if(event.type!=='done'&&res.writableLength>first+MAX_BACKLOG){leave();res.destroy();return;}
      if(!res.headersSent){
        // Nothing is sent before the first event, so a refusal is still an ordinary answer with a status.
        res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no','X-Content-Type-Options':'nosniff'});
        alive=setInterval(()=>{res.write(': alive\n\n');},KEEP_ALIVE);
      }
      const line='data: '+JSON.stringify(event)+'\n\n';
      first||=line.length;
      res.write(line);
    };
    try{await service.follow(owner,business,turnId,write,gone.signal);}
    catch(error){
      if(!res.headersSent)throw error;
      // After the first event an error can only end the stream. Without `done` the browser asks again.
      if(!isRefusal(error))service.failed(path,error);
    }finally{clearInterval(alive);}
    res.end();
  }
}
/** At most `limit` in a minute for one key. */
export function counter(limit:number,now:()=>number){
  const seen=new Map<string,{start:number;count:number}>();
  return (key:string):void=>{
    const instant=now();
    if(seen.size>5000)for(const [old,{start}] of seen)if(instant-start>=60000)seen.delete(old);
    let entry=seen.get(key);
    if(!entry||instant-entry.start>=60000)seen.set(key,entry={start:instant,count:0});
    if(++entry.count>limit)throw new AssistantRefused('TOO_FAST');
  };
}
/**
 * Behind the proxy everybody comes from the same address. What has to be limited there is asking the sign-in service about
 * tokens it has not accepted yet. An owner whose sign-in was accepted in the last hour has a count of their own, so a
 * stranger can never lock out the owners who are at work.
 */
export function signInLimit(now:()=>number){
  const strangers=counter(ASSISTANT_RATES.address,now),own=counter(ASSISTANT_RATES.actor,now),accepted=new Map<string,number>();
  const digest=(authorization='')=>createHash('sha256').update(authorization).digest('base64');
  return {
    count(address:string,authorization?:string):void{
      const key=digest(authorization);
      if((accepted.get(key)??0)>now())own(key);else strangers(address);
    },
    accept(authorization?:string):void{
      const instant=now();
      if(accepted.size>5000)for(const [old,until] of accepted)if(until<=instant)accepted.delete(old);
      accepted.set(digest(authorization),instant+3600000);
    },
  };
}
/** The reason goes next to the code, because "try again later" and "start a new conversation" share a status. */
export const assistantReason=(error:unknown)=>error instanceof AssistantRefused?{reason:error.reason}:{};
