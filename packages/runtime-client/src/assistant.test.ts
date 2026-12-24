import {beforeEach,describe,expect,it,vi} from 'vitest';
import {AssistantEvent,type AssistantProposal} from '@lumin/contracts';
import {AssistantError,createAssistantClient,type LiveTurn} from './assistant';

const T='a0000000-0000-4000-8000-000000000001',C='a0000000-0000-4000-8000-000000000002',Q='a0000000-0000-4000-8000-000000000003',at='2026-12-24T14:00:00.000Z';
const id=(n:number)=>'a0000000-0000-4000-8000-'+String(n).padStart(12,'0');
const turn=(over:object={})=>({id:Q,conversationId:C,number:1,mode:'act',status:'running',request:'Hi',reply:'',question:false,activities:[],proposalIds:[],problem:null,
  stopRequested:false,startedAt:at,finishedAt:null,...over});
const conversation={id:C,title:'Hi',state:'running',turnCount:1,createdAt:at,updatedAt:at};
const proposal=(number:number,over:object={}):AssistantProposal=>({id:id(100+number),conversationId:C,turnId:Q,number,area:'notes',title:'Remember '+number,
  steps:[{kind:'notes.save',target:{type:'note',id:null,name:'x'},changes:[]}],message:null,consequences:['x'],warnings:[],risk:'low',evidence:{readAt:at,items:[]},waitingFor:[],
  digest:'a'.repeat(64),status:'waiting',createdAt:at,expiresAt:at,decidedAt:null,receipt:null,problem:null,...over} as AssistantProposal);
const begin={type:'turn',conversation,turn:turn(),proposals:[]},text=(delta:string)=>({type:'text',turnId:Q,delta});
const done=(reply:string,proposals:AssistantProposal[]=[])=>({type:'done',conversation:{...conversation,state:'idle'},proposals,
  turn:turn({status:'completed',finishedAt:at,reply,proposalIds:proposals.map(p=>p.id)})});
const written=(...events:object[])=>events.map(event=>{expect(AssistantEvent.safeParse(event).success).toBe(true);return 'data: '+JSON.stringify(event)+'\n\n';}).join('');

type Answer=Response|Error|((url:URL,init:RequestInit)=>Response|Promise<Response>);
let answers:Answer[],asked:{url:URL;init:RequestInit}[],session:{token?:string;generation:number},signedOut:number,pauses:number[];
const transport=(async(url:string,init:RequestInit)=>{
  asked.push({url:new URL(url),init});
  const next=answers.shift();
  if(!next)throw new Error('NO_ANSWER_LEFT');
  if(next instanceof Error)throw next;
  return typeof next==='function'?next(new URL(url),init):next;
}) as unknown as typeof fetch;
const client=createAssistantClient('https://api.example',transport,()=>session,()=>{signedOut++;session={generation:session.generation+1};},async ms=>{pauses.push(ms);});
beforeEach(()=>{answers=[];asked=[];session={token:'t'.repeat(20),generation:1};signedOut=0;pauses=[];});
const json=(data:unknown,status=200)=>new Response(JSON.stringify(status===200?{ok:true,data}:data),{status});
/** A connection that delivers the bytes in the given pieces and then ends. */
const stream=(value:string,size=value.length)=>{
  const bytes=new TextEncoder().encode(value);
  return new Response(new ReadableStream({start(control){for(let n=0;n<bytes.length;n+=size)control.enqueue(bytes.slice(n,n+size));control.close();}}),{status:200});
};
const paths=()=>asked.map(({url,init})=>init.method+' '+url.pathname.replace('/api/assistant',''));

