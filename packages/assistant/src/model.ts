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
  /**
   * One question outside a conversation, answered by a JSON object of this shape and nothing else, in at most so many
   * tokens. Every such question is different and short, so nothing of it is kept for the next one.
   */
  answer?:{schema:{[key:string]:Json};tokens:number};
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
  /** Asked before another attempt, because that costs again. Throws when it is not allowed. */
  again():Promise<void>;
}
export interface AssistantModel {
  readonly kind:'claude'|'simulated';
  /** Name of the model, so reasoning is not sent to a different one. */
  readonly version:string;
  reply(request:ModelRequest,listener:ModelListener,signal:AbortSignal):Promise<ModelReply>;
  /** Why no question can be answered at all, in the words for an operator: a key that is not accepted, or a model that cannot be used. Null as long as nothing speaks against it. */
  trouble?():string|null;
  /** Asks the provider about the key and the model, which costs nothing, and keeps the answer. At most once a minute. */
  check?():Promise<void>;
}
/** `busy` is worth trying again soon. `unavailable` needs somebody to look at the configuration or the provider. */
export class ModelProblem extends Error {
  constructor(readonly code:'busy'|'unavailable'){super(code);this.name='ModelProblem';}
}
/** What an operator may see of a problem: never a prompt, an answer or a key. */
export interface ModelEvent {
  event:'assistant_model_failed'|'assistant_model_plain_request'|'assistant_model_checked';
  status:number|null;type:string|null;requestId:string|null;
  /** Of a check: what stands in the way of every question, and when the provider will take the model away. */
  problem?:string|null;retires?:string|null;
}

export const MAX_OUTPUT_TOKENS=16000;
/** Output is five times the price of input, writing the one-hour cache twice, reading it a tenth. */
const units=(input:number,output:number,cacheRead:number,shortWrite:number,longWrite:number)=>
  Math.ceil(input+output*5+cacheRead*0.1+shortWrite*1.25+longWrite*2);
/** The most one request can cost, to reserve it before it is sent. */
export const worstCase=(contextTokens:number,outputTokens=MAX_OUTPUT_TOKENS)=>units(0,outputTokens,0,0,contextTokens);
const ATTEMPTS=3;
/** A provider that asks to wait longer than this is busy. The owner is better off with an answer now and a button to try again. */
const LONGEST_WAIT=8000;

