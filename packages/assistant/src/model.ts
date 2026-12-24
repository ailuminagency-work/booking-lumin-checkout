import Anthropic,{APIError,APIUserAbortError} from '@anthropic-ai/sdk';
import type {BetaMessage,BetaUsage,MessageCreateParamsBase} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import {echo,type Block,type StoredMessage} from './history';
import type {Json} from './types';

/** A tool as the model sees it. The schema is one object without alternatives at the top. */
export interface ModelTool {name:string;description:string;schema:{type:'object'}&{[key:string]:Json}}
export interface ModelRequest {
  /** Both must be the same for every request of a deployment, or nothing is cached. */
  system:string;tools:readonly ModelTool[];
  messages:readonly StoredMessage[];
  /** Random label of the business for the provider's abuse checks. Never a name or an email address. */
  label:string;
  /** The answer has to come now, without another tool. */
  final?:boolean;
}
export interface ModelUsage {
  input:number;output:number;cacheRead:number;cacheWrite:number;
  /** Everything above as one number that follows cost, in input tokens. */
  units:number;
}
/** `declined`: a safety refusal, nothing in it may be used. `full`: the conversation no longer fits. */
export type ModelStop='done'|'tools'|'cut_short'|'paused'|'declined'|'full';
export interface ModelReply {
  content:Block[];stop:ModelStop;usage:ModelUsage;
  /** Size of the conversation including this reply. */
  contextTokens:number;
}
export interface ModelListener {
  block(type:string):void;
  text(delta:string):void;
  /** The attempt failed half way and starts again. Forget its text. */
  restart():void;
  /** What an attempt without a usable reply has cost. */
  spent(usage:ModelUsage):void;
}
export interface AssistantModel {
  readonly kind:'claude'|'simulated';
  /** Name of the model, so reasoning is not sent to a different one. */
  readonly version:string;
  reply(request:ModelRequest,listener:ModelListener,signal:AbortSignal):Promise<ModelReply>;
}
/** `busy` is worth trying again soon. `unavailable` needs somebody to look at the configuration or the provider. */
export class ModelProblem extends Error {
  constructor(readonly code:'busy'|'unavailable'){super(code);this.name='ModelProblem';}
}
/** What an operator may see of a problem: never a prompt, an answer or a key. */
export interface ModelEvent {
  event:'assistant_model_failed'|'assistant_model_plain_request';
  status:number|null;type:string|null;requestId:string|null;
}

export const MAX_OUTPUT_TOKENS=16000;
/** Output is five times the price of input, writing the one-hour cache twice, reading it a tenth. */
const units=(input:number,output:number,cacheRead:number,shortWrite:number,longWrite:number)=>
  Math.ceil(input+output*5+cacheRead*0.1+shortWrite*1.25+longWrite*2);
/** The most one request can cost, to reserve it before it is sent. */
export const worstCase=(contextTokens:number)=>units(0,MAX_OUTPUT_TOKENS,0,0,contextTokens);
const ATTEMPTS=3;

function usageOf(usage:BetaUsage,seconds?:number):ModelUsage{
  // After a hand-over the total covers only the last model, so every step is counted.
  const steps=usage.iterations?.length?usage.iterations:[usage];
  const total={input:0,output:0,cacheRead:0,cacheWrite:0,units:0};
  for(const step of steps){
    const read=step.cache_read_input_tokens??0,write=step.cache_creation_input_tokens??0;
    const long=Math.min(write,step.cache_creation?.ephemeral_1h_input_tokens??0);
    total.input+=step.input_tokens;total.output+=step.output_tokens;total.cacheRead+=read;total.cacheWrite+=write;
    total.units+=units(step.input_tokens,step.output_tokens,read,write-long,long);
  }
  if(seconds!==undefined){
    // The provider reports output only at the end. A stopped answer is counted by time, faster than any model writes.
    const written=Math.min(MAX_OUTPUT_TOKENS,Math.ceil(seconds*150));
    if(written>total.output){total.units+=(written-total.output)*5;total.output=written;}
  }
  return total;
}

function stopOf(message:BetaMessage):ModelStop|null{
  switch(message.stop_reason){
    case 'end_turn':case 'stop_sequence':return 'done';
    case 'tool_use':return 'tools';
    case 'max_tokens':return 'cut_short';
    case 'pause_turn':return 'paused';
    case 'refusal':return 'declined';
    case 'model_context_window_exceeded':return 'full';
    // The reply cannot be used, but the same request can succeed.
    default:return null;
  }
}

