import type {AddressInfo} from 'node:net';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {general,kindsOf,notes,type AssistantModel} from '@lumin/assistant';
import {call,scriptedModel,type Scripted} from '@lumin/assistant/src/testing/conversation';
import {sampleBusiness} from '@lumin/assistant/src/testing/samples';
import {createAssistantClient,type LiveTurn} from '@lumin/runtime-client/src/assistant';
import {demoBusiness,memoryRecords,type DemoBusiness} from './assistant-demo';
import {ASSISTANT_RATES} from './assistant-http';
import {createAssistantService,type AssistantReport,type AssistantService} from './assistant-service';
import {createFlowHttpServer} from './http';
import type {FlowRepository} from './repository';

/** The whole way of an answer: browser client, web server, service, engine, tools and approval. Only the storage is in memory. */
const T='b0000000-0000-4000-8000-000000000001',OWNER='c0000000-0000-4000-8000-000000000001',ORIGIN='https://portal.example',TOKEN='t'.repeat(20);
const text=(value:string)=>({type:'text',text:value});
const areas=[notes,general],repository={call:async()=>{throw new Error('NOT_USED');}} as unknown as FlowRepository;
let demo:DemoBusiness,service:AssistantService,server:ReturnType<typeof createFlowHttpServer>,origin:string,replies:Scripted[],reports:AssistantReport[],clock:number;
const model:AssistantModel={kind:'simulated',version:'test',reply:(request,listener,signal)=>scriptedModel(replies.shift()!).reply(request,listener,signal)};
const fetchAs=(token=TOKEN)=>(async(url:string,init:RequestInit)=>fetch(url,{...init,headers:{...init.headers as object,Origin:ORIGIN,Authorization:'Bearer '+token}})) as unknown as typeof fetch;
const clientFor=(token=TOKEN)=>createAssistantClient(origin,fetchAs(token),()=>({token,generation:1}),()=>undefined,async()=>undefined);
const ask=(words:string,onChange?:(state:LiveTurn)=>void,over={})=>clientFor().send(T,{mode:'act',input:{kind:'message',text:words},...over},onChange?{onChange}:{});
beforeEach(async()=>{
  demo=demoBusiness(await sampleBusiness('HOUSEKEEPING'));replies=[];reports=[];clock=Date.now();
  service=createAssistantService({records:memoryRecords(new Map([[T,demo]]),areas,1000000),model,messaging:null,areas,kinds:kindsOf(areas),limits:{month:1000000,day:1000000},report:event=>reports.push(event)});
  server=createFlowHttpServer({repository,assistant:service,ownerOrigins:[ORIGIN],customerOrigins:['https://checkout.example'],now:()=>clock,
    authenticateOwner:async token=>token===TOKEN?OWNER:null});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  origin='http://127.0.0.1:'+(server.address() as AddressInfo).port;
});
afterEach(async()=>{await service.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});

