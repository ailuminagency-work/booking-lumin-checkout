import {createHash} from 'node:crypto';
import {MAX_OUTPUT_TOKENS} from '../model';
import type {Block,StoredMessage} from '../history';
import type {Json} from '../types';

/**
 * The AI provider as its documentation describes it, for tests at the edge of the network: the real client sends a real
 * request, whatever the provider would refuse is refused here in the same way, and the answer comes back as a stream.
 * Nothing leaves the process, and it is no evidence about what a real model would say.
 *
 * Every piece of reasoning is signed with everything that stood before it. When it is sent again after other words, it
 * is refused, because a real provider does that too and an owner would then wait for a second request each time.
 */
type Fields={[key:string]:any};
export interface ProviderRequest {system:{text:string}[];messages:StoredMessage[];tools?:{name:string}[];output_config:Fields}
export interface ProviderAnswer {content:Block[];stop?:string;/** Without it the answer begins with a piece of reasoning, as it nearly always does. */thinks?:false}
export interface StrictProvider {
  fetch:typeof globalThis.fetch;
  /** Why requests were refused. A test that expects none looks here, because the client tries once more without its reasoning. */
  refusals:string[];
  /** Everything that was asked, as it was sent. */
  requests:ProviderRequest[];
}

const TOP=['model','max_tokens','messages','system','tools','tool_choice','thinking','output_config','metadata','stream','cache_control','fallbacks'];
/** What a schema for a whole answer may use. A tool may also have limits for numbers, texts and lists. */
const SCHEMA=['type','properties','required','additionalProperties','items','enum','const','anyOf','allOf','description','title','format','default','$ref','$defs','$schema'],
  LIMITS=['minimum','maximum','exclusiveMinimum','exclusiveMaximum','multipleOf','minLength','maxLength','pattern','minItems','maxItems','uniqueItems','propertyNames'];
const REASONING=['thinking','redacted_thinking'];
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const bare=({cache_control:_,...block}:Fields)=>block;

function schemaProblem(schema:Fields,known:readonly string[],whole:boolean):string|null{
  if(!schema||typeof schema!=='object')return null;
  for(const [key,value] of Object.entries(schema)){
    if(!known.includes(key))return 'The keyword '+key+' is not supported.';
    const inside=key==='properties'||key==='$defs'?Object.values(value as Fields):key==='items'?[value]:key==='anyOf'||key==='allOf'?value as Fields[]:[];
    for(const item of inside){const found=schemaProblem(item as Fields,known,whole);if(found)return found;}
  }
  return whole&&schema.type==='object'&&schema.additionalProperties!==false?'additionalProperties has to be false.':null;
}