export function createClaudeModel(options:{
  apiKey:string;model:string;baseURL?:string;fetch?:typeof fetch;report?:(event:ModelEvent)=>void;
  wait?:(ms:number,signal:AbortSignal)=>Promise<void>;
}):AssistantModel{
  const client=new Anthropic({
    apiKey:options.apiKey,authToken:null,baseURL:options.baseURL??'https://api.anthropic.com',
    ...(options.fetch?{fetch:options.fetch}:{}),
    // Prompts and answers hold business data. They must never reach a log or a trace.
    logLevel:'off',openTelemetry:false,
    timeout:120000,streamIdleTimeout:90000,maxRetries:2,
  });
  const report=options.report??(()=>{});
  const wait=options.wait??((ms,signal)=>new Promise<void>((resolve,reject)=>{
    const timer=setTimeout(resolve,ms);
    signal.addEventListener('abort',()=>{clearTimeout(timer);reject(signal.reason);},{once:true});
  }));

  function body(request:ModelRequest,plain:boolean):MessageCreateParamsBase{
    return {
      model:options.model,max_tokens:MAX_OUTPUT_TOKENS,
      // Kept for an hour: the first part is the same for every business, and owners read proposals for longer than five minutes.
      system:[{type:'text',text:request.system,cache_control:{type:'ephemeral',ttl:'1h'}}],
      tools:request.tools.map(tool=>({name:tool.name,description:tool.description,eager_input_streaming:true,input_schema:tool.schema})),
      messages:echo(request.messages,plain) as unknown as MessageCreateParamsBase['messages'],
      cache_control:{type:'ephemeral',ttl:'1h'},
      thinking:{type:'adaptive'},output_config:{effort:'medium'},metadata:{user_id:request.label},
      ...(request.final?{tool_choice:{type:'none' as const}}:{}),
      // When a safety check stops the model by mistake, the provider asks another one.
      ...(plain?{}:{betas:['server-side-fallback-2026-07-01'],fallbacks:'default' as const}),
    };
  }

  async function once(request:ModelRequest,plain:boolean,listener:ModelListener,signal:AbortSignal){
    const stream=client.beta.messages.stream(body(request,plain),{signal}),inputs=new Map<number,string>();
    let usage:BetaUsage|undefined,started=0;
    stream.on('streamEvent',(event,snapshot)=>{
      if(!usage)started=Date.now();
      usage=snapshot.usage;
      if(event.type==='content_block_start')listener.block(event.content_block.type);
      else if(event.type==='content_block_delta'){
        if(event.delta.type==='text_delta'&&event.delta.text)listener.text(event.delta.text);
        else if(event.delta.type==='input_json_delta')inputs.set(event.index,(inputs.get(event.index)??'')+event.delta.partial_json);
      }
    });
    try{
      const message=await stream.finalMessage(),stop=stopOf(message);
      // The SDK repairs broken-off tool input without saying so. A tool must
      // never run with half of what the model meant, so it is read strictly here.
      if(stop==='tools')for(const written of inputs.values())if(written)JSON.parse(written);
      if(stop)return {message,stop};
      throw new Error('UNUSABLE_REPLY');
    }catch(error){
      if(usage)listener.spent(usageOf(usage,(Date.now()-started)/1000));
      throw error;
    }
  }

  const failure=(error:unknown):ModelEvent=>({event:'assistant_model_failed',
    status:error instanceof APIError?error.status??null:null,
    type:error instanceof APIError?error.type:'unusable_reply',
    requestId:error instanceof APIError?error.requestID??null:null});

  return {
    kind:'claude',version:options.model,
    async reply(request,listener,signal){
      let plain=false,refused:unknown;
      for(let attempt=1;;attempt++){
        let problem:unknown;
        try{
          const {message,stop}=await once(request,plain,listener,signal),{usage}=message;
          if(refused!==undefined)report({...failure(refused),event:'assistant_model_plain_request'});
          return {
            content:JSON.parse(JSON.stringify(message.content)) as Block[],stop,usage:usageOf(usage),
            contextTokens:usage.input_tokens+(usage.cache_read_input_tokens??0)+(usage.cache_creation_input_tokens??0)+usage.output_tokens,
          };
        }catch(error){problem=error;}
        if(signal.aborted||problem instanceof APIUserAbortError)throw signal.reason??new ModelProblem('unavailable');
        listener.restart();
        const status=problem instanceof APIError?problem.status:undefined;
        if(status===400&&!plain){
          // Perhaps this account has no hand-over to another model, or a stored block is no longer
          // accepted. Ask once more without anything optional. Only for this request: one
          // conversation's trouble must not change how the others are answered.
          plain=true;refused=problem;attempt--;
          continue;
        }
        const busy=status===429||status===529||
          problem instanceof APIError&&['overloaded_error','rate_limit_error','timeout_error'].includes(problem.type??'');
        // Only for a stream that broke off or an unusable reply. The SDK has already
        // repeated requests that were refused before they started.
        if(attempt>=ATTEMPTS||status!==undefined&&status!==200){
          report(failure(problem));
          throw new ModelProblem(busy?'busy':'unavailable');
        }
        await wait(500*2**attempt,signal);
      }
    },
  };
}