describe('one question',()=>{
  it('is answered live, prepares a change, and the approval carries it out',async()=>{
    replies=[async()=>{await new Promise(resolve=>setTimeout(resolve,30));return {content:[text('I will note that.'),call('c1','propose_note',{title:'Parking',text:'Behind the shop',ref:'parking'})]};},
      {content:[text('It waits for you as #1.')]}];
    const seen:LiveTurn[]=[],end=await ask('Remember: parking is behind the shop',state=>seen.push(state));
    expect(end.turn).toMatchObject({status:'completed',number:1,reply:'I will note that.\n\nIt waits for you as #1.',activities:[{label:'Drafting a note',state:'done'}],proposalIds:[end.proposals[0]!.id]});
    expect(end.conversation).toMatchObject({title:'Remember: parking is behind the shop',state:'idle',turnCount:1});
    expect(seen[0]!.turn.status).toBe('running');
    expect(demo.business.state.notes).toEqual([]);

    const client=clientFor(),waiting=await client.proposals(T,{waiting:true});
    expect(waiting.proposals.map(p=>[p.number,p.title])).toEqual([[1,'Remember "Parking"']]);
    expect((await client.overview(T))).toMatchObject({status:'ready',waitingProposals:1,business:{name:'Sunny Side Cleaning'},connections:{model:'simulated',email:'not_connected'}});
    const decision=await client.decide(T,waiting.proposals[0]!,'approve');
    expect(decision).toMatchObject({outcome:'applied',proposal:{status:'applied',receipt:{lines:['Saved the note "Parking".']}}});
    expect((await client.notes(T)).notes).toMatchObject([{title:'Parking',body:'Behind the shop',source:'assistant'}]);
    expect((await client.decide(T,waiting.proposals[0]!,'approve')).outcome).toBe('already_decided');

    // The assistant is told what became of it before it carries on.
    replies=[async request=>{expect(JSON.stringify(request.messages.at(-1))).toMatch(/#1 \(ref parking\) was approved and applied/);return {content:[text('Great, it is saved.')]};}];
    const next=await client.send(T,{mode:'act',conversationId:end.conversation.id,input:{kind:'continue'}});
    expect(next.turn).toMatchObject({request:null,number:2,reply:'Great, it is saved.'});
    const transcript=await client.conversation(T,end.conversation.id);
    expect(transcript.turns.map(turn=>turn.request)).toEqual(['Remember: parking is behind the shop',null]);
    expect(reports.filter(event=>event.event==='assistant_turn_finished')).toHaveLength(2);
    expect(JSON.stringify(reports)).not.toMatch(/Parking|parking/);
  });
  it('goes on when the browser leaves, and can be watched again',async()=>{
    let release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    replies=[{content:[text('First part.'),call('c1','read_notes')]},async()=>{await gate;return {content:[text('Second part.')]};}];
    const leave=new AbortController();
    let turnId='';
    await expect(clientFor().send(T,{mode:'act',input:{kind:'message',text:'Hi'}},{signal:leave.signal,onChange:({turn})=>{turnId=turn.id;if(turn.reply)leave.abort(new Error('left'));}})).rejects.toThrow('left');
    const watched=clientFor().watch(T,turnId);
    await vi.waitFor(()=>expect(service.running).toBe(1));
    setTimeout(release,30);
    expect((await watched).turn.reply).toBe('First part.\n\nSecond part.');
    // Watching a finished answer shows it at once.
    expect((await clientFor().watch(T,turnId)).turn.status).toBe('completed');
  });
  it('is asked only once, whatever the browser repeats',async()=>{
    replies=[{content:[text('Once.')]}];
    const ids={conversationId:crypto.randomUUID(),turnId:crypto.randomUUID()};
    const [a,b]=await Promise.all([ask('Hi',undefined,ids),ask('Hi',undefined,ids)]);
    expect([a.turn.reply,b.turn.reply]).toEqual(['Once.','Once.']);
    expect((await clientFor().conversation(T,ids.conversationId)).turns).toHaveLength(1);
  });
  it('stops when the owner says so',async()=>{
    replies=[(_request,signal)=>new Promise((_resolve,reject)=>{signal.addEventListener('abort',()=>reject(signal.reason),{once:true});})];
    const client=clientFor(),pending=ask('Write a book',({turn})=>{if(turn.status==='running'&&!turn.stopRequested)void client.stop(T,turn.id);});
    expect((await pending).turn).toMatchObject({status:'stopped',problem:null,stopRequested:false});
  });
  it('survives a restart as an interrupted answer that can be carried on',async()=>{
    replies=[(_request,signal)=>new Promise((_resolve,reject)=>{signal.addEventListener('abort',()=>reject(signal.reason),{once:true});})];
    const pending=ask('Hi');
    await vi.waitFor(()=>expect(service.running).toBe(1));
    await service.close();
    expect((await pending).turn).toMatchObject({status:'interrupted',problem:{code:'INTERRUPTED',retryable:true}});
    await expect(ask('Again')).rejects.toMatchObject({kind:'refused',reason:'BUSINESS_BUSY'});
  });
  it('fails in a way the owner can understand',async()=>{
    replies=[async()=>{throw new Error('Customer Maria crashed it');}];
    const end=await ask('Hi');
    expect(end.turn).toMatchObject({status:'failed',problem:{code:'INTERNAL',retryable:true}});
    expect(reports).toEqual([{event:'assistant_turn_broken',turnId:end.turn.id,error:'Error'}]);
  });
});

describe('the door',()=>{
  const get=(path:string,init:RequestInit={})=>fetch(origin+path,{...init,headers:{Origin:ORIGIN,Authorization:'Bearer '+TOKEN,...init.headers as object}});
  it('lets in only a signed-in owner from the portal, and answers with a reason',async()=>{
    await expect(clientFor('x'.repeat(20)).overview(T)).rejects.toMatchObject({kind:'session'});
    expect((await fetch(origin+'/api/assistant?tenantId='+T,{headers:{Origin:'https://checkout.example',Authorization:'Bearer '+TOKEN}})).status).toBe(403);
    const missing=await get('/api/assistant/proposal?tenantId='+T+'&proposalId='+OWNER);
    expect([missing.status,await missing.json()]).toEqual([404,{ok:false,code:'NOT_AVAILABLE',reason:'NOT_FOUND'}]);
    const post=(body:unknown,path='/turns')=>get('/api/assistant'+path+'?tenantId='+T,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    for(const [response,status] of [[await get('/api/assistant'),400],[await get('/api/assistant?tenantId='+T+'&x=1'),400],[await get('/api/assistant?tenantId='+T+'&tenantId='+OWNER),400],
      [await get('/api/assistant/nothing?tenantId='+T),404],[await get('/api/assistant/turn?tenantId='+T),400],[await post({}),400],[await post({action:'save'},'/notes'),400],
      [await post({decision:'approve',proposalId:OWNER,digest:'x'},'/decision'),400],[await get('/api/assistant?tenantId='+T,{method:'DELETE'}),400]] as const)expect(response.status).toBe(status);
  });
  it('answers that the assistant is not there when a deployment has none',async()=>{
    const bare=createFlowHttpServer({repository,ownerOrigins:[ORIGIN],customerOrigins:[],authenticateOwner:async()=>OWNER});
    await new Promise<void>(resolve=>bare.listen(0,'127.0.0.1',resolve));
    const client=createAssistantClient('http://127.0.0.1:'+(bare.address() as AddressInfo).port,fetchAs(),()=>({token:TOKEN,generation:1}),()=>undefined);
    await expect(client.overview(T)).rejects.toMatchObject({kind:'off'});
    bare.closeAllConnections();bare.close();
  });
  it('never takes a request away from a customer, and slows down one owner at a time',async()=>{
    const other=async()=>(await fetch(origin+'/health')).status;
    let limited=0;
    for(let n=0;n<ASSISTANT_RATES.actor+20;n++)if((await get('/api/assistant?tenantId='+T)).status===429)limited++;
    expect(limited).toBe(20);
    // The shared limit of 120 a minute has not been touched by all of that.
    for(let n=0;n<119;n++)expect(await other()).toBe(200);
    clock+=60000;
    expect((await get('/api/assistant?tenantId='+T)).status).toBe(200);
    for(let n=0;n<ASSISTANT_RATES.turns;n++){replies=[{content:[text('ok')]}];await ask('Hi '+n);}
    await expect(ask('One more')).rejects.toMatchObject({kind:'refused',reason:'TOO_FAST'});
  });
  it('sends live answers in a form that nothing on the way holds back',async()=>{
    replies=[{content:[text('Hello')]}];
    const response=await get('/api/assistant/turns?tenantId='+T,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({conversationId:crypto.randomUUID(),turnId:crypto.randomUUID(),mode:'explain',input:{kind:'message',text:'Hi'}})});
    expect([response.status,response.headers.get('content-type'),response.headers.get('cache-control'),response.headers.get('x-accel-buffering')])
      .toEqual([200,'text/event-stream; charset=utf-8','no-store, no-transform','no']);
    expect(response.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    const events=(await response.text()).split('\n\n').filter(Boolean).map(row=>JSON.parse(row.slice(6)).type);
    expect([events[0],events.at(-1)]).toEqual(['turn','done']);
  });
});
