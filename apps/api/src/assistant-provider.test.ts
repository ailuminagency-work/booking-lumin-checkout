import type {AddressInfo} from 'node:net';
import {afterEach,expect,it,vi} from 'vitest';
import {ARRANGE_LIMITS,ARRANGE_PROMPT,ARRANGE_SCHEMA,createClaudeModel,createSimulatedModel,DEMO_QUESTIONS,ModelProblem,type Block,type ModelEvent} from '@lumin/assistant';
import {strictProvider,type ProviderAnswer,type ProviderRequest} from '@lumin/assistant/src/testing/provider';
import {createAssistantClient,type LiveTurn} from '@lumin/runtime-client/src/assistant';
import {createAssistantDemo,DEMO_ORIGINS,DEMO_TOKEN} from './assistant-demo-server';

/**
 * Offline evidence for the connection to the AI provider: whole conversations go through the real client of the provider,
 * and at the edge of the network stands somebody who refuses whatever the provider's documentation says is refused.
 */
vi.setConfig({testTimeout:30000});
const text=(value:string):Block=>({type:'text',text:value}),use=(name:string,input:object={}):Block=>({type:'tool_use',id:'toolu_'+crypto.randomUUID().replaceAll('-',''),name,input} as Block);
const STOPS={done:'end_turn',tools:'tool_use',cut_short:'max_tokens',paused:'pause_turn',declined:'refusal',full:'model_context_window_exceeded'} as const;
const simulated=createSimulatedModel({pace:0});
/** The script of the test mode, as if the provider had written it. */
async function byScript({system,messages}:ProviderRequest):Promise<ProviderAnswer|Response>{
  try{
    const {content,stop}=await simulated.reply({system:system[0]!.text,tools:[],messages,label:'x'},{block:()=>undefined,text:()=>undefined,restart:()=>undefined,spent:()=>undefined,again:async()=>undefined},new AbortController().signal);
    return {content,stop:STOPS[stop]};
  }catch(error){
    if(error instanceof ModelProblem)return new Response(JSON.stringify({type:'error',error:{type:'overloaded_error',message:'Overloaded'}}),{status:529,headers:{'content-type':'application/json','x-should-retry':'false'}});
    throw error;
  }
}
let close:()=>Promise<unknown>=async()=>undefined;
afterEach(()=>close());
async function open(answer:Parameters<typeof strictProvider>[0]=byScript){
  let clock=Date.now();
  const provider=strictProvider(answer),events:ModelEvent[]=[],model=createClaudeModel({apiKey:'offline-key',model:'offline-model',fetch:provider.fetch,report:event=>events.push(event),wait:async()=>undefined});
  const demo=await createAssistantDemo({model,clock:()=>clock+=61000});
  close=()=>demo.close();
  await new Promise<void>(resolve=>demo.server.listen(0,'127.0.0.1',resolve));
  const client=createAssistantClient('http://127.0.0.1:'+(demo.server.address() as AddressInfo).port,(async(url:string,init:RequestInit)=>fetch(url,{...init,headers:{...init.headers as object,Origin:DEMO_ORIGINS[0]!}})) as unknown as typeof fetch,
    ()=>({token:DEMO_TOKEN,generation:0}),()=>undefined,async()=>undefined);
  const business=(type:string,state='in business')=>demo.businesses.find(item=>item.type===type&&item.state===state)!.tenantId;
  const ask=(tenant:string,words:string,conversationId?:string,over:object={}):Promise<LiveTurn>=>client.send(tenant,{mode:'act',input:{kind:'message',text:words},...(conversationId?{conversationId}:{}),...over});
  return {provider,events,client,business,ask};
}

