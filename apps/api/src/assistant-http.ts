import type {IncomingMessage,ServerResponse} from 'node:http';
import {z} from 'zod';
import {
  AssistantConversationChanged,AssistantConversations,AssistantDecision,AssistantEvent,AssistantNotes,AssistantOverview,AssistantProposals,AssistantProposalView,
  AssistantSettings,AssistantSetup,AssistantTranscript,AssistantTurnState,CancelOutboundMessage,ChangeAssistantConversation,ChangeAssistantNote,
  DecideAssistantProposal,OutboundMessage,OutboundMessages,SaveAssistantSettings,StartAssistantTurn,StopAssistantTurn,
} from '@lumin/contracts';
import {AssistantRefused} from './assistant-store';
import type {AssistantService} from './assistant-service';
import {postgresV2Strings,Uuid} from './contracts';
import {FlowError} from './repository';

/** Everything under this path has its own limits, so that a chat can never use up what checkout needs. */
export const isAssistantPath=(path:string)=>path==='/api/assistant'||path.startsWith('/api/assistant/');
export const ASSISTANT_RATES=Object.freeze({address:600,actor:90,turns:12});
const KEEP_ALIVE=10000,MAX_BACKLOG=1024*1024;

const id=Uuid,cursor=z.string().min(1).max(100);
const QUERY:Record<string,z.ZodType<Record<string,unknown>>>={
  '/api/assistant':z.strictObject({}),'/api/assistant/setup':z.strictObject({}),'/api/assistant/notes':z.strictObject({}),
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

/**
 * The routes of the assistant. The caller has checked the origin and the
 * sign-in. The tenant comes from the address, never from the body, and every
 * service call checks again that this person owns that business.
 */
export async function handleAssistantRoute(input:{
  req:IncomingMessage;res:ServerResponse;url:URL;actor:string;service:AssistantService;
  body():Promise<unknown>;
  /** Counts one more question of this owner, or refuses. */
  countTurn():void;
}):Promise<void>{
  const {req,res,url,actor,service}=input,path=url.pathname,params=[...url.searchParams.keys()];
  if(new Set(params).size!==params.length)throw new FlowError('INVALID_REQUEST');
  const {tenantId,...query}=Object.fromEntries(url.searchParams) as Record<string,string>,tenant=valid(id,tenantId).toLowerCase();
  // Checked against the contract on the way out as well, so a front end can rely on it.
  const send=(schema:z.ZodType,value:unknown)=>{
    const checked=schema.safeParse(value);
    if(!checked.success)throw new FlowError('INTERNAL_ERROR');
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
      case '/api/assistant/setup':return send(AssistantSetup,await service.setup(actor,tenant));
      case '/api/assistant/notes':return send(AssistantNotes,await service.notes(actor,tenant));
      case '/api/assistant/conversations':return send(AssistantConversations,await service.conversations(actor,tenant,q.cursor??null));
      case '/api/assistant/conversation':return send(AssistantTranscript,await service.conversation(actor,tenant,q.conversationId,q.before??null));
      case '/api/assistant/turn':return send(AssistantTurnState,await service.turn(actor,tenant,q.turnId));
      case '/api/assistant/turn/events':return follow(actor,tenant,q.turnId);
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
      input.countTurn();
      const {turn}=await service.start(actor,tenant,question);
      return follow(actor,tenant,turn.id);
    }
    case '/api/assistant/stop':return send(AssistantTurnState,await service.stop(actor,tenant,(await read(StopAssistantTurn)).turnId));
    case '/api/assistant/decision':return send(AssistantDecision,await service.decide(actor,tenant,await read(DecideAssistantProposal)));
    case '/api/assistant/notes':return send(AssistantNotes,await service.changeNote(actor,tenant,await read(ChangeAssistantNote)));
    case '/api/assistant/outbound-messages':return send(OutboundMessage,await service.cancelMessage(actor,tenant,(await read(CancelOutboundMessage)).messageId));
    default:throw new FlowError('NOT_AVAILABLE');
  }

  /** The answer while it is being written. Closing the connection does not stop it. */
  async function follow(owner:string,business:string,turnId:string):Promise<void>{
    const gone=new AbortController(),leave=()=>gone.abort();
    res.once('close',leave);
    let alive:ReturnType<typeof setInterval>|undefined;
    const write=(event:AssistantEvent)=>{
      if(gone.signal.aborted)return;
      if(!res.headersSent){
        // Nothing is sent before the first event, so a refusal is still an ordinary answer with a status.
        res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no','X-Content-Type-Options':'nosniff'});
        alive=setInterval(()=>{res.write(': alive\n\n');},KEEP_ALIVE);
      }
      res.write('data: '+JSON.stringify(event)+'\n\n');
      // A reader that has stopped reading comes back later. The answer is stored.
      if(res.writableLength>MAX_BACKLOG){leave();res.destroy();}
    };
    try{await service.follow(owner,business,turnId,write,gone.signal);}
    catch(error){
      if(!res.headersSent)throw error;
      // After the first event an error can only end the stream. Without `done` the browser asks again.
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
/** The reason goes next to the code, because "try again later" and "start a new conversation" share a status. */
export const assistantReason=(error:unknown)=>error instanceof AssistantRefused?{reason:error.reason}:{};