/** `answer` may also give a whole response, such as an overloaded provider. */
export function strictProvider(answer:(request:ProviderRequest)=>ProviderAnswer|Response|Promise<ProviderAnswer|Response>):StrictProvider{
  const refusals:string[]=[],requests:ProviderRequest[]=[];
  /** What each signature was given for. */
  const signed=new Map<string,{before:string;previous:string|null;block:string}>();
  let count=0;

  /** Everything before a place in the conversation, without the reasoning in it. */
  const start=(body:Fields)=>hash([body.system.map(bare),[...(body.tools??[])].map(bare).sort((a:Fields,b:Fields)=>a.name<b.name?-1:1)]);
  function reasoningProblem(body:Fields):string|null{
    let before=start(body),previous:string|null=null,first=true;
    for(const [index,{role,content}] of (body.messages as StoredMessage[]).entries())for(const [at,block] of content.entries()){
      if(!REASONING.includes(block.type)){before=hash([before,role,bare(block)]);continue;}
      const place='messages.'+index+'.content.'+at,known=signed.get(String(block.signature));
      if(role!=='assistant'||!known||known.block!==JSON.stringify(block))return place+': Invalid `signature` in `thinking` block.';
      // From the front of a conversation reasoning may be missing, from the middle never.
      if(known.before!==before||!first&&known.previous!==previous)return place+': Invalid `signature` in `thinking` block. The block is bound to a different conversation.';
      previous=String(block.signature);first=false;
    }
    return null;
  }
  function messageProblem(messages:readonly StoredMessage[]):string|null{
    if(!messages.length||messages[0]!.role!=='user')return 'messages.0: the first message has to come from the user.';
    if(messages.at(-1)!.role==='assistant')return 'This model does not support a prefilled answer. The last message has to come from the user.';
    for(const [index,{role,content}] of messages.entries()){
      const place='messages.'+index,before=messages[index-1],after=messages[index+1];
      if(!Array.isArray(content)||!content.length)return place+': all messages must have non-empty content.';
      for(const block of content){
        const {type}=block,allowed=role==='system'?['text']:role==='user'?['text','image','tool_result']:['text','thinking','redacted_thinking','tool_use','fallback'];
        if(!allowed.includes(type))return place+': '+type+' is not allowed for '+role+'.';
        if(type==='text'&&!String(block.text??'').trim())return place+': text content blocks must contain non-whitespace text.';
        if(type==='text'&&role==='user'&&Array.isArray(block.citations)&&block.citations.length)return place+': citations are not allowed here.';
        if(type==='image'){
          const {type:kind,media_type,data}=block.source as Fields;
          if(kind!=='base64'||!['image/jpeg','image/png','image/gif','image/webp'].includes(media_type)||!data||String(data).length>5*2**20*4/3)return place+': this image is not supported.';
        }
      }
      if(role==='system'&&(before?.role!=='user'||after&&after.role!=='assistant'))return place+': a system message has to follow the user and stand before the assistant.';
      // What a model that handed over had begun does not count.
      const calls=role!=='assistant'?[]:content.slice(content.map(block=>block.type).lastIndexOf('fallback')+1).filter(block=>block.type==='tool_use').map(block=>String(block.id));
      if(role==='assistant'&&content.some((block,at)=>block.type==='tool_use'&&at<content.map(item=>item.type).lastIndexOf('fallback')))return place+': a call from before the hand-over was sent again.';
      if(new Set(calls).size!==calls.length)return place+': tool_use ids must be unique.';
      const results=(after?.content??[]).filter(block=>block.type==='tool_result').map(block=>String(block.tool_use_id));
      if(calls.length&&(after?.role!=='user'||calls.some(id=>!results.includes(id))))return place+': tool_use ids were found without tool_result blocks immediately after.';
      if(role==='user'){
        const mine=content.filter(block=>block.type==='tool_result').map(block=>String(block.tool_use_id)),open=(before?.role==='assistant'?before.content:[]).flatMap(block=>block.type==='tool_use'?[String(block.id)]:[]);
        if(mine.some(id=>!open.includes(id))||new Set(mine).size!==mine.length)return place+': unexpected tool_use_id found in tool_result blocks.';
        if(content.slice(0,mine.length).some(block=>block.type!=='tool_result'))return place+': tool_result blocks have to come first.';
      }
    }
    return null;
  }
  function problemOf(body:Fields,headers:Headers):string|null{
    const extra=Object.keys(body).find(key=>!TOP.includes(key)),betas=headers.get('anthropic-beta')?.split(',')??[],{format}=body.output_config??{};
    if(extra)return extra+': Extra inputs are not permitted.';
    if(!body.model||!Number.isInteger(body.max_tokens)||body.max_tokens<1||body.max_tokens>128000)return 'max_tokens: the value is not allowed.';
    if(betas.some(beta=>beta!=='server-side-fallback-2026-07-01'))return 'Unexpected value(s) for the `anthropic-beta` header.';
    if(body.fallbacks!==undefined&&(body.fallbacks!=='default'||!betas.length))return 'fallbacks: Extra inputs are not permitted.';
    if(body.thinking?.type!=='adaptive'||!['low','medium','high','xhigh','max'].includes(body.output_config?.effort))return 'thinking: only adaptive thinking is supported.';
    if(body.tool_choice&&!['auto','none'].includes(body.tool_choice.type))return 'tool_choice: type "tool" and "any" are not supported for this model.';
    if(!Array.isArray(body.system)||body.system.some((block:Fields)=>block.type!=='text'||!block.text?.trim()))return 'system: the text is missing.';
    if(typeof body.metadata?.user_id!=='string'||body.metadata.user_id.length>256||/@/.test(body.metadata.user_id))return 'metadata.user_id: not a label.';
    if([body,...body.system,...body.tools??[],...body.messages.flatMap((message:StoredMessage)=>message.content)].filter(item=>item.cache_control).length>4)return 'A maximum of 4 blocks with cache_control may be provided.';
    const names=(body.tools??[]).map((tool:Fields)=>tool.name);
    if(new Set(names).size!==names.length)return 'tools: Tool names must be unique.';
    for(const {name,description,input_schema} of body.tools??[]){
      if(!/^[a-zA-Z0-9_-]{1,64}$/.test(name)||!description||input_schema?.type!=='object'||['anyOf','oneOf','allOf'].some(key=>key in input_schema))return 'tools.'+name+': the definition is not valid.';
      const found=schemaProblem(input_schema,[...SCHEMA,...LIMITS,'oneOf'],false);
      if(found)return 'tools.'+name+': '+found;
    }
    if(format){
      const found=format.type!=='json_schema'?'type':schemaProblem(format.schema,SCHEMA,true);
      if(found)return 'output_config.format: '+found;
    }
    return messageProblem(body.messages)??reasoningProblem(body);
  }

  const events=(list:Fields[])=>list.map(event=>'event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n').join('');
  async function reply(body:Fields):Promise<Response>{
    const given=await answer(structuredClone(body) as ProviderRequest),blocks:Block[]=[];
    if(given instanceof Response)return given;
    const {content,stop,thinks}=given;
    let before=(body.messages as StoredMessage[]).reduce((seen,{role,content})=>content.filter(block=>!REASONING.includes(block.type)).reduce((now,block)=>hash([now,role,bare(block)]),seen),start(body));
    const last=(body.messages as StoredMessage[]).flatMap(message=>message.content).filter(block=>REASONING.includes(block.type)).at(-1);
    let previous=last?String(last.signature):null;
    for(const item of thinks===false?content:[{type:'thinking'} as Block,...content]){
      if(item.type!=='thinking'){
        // As the client puts it together and sends it back.
        const block:Block=item.type==='text'?{type:'text',text:item.text??'',citations:null}:item;
        blocks.push(block);before=hash([before,'assistant',block]);continue;
      }
      const signature='sig-'+(++count)+'-'+before.slice(0,12),block:Block={type:'thinking',thinking:'',signature};
      signed.set(signature,{before,previous,block:JSON.stringify(block)});
      previous=signature;blocks.push(block);
    }
    const list:Fields[]=[{type:'message_start',message:{id:'msg_'+count,type:'message',role:'assistant',model:body.model,content:[],stop_reason:null,stop_sequence:null,stop_details:null,
      usage:{input_tokens:Math.ceil(JSON.stringify(body.messages.slice(-2)).length/4),output_tokens:0,cache_read_input_tokens:Math.ceil(JSON.stringify(body).length/4),cache_creation_input_tokens:0}}},{type:'ping'}];
    for(const [index,block] of blocks.entries()){
      const parts=(text:string,size:number)=>text.match(new RegExp('[\\s\\S]{1,'+size+'}','gu'))??[];
      list.push({type:'content_block_start',index,content_block:block.type==='text'?{...block,text:''}:block.type==='tool_use'?{...block,input:{}}:block.type==='thinking'?{...block,signature:''}:block},
        ...(block.type==='text'?parts(String(block.text),20).map(text=>({type:'content_block_delta',index,delta:{type:'text_delta',text}}))
          :block.type==='tool_use'?parts(JSON.stringify(block.input),40).map(partial_json=>({type:'content_block_delta',index,delta:{type:'input_json_delta',partial_json}}))
          :block.type==='thinking'?[{type:'content_block_delta',index,delta:{type:'signature_delta',signature:block.signature}}]:[]),
        {type:'content_block_stop',index});
    }
    list.push({type:'message_delta',delta:{stop_reason:stop??(content.some(block=>block.type==='tool_use')?'tool_use':'end_turn'),stop_sequence:null,stop_details:null},
      usage:{output_tokens:Math.min(MAX_OUTPUT_TOKENS,Math.ceil(JSON.stringify(blocks).length/4))}},{type:'message_stop'});
    return new Response(events(list),{status:200,headers:{'content-type':'text/event-stream','request-id':'req_'+count}});
  }
  const model=(id:string)=>({type:'model',id,display_name:id,created_at:'2026-01-01T00:00:00Z',deprecated_at:null,retires_at:null,lifecycle:'active',line:null,max_input_tokens:1000000,max_tokens:128000,capabilities:{
    image_input:{supported:true},structured_outputs:{supported:true},thinking:{supported:true,types:{adaptive:{supported:true}}},effort:{supported:true,low:{supported:true},medium:{supported:true}}}});
  return {refusals,requests,fetch:(async(url:unknown,init?:RequestInit)=>{
    const about=/\/v1\/models\/([^/?]+)/.exec(String(url));
    if(about)return Response.json(model(about[1]!));
    const body=JSON.parse(String(init!.body)) as Fields,headers=new Headers(init!.headers),found=!headers.get('authorization')&&!headers.get('x-api-key')?'There is no key.':problemOf(body,headers);
    requests.push(body as unknown as ProviderRequest);
    init?.signal?.throwIfAborted();
    if(!found)return await reply(body);
    refusals.push(found);
    return new Response(JSON.stringify({type:'error',error:{type:'invalid_request_error',message:found} satisfies Json}),{status:400,headers:{'content-type':'application/json','request-id':'req_refused'}});
  }) as typeof globalThis.fetch};
}
