import {describe,expect,it,vi} from 'vitest';
import {createClaudeModel,ModelProblem,type ModelEvent,type ModelRequest,type ModelUsage} from './model';
import {ReplyText,text,type Block} from './history';

// The provider is replaced at the network edge, so the real SDK builds every
// request and reads every stream in these tests. Nothing leaves the process.
type Event={type:string;[key:string]:unknown};
const usage=(over:Record<string,unknown>={})=>({input_tokens:10,output_tokens:0,cache_read_input_tokens:0,cache_creation_input_tokens:0,...over});
const start=(over:Record<string,unknown>={}):Event=>({type:'message_start',message:{id:'msg_1',type:'message',role:'assistant',model:'test-model',
  content:[],stop_reason:null,stop_sequence:null,stop_details:null,usage:usage(over)}});
const said=(index:number,...parts:string[]):Event[]=>[
  {type:'content_block_start',index,content_block:{type:'text',text:'',citations:null}},
  ...parts.map(part=>({type:'content_block_delta',index,delta:{type:'text_delta',text:part}})),
  {type:'content_block_stop',index},
];
const used=(index:number,id:string,name:string,...json:string[]):Event[]=>[
  {type:'content_block_start',index,content_block:{type:'tool_use',id,name,input:{}}},
  ...json.map(part=>({type:'content_block_delta',index,delta:{type:'input_json_delta',partial_json:part}})),
  {type:'content_block_stop',index},
];
const stop=(reason:string,over:Record<string,unknown>={}):Event[]=>[
  {type:'message_delta',delta:{stop_reason:reason,stop_sequence:null,stop_details:null},usage:{output_tokens:7,...over}},
  {type:'message_stop'},
];
const stream=(...events:Event[])=>new Response(events.map(e=>'event: '+e.type+'\ndata: '+JSON.stringify(e)+'\n\n').join(''),
  {status:200,headers:{'content-type':'text/event-stream','request-id':'req_ok'}});
const refused=(status:number,type:string)=>new Response(JSON.stringify({type:'error',error:{type,message:'secret prompt text'}}),
  {status,headers:{'content-type':'application/json','request-id':'req_bad','retry-after-ms':'1','x-should-retry':'false'}});

const request:ModelRequest={
  system:'You are the assistant.',label:'7f0c1a52-6a0e-4b0e-9c62-0d6c1c1b2a11',
  tools:[{name:'get_catalog',description:'Reads the catalog.',schema:{type:'object',properties:{},additionalProperties:false}}],
  messages:[{role:'user',content:[text('Hello')]},{role:'system',content:[text('This app received the following.')]}],
};
function setup(...responses:(Response|Error)[]){
  const sent:{url:string;headers:Headers;body:any}[]=[],events:ModelEvent[]=[],spent:ModelUsage[]=[];
  const reply=new ReplyText(),shown:string[]=[];
  const fetch=vi.fn(async(url:unknown,init?:RequestInit)=>{
    sent.push({url:String(url),headers:new Headers(init!.headers),body:JSON.parse(String(init!.body))});
    const next=responses.shift();
    if(!next)throw new Error('no response scripted');
    if(next instanceof Error)throw next;
    return next;
  });
  const model=createClaudeModel({apiKey:'test-key-not-real',model:'test-model',fetch:fetch as unknown as typeof globalThis.fetch,
    report:event=>events.push(event),wait:async()=>{}});
  const listener={
    block:(type:string)=>reply.startBlock(type),text:(delta:string)=>{shown.push(reply.add(delta));},
    restart:()=>{shown.length=0;reply.cut(0);},spent:(value:ModelUsage)=>{spent.push(value);},
  };
  return {model,sent,events,spent,reply,shown,ask:(signal=new AbortController().signal,over:Partial<ModelRequest>={})=>
    model.reply({...request,...over},listener,signal)};
}