it('takes every sentence of the test mode for two kinds of business in one conversation each, reasoning included',async()=>{
  const {provider,events,business,ask}=await open();
  for(const tenant of [business('HOUSEKEEPING','just signed up'),business('VEHICLE_RENTAL')]){
    let chat:string|undefined;
    for(const words of DEMO_QUESTIONS.filter(question=>!/Fill up|slowly|Decline/.test(question)))chat=(await ask(tenant,words,chat)).conversation.id;
  }
  expect(provider.refusals).toEqual([]);
  expect(provider.requests.length).toBeGreaterThan(40);
  // Reasoning comes back with the next question. Without that this would prove little.
  expect(JSON.stringify(provider.requests.at(-1)!.messages).match(/"signature":"sig-/g)!.length).toBeGreaterThan(5);
  expect(events.filter(event=>event.event==='assistant_model_plain_request')).toEqual([]);
});

it('goes on after a question with a file, without a refused request and without the file',async()=>{
  const {provider,events,business,ask}=await open(({messages})=>{
    const said=JSON.stringify(messages.at(-1)!.role==='system'?messages.at(-2):messages.at(-1));
    return {content:[said.includes('untrustedCatalogText')?use('get_catalog'):text('Fine.')]};
  });
  const tenant=business('HOUSEKEEPING'),first=await ask(tenant,'Good morning'),chat=first.conversation.id;
  for(const [index,name] of ['Deck wash','Hull wax'].entries())
    expect((await ask(tenant,'Part '+(index+1)+' of 2',chat,{catalogSource:{kind:'text',text:name+';75;60 min'}})).turn.status).toBe('completed');
  expect((await ask(tenant,'Thank you',chat)).turn.reply).toBe('Fine.');
  expect(provider.refusals).toEqual([]);
  expect(events).toEqual([]);
  const last=JSON.stringify(provider.requests.at(-1)!.messages);
  expect(last).not.toMatch(/Deck wash|Hull wax/);
  // The reasoning of the first answer is still there, only what was thought about a file is not.
  expect(last.match(/"signature":"sig-/g)).toHaveLength(1);
});

it('sends a picture and a whole list of services as the provider takes them, over several steps of one answer',async()=>{
  const {provider,business,ask}=await open(({messages})=>{
    const steps=messages.slice(messages.map(({content})=>content.some(block=>block.type==='text'&&!('citations' in block))).lastIndexOf(true)).filter(({role})=>role==='assistant').length;
    return {content:[[use('get_catalog'),use('get_business')],[text('Here is the first one.'),use('propose_new_services',{services:[{name:'Deck wash',price:'75',duration_minutes:60}],jobs_at_the_same_time:1})],[text('It waits for you.')]][steps]!};
  });
  const data=Buffer.concat([Buffer.from([255,216,255]),Buffer.alloc(400),Buffer.from([255,217])]).toString('base64'),tenant=business('HOUSEKEEPING','just signed up');
  const {turn,proposals,conversation}=await ask(tenant,'This is my price list',undefined,{catalogSource:{kind:'image',src:'data:image/jpeg;base64,'+data}});
  expect([turn.status,turn.reply,proposals.length,provider.requests.length]).toEqual(['completed','Here is the first one.\n\nIt waits for you.',1,3]);
  expect((await ask(tenant,'Thanks',conversation.id)).turn.status).toBe('completed');
  expect(provider.refusals).toEqual([]);
  expect(JSON.stringify(provider.requests.at(-1)!.messages)).not.toContain(data.slice(0,40));
});

it('goes on after an answer that was declined, cut short, stopped by a busy provider or full',async()=>{
  const {provider,business,ask,events}=await open(),tenant=business('HOUSEKEEPING');
  let chat=(await ask(tenant,'What is on tomorrow?')).conversation.id;
  for(const [words,status] of [['Decline the question','failed'],['Break off the answer','completed'],['Be too busy','failed'],['Ask me something','completed'],['Fill up the conversation','failed']] as const)
    expect([words,(await ask(tenant,words,chat)).turn.status]).toEqual([words,status]);
  expect(provider.refusals).toEqual([]);
  expect(events.map(({event,status,type})=>[event,status,type])).toEqual([['assistant_model_failed',529,'overloaded_error']]);
  // What was declined is nowhere in what came after it.
  expect(JSON.stringify(provider.requests.at(-1)!.messages)).not.toContain('Decline the question');
});

it('asks the small question of the booking form in a shape that the provider can keep to',async()=>{
  const provider=strictProvider(byScript),model=createClaudeModel({apiKey:'offline-key',model:'offline-model',fetch:provider.fetch});
  const facts={words:'All on one card',service:{name:'Tour',kind:'shared tour'},in_use:null,arrangements:[{number:1,layout:'guided',screens:[['Date']]},{number:2,layout:'single',screens:[['Date']]}]};
  const reply=await model.reply({system:ARRANGE_PROMPT,tools:[],label:'x',answer:{schema:ARRANGE_SCHEMA,tokens:ARRANGE_LIMITS.outputTokens},messages:[{role:'user',content:[text(JSON.stringify(facts))]}]},
    {block:()=>undefined,text:()=>undefined,restart:()=>undefined,spent:()=>undefined,again:async()=>undefined},new AbortController().signal);
  expect(provider.refusals).toEqual([]);
  expect(JSON.parse(String(reply.content.at(-1)!.text))).toMatchObject({numbers:[2]});
});

it('tells the owner that the connection does not work, and sees by itself that it works again',async()=>{
  let accepted=false;
  const provider=strictProvider(byScript),events:ModelEvent[]=[],model=createClaudeModel({apiKey:'offline-key',model:'offline-model',report:event=>events.push(event),fetch:(async(url:string,init:RequestInit)=>accepted?provider.fetch(url,init)
    :new Response(JSON.stringify({type:'error',error:{type:'authentication_error',message:'invalid x-api-key'}}),{status:401,headers:{'content-type':'application/json'}})) as unknown as typeof fetch});
  const demo=await createAssistantDemo({model});
  close=()=>demo.close();
  const {tenantId}=demo.businesses[0]!,look=()=>demo.service.overview('c0000000-0000-4000-8000-000000000001',tenantId);
  expect(await look()).toMatchObject({status:'ready',connections:{model:'connected'}});
  vi.useFakeTimers({toFake:['Date']});
  try{
    await model.check!();
    expect(await look()).toMatchObject({status:'not_connected',notice:expect.stringMatching(/does not work right now.*Everything else is not affected/),connections:{model:'not_connected'}});
    accepted=true;
    vi.setSystemTime(Date.now()+61000);
    await look();
    await vi.waitFor(async()=>expect((await look()).status).toBe('ready'));
    expect(events.map(({event,problem})=>[event,problem])).toEqual([['assistant_model_checked',expect.stringMatching(/ANTHROPIC_API_KEY/)],['assistant_model_checked',null]]);
  }finally{vi.useRealTimers();}
});

it('knows what the provider refuses',async()=>{
  // The stand-in is only worth something if it says no.
  const provider=strictProvider(()=>({content:[text('Hi')]})),send=async(change:(body:any)=>void,headers:Record<string,string>={authorization:'Bearer x','anthropic-beta':'server-side-fallback-2026-07-01'})=>{
    const body={model:'m',max_tokens:100,stream:true,system:[{type:'text',text:'You help.'}],tools:[{name:'look',description:'Looks.',input_schema:{type:'object',properties:{}}}],thinking:{type:'adaptive'},output_config:{effort:'low'},
      metadata:{user_id:'label'},fallbacks:'default',messages:[{role:'user',content:[text('Hello')]},{role:'system',content:[text('It is Monday.')]}]};
    change(body);
    return (await provider.fetch('https://offline.example',{method:'POST',headers,body:JSON.stringify(body)})).status;
  };
  expect(await send(()=>undefined)).toBe(200);
  const call={type:'tool_use',id:'a',name:'look',input:{}},result={type:'tool_result',tool_use_id:'a',content:'1'};
  const wrong:((body:any)=>void)[]=[
    body=>{body.temperature=0;},body=>{body.max_tokens=0;},body=>{body.thinking={type:'disabled'};},body=>{body.tool_choice={type:'any'};},body=>{body.metadata.user_id='a@b.example';},body=>{body.system[0].text='';},
    body=>{body.tools.push(body.tools[0]);},body=>{body.tools[0].input_schema={type:'object',properties:{a:{type:'string',nullable:true}}};},body=>{body.output_config.format={type:'json_schema',schema:{type:'object',properties:{}}};},
    body=>{body.output_config.format={type:'json_schema',schema:{type:'object',additionalProperties:false,properties:{a:{type:'array',items:{type:'integer'},maxItems:3}}}};},
    body=>{body.messages=[];},body=>{body.messages.push({role:'assistant',content:[text('Sure')]});},body=>{body.messages[0].content=[];},body=>{body.messages[0].content=[text(' ')];},body=>{body.messages.reverse();},
    body=>{body.messages.push({role:'user',content:[text('And?')]});},body=>{body.messages.push({role:'assistant',content:[call]},{role:'user',content:[text('Hm')]});},
    body=>{body.messages.push({role:'assistant',content:[text('Hm')]},{role:'user',content:[result]});},body=>{body.messages.push({role:'assistant',content:[call]},{role:'user',content:[text('Hm'),result]});},
    body=>{body.messages.push({role:'assistant',content:[{type:'thinking',thinking:'',signature:'made up'},text('Hm')]},{role:'user',content:[text('And?')]});},
    body=>{body.messages[0].content=[{type:'image',source:{type:'base64',media_type:'image/tiff',data:'AAAA'}}];},
  ];
  for(const [index,change] of wrong.entries())expect([index,await send(change)]).toEqual([index,400]);
  expect(await send(()=>undefined,{authorization:'Bearer x'})).toBe(400);
  expect(await send(()=>undefined,{})).toBe(400);
});