describe('an answer',()=>{
  it('is complete at every step, wherever the network cuts it',async()=>{
    const events=written(begin,text('Hé'),{type:'activity',turnId:Q,activity:{id:'c',label:'Looking',state:'running'}},text('llo 👋'),
      {type:'proposal',turnId:Q,proposal:proposal(1)},{type:'activity',turnId:Q,activity:{id:'c',label:'Looking',state:'done'}},{type:'reply',turnId:Q,reply:'New'});
    for(const size of [1,7,1000]){
      const seen:LiveTurn[]=[];
      answers=[stream(': alive\n\n'+events+written(done('New',[proposal(1)])),size)];
      const end=await client.send(T,{mode:'act',input:{kind:'message',text:'Hi'}},{onChange:state=>seen.push(state)});
      expect(end).toMatchObject({link:'live',turn:{status:'completed',reply:'New'},proposals:[{number:1}]});
      if(size===1){
        expect(seen.map(state=>state.turn.reply)).toEqual(['','Hé','Hé','Héllo 👋','Héllo 👋','Héllo 👋','New','New']);
        expect(seen[4]!.turn.proposalIds).toEqual([id(101)]);
        expect(seen.at(-2)!.turn.activities).toEqual([{id:'c',label:'Looking',state:'done'}]);
      }
    }
    const {url,init}=asked[0]!,body=JSON.parse(String(init.body));
    expect(url.search).toBe('?tenantId='+T);
    expect(body).toEqual({conversationId:expect.any(String),turnId:expect.any(String),mode:'act',input:{kind:'message',text:'Hi'}});
  });
  it('goes on after the connection breaks, and is asked only once',async()=>{
    const links:string[]=[];
    answers=[stream(written(begin,text('Hel'))),new TypeError('offline'),stream(written({...begin,turn:turn({reply:'Hello wo'})},text('rld'),done('Hello world')))];
    const end=await client.send(T,{mode:'act',conversationId:C,turnId:Q,input:{kind:'message',text:'Hi'}},{onChange:state=>links.push(state.link+' '+state.turn.reply)});
    expect(end.turn.reply).toBe('Hello world');
    expect(paths()).toEqual(['POST /turns','GET /turn/events','GET /turn/events']);
    expect(links).toEqual(['live Hel','reconnecting Hel','live Hello world']);
    expect(pauses).toEqual([1000,2000]);
  });
  it('is asked again with the same ids when nobody knows whether it arrived',async()=>{
    answers=[new TypeError('offline'),new Response('bad gateway',{status:502}),stream(written(begin,done('Hi')))];
    await client.send(T,{mode:'act',conversationId:C,turnId:Q,input:{kind:'message',text:'Hi'}});
    expect(paths()).toEqual(['POST /turns','POST /turns','POST /turns']);
    expect(new Set(asked.map(({init})=>init.body)).size).toBe(1);
  });
  it('is fetched now and then when something on the way holds the stream back',async()=>{
    vi.useFakeTimers();
    const mute=()=>new Response(new ReadableStream({start(){/* Never says anything. */}}),{status:200});
    answers=[mute(),mute(),json({tenantId:T,conversation,turn:turn({reply:'Hel'}),proposals:[]}),json({tenantId:T,conversation,turn:turn({status:'completed',finishedAt:at,reply:'Hello'}),proposals:[]})];
    const pending=client.watch(T,Q);
    await vi.advanceTimersByTimeAsync(60000);
    expect((await pending).turn.reply).toBe('Hello');
    expect(paths()).toEqual(['GET /turn/events','GET /turn/events','GET /turn','GET /turn']);
    vi.useRealTimers();
  });
  it('is not started when the server refuses, and says why',async()=>{
    for(const [status,body,kind,reason] of [[409,{ok:false,code:'CONFLICT',reason:'CONVERSATION_FULL'},'refused','CONVERSATION_FULL'],[429,{ok:false,code:'RATE_LIMITED',reason:'TOO_FAST'},'refused','TOO_FAST'],
      [422,{ok:false,code:'UNSUPPORTED_CONFIG'},'off',null],[404,{ok:false,code:'NOT_AVAILABLE'},'off',null],[403,{ok:false,code:'FORBIDDEN'},'forbidden',null],[400,{ok:false,code:'INVALID_REQUEST'},'invalid',null]] as const){
      answers=[json(body,status)];
      await expect(client.send(T,{mode:'act',input:{kind:'message',text:'Hi'}})).rejects.toMatchObject({kind,reason});
    }
    await expect(client.send(T,{mode:'act',input:{kind:'message',text:' '}})).rejects.toMatchObject({kind:'invalid'});
    expect(asked).toHaveLength(6);
  });
  it('ends at once when somebody else signs in, or the page is left',async()=>{
    answers=[stream(written(begin,text('Private')))];
    const seen:string[]=[];
    const pending=client.send(T,{mode:'act',input:{kind:'message',text:'Hi'}},{onChange:state=>{seen.push(state.turn.reply);session={token:'other'.repeat(5),generation:2};}});
    await expect(pending).rejects.toMatchObject({kind:'session'});
    expect(seen).toEqual(['Private']);
    session={token:'t'.repeat(20),generation:1};
    const leave=new AbortController();
    answers=[()=>{setTimeout(()=>leave.abort(new Error('left')),5);return new Response(new ReadableStream({start(control){control.enqueue(new TextEncoder().encode(written(begin)));}}),{status:200});}];
    await expect(client.watch(T,Q,{signal:leave.signal})).rejects.toThrow('left');
    answers=[json({ok:false,code:'UNAUTHENTICATED'},401)];
    await expect(client.overview(T)).rejects.toMatchObject({kind:'session'});
    expect(signedOut).toBe(1);
  });
});