describe('the request',()=>{
  it('names the configured model, caches for an hour and identifies the business only by its random label',async()=>{
    const t=setup(stream(start(),...said(0,'Hi'),...stop('end_turn')),stream(start(),...said(0,'Hi'),...stop('end_turn')));
    await t.ask();
    const {url,headers,body}=t.sent[0]!;
    expect(new URL(url).origin+new URL(url).pathname).toBe('https://api.anthropic.com/v1/messages');
    expect(headers.get('authorization')).toBe('Bearer test-key-not-real');
    expect(headers.get('anthropic-beta')).toBe('server-side-fallback-2026-07-01');
    expect(body).toEqual({
      model:'test-model',max_tokens:16000,stream:true,cache_control:{type:'ephemeral',ttl:'1h'},
      system:[{type:'text',text:request.system,cache_control:{type:'ephemeral',ttl:'1h'}}],
      tools:[{name:'get_catalog',description:'Reads the catalog.',eager_input_streaming:true,input_schema:request.tools[0]!.schema}],
      messages:request.messages,metadata:{user_id:request.label},output_config:{effort:'medium'},thinking:{type:'adaptive'},fallbacks:'default',
    });
    await t.ask(undefined,{final:true});
    expect(t.sent[1]!.body.tool_choice).toEqual({type:'none'});
    expect(t.sent[1]!.body.tools).toEqual(body.tools);
  });
});

describe('the reply',()=>{
  it('returns every block as it arrived, streams only the text and counts the cost',async()=>{
    const t=setup(stream(start({cache_read_input_tokens:1000,cache_creation_input_tokens:200,cache_creation:{ephemeral_1h_input_tokens:200,ephemeral_5m_input_tokens:0}}),
      {type:'content_block_start',index:0,content_block:{type:'thinking',thinking:'',signature:''}},
      {type:'content_block_delta',index:0,delta:{type:'signature_delta',signature:'sig=='}},{type:'content_block_stop',index:0},
      ...said(1,'Let me ','look.'),...used(2,'toolu_1','get_catalog','{"b":1,','"a":2}'),...stop('tool_use')));
    const reply=await t.ask();
    expect(reply.stop).toBe('tools');
    expect(reply.content).toEqual([{type:'thinking',thinking:'',signature:'sig=='},{type:'text',text:'Let me look.',citations:null},
      {type:'tool_use',id:'toolu_1',name:'get_catalog',input:{b:1,a:2}}]);
    // The order of keys is part of what the model wrote.
    expect(JSON.stringify(reply.content[2])).toContain('{"b":1,"a":2}');
    expect(t.shown).toEqual(['Let me ','look.']);
    expect(reply.usage).toEqual({input:10,output:7,cacheRead:1000,cacheWrite:200,units:10+35+100+400});
    expect(reply.contextTokens).toBe(10+1000+200+7);
    expect(t.spent).toEqual([]);
  });
  it('counts every step when a second model answered',async()=>{
    const step=(type:string,input:number,output:number)=>({type,model:'m',input_tokens:input,output_tokens:output,cache_read_input_tokens:0,cache_creation_input_tokens:0,cache_creation:null});
    const t=setup(stream(start(),...said(0,'Sure, the '),
      {type:'content_block_start',index:1,content_block:{type:'fallback',from:{model:'a'},to:{model:'b'},trigger:{type:'refusal'}}},{type:'content_block_stop',index:1},
      ...said(2,'answer.'),...stop('end_turn',{iterations:[step('message',100,5),step('fallback_message',90,7)]})));
    const reply=await t.ask();
    expect(t.reply.text).toBe('Sure, the answer.');
    expect(reply.usage).toMatchObject({input:190,output:12,units:190+60});
  });
  it.each([['end_turn','done'],['stop_sequence','done'],['max_tokens','cut_short'],['pause_turn','paused'],['refusal','declined'],
    ['model_context_window_exceeded','full']])('understands %s',async(reason,expected)=>{
    const t=setup(stream(start(),...said(0,'x'),...stop(reason)));
    expect((await t.ask()).stop).toBe(expected);
  });
});