function usageOf(usage:BetaUsage,seconds?:number,most=MAX_OUTPUT_TOKENS):ModelUsage{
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
    const written=Math.min(most,Math.ceil(seconds*150));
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
    // Repeating is done below, where an owner never waits a minute in front of nothing.
    timeout:45000,streamIdleTimeout:60000,maxRetries:0,
  });
  /** Whether this account and model can hand a conversation over to a second model. Assumed until the provider says otherwise. */
  let handOver=true;
  let trouble:string|null=null,checked=-Infinity;
  /** Answers that every other question would get as well, until somebody changes the settings. */
  const troubleOf=(error:unknown)=>error instanceof APIError?({401:'The provider does not accept ANTHROPIC_API_KEY.',402:'The account at the provider has a problem with its payment.',
    403:'The provider does not let this key use the model.',404:'This account has no model with the name in BOOKING_LUMIN_ASSISTANT_MODEL.'} as Record<number,string>)[error.status??0]??null:null;
  const report=options.report??(()=>{});
  const wait=options.wait??((ms,signal)=>new Promise<void>((resolve,reject)=>{
    const timer=setTimeout(resolve,ms);
    signal.addEventListener('abort',()=>{clearTimeout(timer);reject(signal.reason);},{once:true});
  }));

  function body(request:ModelRequest,plain:boolean):MessageCreateParamsBase{
    const {answer}=request;
    // Kept for an hour: the first part is the same for every business, and owners read proposals for longer than five minutes.
    const kept=answer?{}:{cache_control:{type:'ephemeral' as const,ttl:'1h' as const}};
    return {
      model:options.model,max_tokens:answer?.tokens??MAX_OUTPUT_TOKENS,
      system:[{type:'text',text:request.system,...kept}],
      ...(answer?{}:{tools:request.tools.map(tool=>({name:tool.name,description:tool.description,eager_input_streaming:true,input_schema:tool.schema}))}),
      messages:echo(request.messages,plain) as unknown as MessageCreateParamsBase['messages'],
      ...kept,
      thinking:{type:'adaptive'},output_config:answer?{effort:'low',format:{type:'json_schema',schema:answer.schema}}:{effort:'medium'},metadata:{user_id:request.label},
      ...(request.final?{tool_choice:{type:'none' as const}}:{}),
      // When a safety check stops the model by mistake, the provider asks another one.
      ...(plain||!handOver?{}:{betas:['server-side-fallback-2026-07-01'],fallbacks:'default' as const}),
    };
  }

  async function once(request:ModelRequest,plain:boolean,listener:ModelListener,signal:AbortSignal){
    const stream=client.beta.messages.stream(body(request,plain),{signal}),inputs=new Map<number,string>();
    let usage:BetaUsage|undefined,started=0;
    stream.on('streamEvent',(event,snapshot)=>{
      if(!usage)started=Date.now();
      usage=snapshot.usage;
      // When a second model takes over, no call of the first one is ever run, and the place of what it had begun may be used again.
      if(event.type==='content_block_start'&&event.content_block.type==='fallback')inputs.clear();
      if(event.type==='content_block_start'||event.type==='content_block_stop'&&event.incomplete)inputs.delete(event.index);
      if(event.type==='content_block_start')listener.block(event.content_block.type);
      else if(event.type==='content_block_delta'){
        if(event.delta.type==='text_delta'&&event.delta.text)listener.text(event.delta.text);
        else if(event.delta.type==='input_json_delta')inputs.set(event.index,(inputs.get(event.index)??'')+event.delta.partial_json);
      }
    });
    try{
      const message=await stream.finalMessage(),stop=stopOf(message);
      // The SDK repairs broken-off tool input without saying so. A tool must never run with half of
      // what the model meant, or with what belongs to another call, so it is read strictly here.
      if(stop==='tools')for(const [index,written] of inputs)if(written&&JSON.stringify((message.content[index] as {input?:unknown}|undefined)?.input)!==JSON.stringify(JSON.parse(written)))
        throw new Error('UNUSABLE_REPLY');
      if(stop)return {message,stop};
      throw new Error('UNUSABLE_REPLY');
    }catch(error){
      if(usage)listener.spent(usageOf(usage,(Date.now()-started)/1000,request.answer?.tokens));
      throw error;
    }
  }

  const failure=(error:unknown):ModelEvent=>({event:'assistant_model_failed',
    status:error instanceof APIError?error.status??null:null,
    type:error instanceof APIError?error.type??error.constructor.name:'unusable_reply',
    requestId:error instanceof APIError?error.requestID??null:null});
  /** How long to wait before the same request makes sense again, or null when it does not. */
  function patience(problem:unknown,attempt:number):number|null{
    const usual=500*2**attempt;
    // A reply that cannot be used, a stream that broke off, or no connection.
    if(!(problem instanceof APIError)||problem.status===undefined||problem.status===200)return usual;
    const {status,headers}=problem;
    if(status<500&&![408,409,429].includes(status)||headers?.get('x-should-retry')==='false')return null;
    const asked=Number(headers?.get('retry-after-ms'))||Number(headers?.get('retry-after'))*1000||0;
    return asked>LONGEST_WAIT?null:Math.max(asked,usual);
  }
  const isBusy=(problem:unknown)=>problem instanceof APIError&&
    ([408,429,529].includes(problem.status??0)||['overloaded_error','rate_limit_error','timeout_error'].includes(problem.type??''));

  return {
    kind:'claude',version:options.model,trouble:()=>trouble,
    async check(){
      if(Date.now()-checked<60000)return;
      checked=Date.now();
      try{
        const {capabilities:can,max_tokens:most,lifecycle,retires_at}=await client.models.retrieve(options.model,{},{timeout:10000});
        // Only a clear no counts. What the provider does not say is found out by the first question.
        const lacks=Object.entries({'thinking that adapts itself':can?.thinking.types.adaptive.supported,'a low and a medium effort':can?.effort.low.supported&&can.effort.medium.supported,
          'answers of a given shape':can?.structured_outputs.supported,'pictures':can?.image_input.supported,'long answers':most===null||most>=MAX_OUTPUT_TOKENS}).flatMap(([what,has])=>has===false?[what]:[]);
        trouble=lifecycle==='retired'?'The provider has taken the model away.':lacks.length?'The model lacks what the assistant needs: '+lacks.join(', ')+'.':null;
        report({event:'assistant_model_checked',status:200,type:null,requestId:null,problem:trouble,retires:retires_at});
      }catch(error){
        // A provider that is away for a moment says nothing about the key.
        trouble=troubleOf(error)??trouble;
        report({...failure(error),event:'assistant_model_checked',problem:trouble});
      }
    },
    async reply(request,listener,signal){
      let plain=false,refused:unknown,problem:unknown,heard=false;
      const heeded:ModelListener={...listener,block:type=>{heard=true;listener.block(type);}};
      try{
        for(let attempt=1;;attempt++){
          try{
            const {message,stop}=await once(request,plain,heeded,signal),{usage}=message;
            trouble=null;
            if(refused!==undefined)report({...failure(refused),event:'assistant_model_plain_request'});
            return {
              content:JSON.parse(JSON.stringify(message.content)) as Block[],stop,usage:usageOf(usage),
              contextTokens:usage.input_tokens+(usage.cache_read_input_tokens??0)+(usage.cache_creation_input_tokens??0)+usage.output_tokens,
            };
          }catch(error){
            if(signal.aborted||error instanceof APIUserAbortError)throw signal.reason??new ModelProblem('unavailable');
            problem=error;heard=false;
          }
          listener.restart();
          if(problem instanceof APIError&&problem.status===400&&!plain){
            // Perhaps this account has no hand-over to another model, or a stored block is no longer
            // accepted. Ask once more without anything optional. Only a hand-over that is not
            // offered is remembered: one conversation's trouble must not change how others are answered.
            if(/fallback/i.test(problem.message))handOver=false;
            plain=true;refused=problem;attempt--;
          }else{
            const rest=attempt<ATTEMPTS?patience(problem,attempt):null;
            if(rest===null){
              trouble=troubleOf(problem)??trouble;
              report(failure(problem));
              throw new ModelProblem(isBusy(problem)?'busy':'unavailable');
            }
            await wait(rest,signal);
          }
          await listener.again();
        }
      }catch(error){
        // The time of the answer ran out while the provider said nothing. Somebody should know.
        if(signal.aborted&&signal.reason==='time_limit'&&!heard)
          report(problem===undefined?{event:'assistant_model_failed',status:null,type:'no_answer_in_time',requestId:null}:failure(problem));
        throw error;
      }
    },
  };
}