describe('a decision',()=>{
  const decision=(p:AssistantProposal,outcome='applied')=>({tenantId:T,outcome,message:'Done.',proposal:outcome==='applied'
    ?{...p,status:'applied',decidedAt:at,receipt:{at,lines:['Done.'],objects:[],nextStep:null}}:p});
  it('sends back exactly what was on the screen',async()=>{
    answers=[json(decision(proposal(1)))];
    expect((await client.decide(T,proposal(1),'approve')).outcome).toBe('applied');
    expect(JSON.parse(String(asked[0]!.init.body))).toEqual({decision:'approve',proposalId:id(101),digest:'a'.repeat(64)});
  });
  it('is read back when the answer got lost, and never guessed',async()=>{
    answers=[new TypeError('offline'),json({tenantId:T,proposal:decision(proposal(1)).proposal})];
    expect(await client.decide(T,proposal(1),'approve')).toMatchObject({outcome:'applied',proposal:{status:'applied'}});
    answers=[new TypeError('offline'),json({tenantId:T,proposal:proposal(1)})];
    await expect(client.decide(T,proposal(1),'approve')).rejects.toEqual(new AssistantError('unknown'));
  });
  it('about everything goes in the right order, without what cannot be undone, and stops at the first problem',async()=>{
    const list=[proposal(3,{waitingFor:[{id:id(102),number:2}]}),proposal(1),proposal(4,{risk:'high'}),proposal(2,{waitingFor:[{id:id(101),number:1}]}),
      proposal(5,{waitingFor:[{id:id(104),number:4}]}),proposal(6),proposal(7)];
    answers=[1,2,3].map(n=>json(decision(proposal(n)))).concat(json(decision(proposal(6),'busy')));
    const seen:number[]=[];
    const decided=await client.approveAll(T,list,item=>seen.push(item.proposal.number));
    expect(seen).toEqual([1,2,3,6]);
    expect(decided.at(-1)!.outcome).toBe('busy');
  });
});

it('the other calls fit what the server expects',async()=>{
  const note={id:id(5),revision:2,title:'Gate',body:'1234',source:'owner',updatedAt:at},notes={tenantId:T,notes:[note]};
  answers=[json(notes),json(notes),json(notes),json({tenantId:T,conversation:null}),json({tenantId:T,messages:[],nextCursor:null}),json({tenantId:id(9),notes:[]})];
  await client.saveNote(T,{title:'New',body:'Text'});
  await client.saveNote(T,note);
  await client.deleteNote(T,note);
  await client.deleteConversation(T,C);
  await client.outboundMessages(T,{bookingId:id(7)});
  expect(asked.slice(0,4).map(({init})=>JSON.parse(String(init.body)))).toEqual([{action:'save',noteId:expect.any(String),revision:0,title:'New',body:'Text'},
    {action:'save',noteId:note.id,revision:2,title:'Gate',body:'1234'},{action:'delete',noteId:note.id,revision:2},{action:'delete',conversationId:C}]);
  expect(asked[4]!.url.search).toBe('?tenantId='+T+'&bookingId='+id(7));
  // An answer about another business is never shown.
  await expect(client.notes(T)).rejects.toMatchObject({kind:'dependency'});
});