describe('when something goes wrong',()=>{
  it('asks once more without optional features after a 400, for this request only',async()=>{
    const history:ModelRequest['messages']=[{role:'user',content:[text('One')]},
      {role:'assistant',content:[{type:'thinking',thinking:'',signature:'s'},{type:'fallback',from:{model:'a'},to:{model:'b'}},text('Two')] as Block[]},
      {role:'user',content:[text('Three')]}];
    const fine=()=>stream(start(),...said(0,'Hi'),...stop('end_turn'));
    const t=setup(refused(400,'invalid_request_error'),fine(),fine());
    await t.ask(undefined,{messages:history});
    expect(t.sent[1]!.headers.get('anthropic-beta')).toBeNull();
    expect(t.sent[1]!.body.fallbacks).toBeUndefined();
    expect(t.sent[1]!.body.messages[1]).toEqual({role:'assistant',content:[{type:'text',text:'Two'}]});
    expect(t.events).toEqual([{event:'assistant_model_plain_request',status:400,type:'invalid_request_error',requestId:'req_bad'}]);
    await t.ask();
    expect(t.sent[2]!.headers.get('anthropic-beta')).toBe('server-side-fallback-2026-07-01');
  });
  it('gives up when the plain request is refused too, and never reports what was written',async()=>{
    const t=setup(refused(400,'invalid_request_error'),refused(400,'invalid_request_error'));
    await expect(t.ask()).rejects.toEqual(new ModelProblem('unavailable'));
    expect(t.events).toEqual([{event:'assistant_model_failed',status:400,type:'invalid_request_error',requestId:'req_bad'}]);
    expect(JSON.stringify(t.events)).not.toContain('secret');
  });
  it('starts over when the stream breaks, and counts what the lost attempt cost',async()=>{
    const t=setup(stream(start(),...said(0,'Half an ans'),{type:'error',error:{type:'overloaded_error',message:'secret'}}),
      stream(start(),...said(0,'The whole answer.'),...stop('end_turn')));
    expect((await t.ask()).stop).toBe('done');
    expect(t.reply.text).toBe('The whole answer.');
    expect(t.shown).toEqual(['The whole answer.']);
    expect(t.spent).toHaveLength(1);
    expect(t.spent[0]).toMatchObject({input:10,cacheRead:0,cacheWrite:0});
    expect(t.events).toEqual([]);
  });
  it('calls it busy after three broken streams',async()=>{
    const broken=()=>stream(start(),{type:'error',error:{type:'overloaded_error',message:'secret'}});
    const t=setup(broken(),broken(),broken());
    await expect(t.ask()).rejects.toEqual(new ModelProblem('busy'));
    expect(t.sent).toHaveLength(3);
  });
  it('never passes on a broken-off tool call, which the SDK would repair silently',async()=>{
    const t=setup(stream(start(),...used(0,'toolu_1','get_catalog','{"a":1,"b":'),...stop('tool_use')),
      stream(start(),...used(0,'toolu_2','get_catalog','{}'),...stop('tool_use')));
    const reply=await t.ask();
    expect(reply.content).toEqual([{type:'tool_use',id:'toolu_2',name:'get_catalog',input:{}}]);
  });
  it.each([[401,'authentication_error','unavailable'],[404,'not_found_error','unavailable'],[429,'rate_limit_error','busy'],[529,'overloaded_error','busy']] as const)(
    'does not repeat a request that was refused with %i',async(status,type,code)=>{
    const t=setup(refused(status,type));
    await expect(t.ask()).rejects.toEqual(new ModelProblem(code));
    expect(t.sent).toHaveLength(1);
    expect(t.events).toEqual([{event:'assistant_model_failed',status,type,requestId:'req_bad'}]);
  });
  it('stops at once and passes on why',async()=>{
    const controller=new AbortController();
    const t=setup(new Response(new ReadableStream({start(c){
      c.enqueue(new TextEncoder().encode('event: message_start\ndata: '+JSON.stringify(start())+'\n\n'));
      setTimeout(()=>controller.abort('stopped'),40);
    }}),{status:200,headers:{'content-type':'text/event-stream'}}));
    await expect(t.ask(controller.signal)).rejects.toBe('stopped');
    // The provider reports output only at the end, so a stopped answer is counted by time.
    expect(t.spent).toHaveLength(1);
    expect(t.spent[0]!.output).toBeGreaterThan(0);
    expect(t.events).toEqual([]);
  });
});
