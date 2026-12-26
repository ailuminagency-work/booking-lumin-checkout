import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {AssistantEvent,AssistantTurnState,type AssistantProposal,type AssistantTurn} from '@lumin/contracts';
import {AssistantError,createAssistantClient,mergeById,type LiveTurn} from './assistant';
import {createRuntimeClient} from './index';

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
afterEach(()=>{vi.useRealTimers();});
const json=(data:unknown,status=200)=>new Response(JSON.stringify(status===200?{ok:true,data}:data),{status});
/** A connection that delivers the bytes in the given pieces and then ends. */
const stream=(value:string,size=value.length)=>{
  const bytes=new TextEncoder().encode(value);
  return new Response(new ReadableStream({start(control){for(let n=0;n<bytes.length;n+=size)control.enqueue(bytes.slice(n,n+size));control.close();}}),{status:200});
};
const paths=()=>asked.map(({url,init})=>init.method+' '+url.pathname.replace('/api/assistant',''));
/** Never says anything, like a request on a dead connection. Ends only when the browser gives it up. */
const nothing=(_url:URL,init:RequestInit)=>new Promise<Response>((_resolve,reject)=>init.signal!.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError'))));
const refusal=(status:number,reason?:string)=>json({ok:false,code:'REFUSED',...(reason?{reason}:{})},status);
const hello={mode:'act' as const,input:{kind:'message' as const,text:'Hi'}},same={...hello,conversationId:C,turnId:Q};

it('takes over what has the same id, where it stands, and adds what is new',()=>{
  const list=[{id:'a',n:1},{id:'b',n:1}];
  expect(mergeById(list,[{id:'c',n:2},{id:'a',n:2}])).toEqual([{id:'a',n:2},{id:'b',n:1},{id:'c',n:2}]);
  expect([mergeById([],list),mergeById(list,[]),list]).toEqual([list,list,[{id:'a',n:1},{id:'b',n:1}]]);
});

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
        expect(seen.map(state=>state.turn.reply)).toEqual(['','','Hé','Hé','Héllo 👋','Héllo 👋','Héllo 👋','New','New']);
        expect(seen[5]!.turn.proposalIds).toEqual([id(101)]);
        expect(seen.at(-2)!.turn.activities).toEqual([{id:'c',label:'Looking',state:'done'}]);
      }
    }
    const {url,init}=asked[0]!,body=JSON.parse(String(init.body));
    expect(url.search).toBe('?tenantId='+T);
    expect(body).toEqual({conversationId:expect.any(String),turnId:expect.any(String),mode:'act',input:{kind:'message',text:'Hi'}});
  });
  it('shows the question before anything is sent, with its ids and under the right title',async()=>{
    const seen:LiveTurn[]=[],title='Windows and doors';
    answers=[stream(written(begin,done('Hello'))),json({tenantId:T,conversation:{...conversation,title,state:'idle',turnCount:7},turns:[],proposals:[],hasEarlier:false}),stream(written(begin,done('Hello')))];
    const answered=client.send(T,hello,{onChange:state=>seen.push(state)});
    const {link,...state}=seen[0]!;
    expect([link,seen.length]).toEqual(['sending',1]);
    expect(AssistantTurnState.parse({tenantId:T,...state})).toMatchObject({conversation:{title:'Hi',state:'running',turnCount:1},turn:{number:1,status:'running',request:'Hi',reply:''},proposals:[]});
    await answered;
    expect(JSON.parse(String(asked[0]!.init.body))).toMatchObject({conversationId:state.conversation.id,turnId:state.turn.id});
    // The same title as the server gives it, so that it does not change a moment later.
    answers.unshift(stream(written(begin,done('Hello'))));
    await client.send(T,{mode:'act',input:{kind:'message',text:'This is a very long question that goes on and on, with a second line\nand here it is'}},{onChange:state=>seen.push(state)});
    expect(seen.find(({turn:{request}})=>request?.startsWith('This'))!.conversation.title).toBe('This is a very long question that goes on and on, with a…');
    // The conversation that is open keeps its title and its count.
    seen.length=0;
    await client.conversation(T,C);
    await client.send(T,{...hello,conversationId:C,input:{kind:'continue'}},{onChange:state=>seen.push(state)});
    expect(seen[0]).toMatchObject({link:'sending',conversation:{id:C,title,turnCount:8},turn:{conversationId:C,number:8,request:null}});
  });
  it('goes on after the connection breaks, and is asked only once',async()=>{
    const links:string[]=[];
    answers=[stream(written(begin,text('Hel'))),new TypeError('offline'),stream(written({...begin,turn:turn({reply:'Hello wo'})},text('rld'),done('Hello world')))];
    const end=await client.send(T,{mode:'act',conversationId:C,turnId:Q,input:{kind:'message',text:'Hi'}},{onChange:state=>links.push(state.link+' '+state.turn.reply)});
    expect(end.turn.reply).toBe('Hello world');
    expect(paths()).toEqual(['POST /turns','GET /turn/events','GET /turn/events']);
    expect(links).toEqual(['sending ','live Hel','reconnecting Hel','live Hello world']);
    expect(pauses).toEqual([1000,2000]);
  });
  it('is found again however long the connection was away, and whatever something on the way says meanwhile',async()=>{
    const links:string[]=[];
    answers=[stream(written(begin,text('Hel'))),...Array.from({length:60},()=>new TypeError('offline')),refusal(429,'TOO_FAST'),refusal(429,'BUSINESS_BUSY'),refusal(404),refusal(429),
      new Response('<html>',{status:502}),stream(written({...begin,turn:turn({reply:'Hello'})},done('Hello')))];
    const end=await client.send(T,same,{onChange:({link})=>{if(links.at(-1)!==link)links.push(link);}});
    expect(end.turn.reply).toBe('Hello');
    expect(links).toEqual(['sending','live','reconnecting','live']);
    expect(Math.max(...pauses)).toBe(10000);
    // What is final is said at once: the conversation was deleted, or this person has lost the business.
    for(const [refused,kind] of [[refusal(404,'NOT_FOUND'),'refused'],[refusal(403),'forbidden']] as const){
      answers=[stream(written(begin)),refused];
      await expect(client.send(T,same)).rejects.toMatchObject({kind,question:null});
    }
  });
  it('is asked again with the same ids when nobody knows whether it arrived',async()=>{
    answers=[new TypeError('offline'),new Response('bad gateway',{status:502}),stream(written(begin,done('Hi')))];
    await client.send(T,{mode:'act',conversationId:C,turnId:Q,input:{kind:'message',text:'Hi'}});
    expect(paths()).toEqual(['POST /turns','POST /turns','POST /turns']);
    expect(new Set(asked.map(({init})=>init.body)).size).toBe(1);
  });
  it('is given back when it may never have arrived, and can be sent again as it was',async()=>{
    answers=Array.from({length:8},()=>new TypeError('offline'));
    const links:string[]=[],error:AssistantError=await client.send(T,hello,{onChange:({link})=>links.push(link)}).then(()=>null!,problem=>problem);
    expect(error).toMatchObject({kind:'unknown',question:hello});
    expect(links).toEqual(['sending']);
    expect(pauses.reduce((sum,ms)=>sum+ms)).toBeLessThan(60000);
    answers=[stream(written(begin,done('Hello')))];
    await client.send(T,error.question!);
    expect(new Set(asked.filter(({init})=>init.method==='POST').map(({init})=>init.body)).size).toBe(1);
    // After an attempt with an unknown end, "too fast" does not mean that it was refused.
    answers=[new TypeError('offline'),refusal(429,'TOO_FAST'),stream(written(begin,done('Hello')))];
    expect((await client.send(T,same)).turn.reply).toBe('Hello');
    // Neither does it after "Send again", through whichever client of the page.
    answers=Array.from({length:8},()=>new TypeError('offline'));
    const {question}:AssistantError=await client.send(T,hello).then(()=>null!,problem=>problem);
    answers=[refusal(429,'TOO_FAST'),refusal(429,'BUSINESS_BUSY'),stream(written(begin,done('Hello')))];
    expect((await createAssistantClient('https://api.example',transport,()=>session,()=>{},async()=>{}).send(T,question!)).turn.reply).toBe('Hello');
    // What the server says only about a question it does not know is final.
    answers=[refusal(409,'LIMIT_REACHED')];
    await expect(client.send(T,question!)).rejects.toMatchObject({kind:'refused',reason:'LIMIT_REACHED',question});
  });
  it('still goes out when the page is left while it is on its way, and then nobody listens any more',async()=>{
    let page!:AbortController,cut:boolean[];
    const leaving=(answer:()=>Response):Answer=>(_url,{signal})=>{page.abort();cut.push(signal!.aborted);return answer();};
    const lost=()=>{throw new TypeError('offline');},there=()=>stream(written(begin,text('Private')));
    // Left during the request, between two attempts, and while something holds the answer back.
    for(const all of [[leaving(there)],[leaving(lost),there],[leaving(lost),lost,lost,json({tenantId:T,conversation,turn:turn({reply:'Private'}),proposals:[]})]] as Answer[][]){
      const seen:string[]=[];
      page=new AbortController();cut=[];asked=[];answers=[...all];
      await expect(client.send(T,same,{signal:page.signal,onChange:({link})=>seen.push(link)})).rejects.toMatchObject({kind:'left',question:null});
      expect([cut,asked.length,seen]).toEqual([[false],all.length,['sending']]);
    }
    // A refusal is not seen by whoever has left, so the question comes back all the same.
    page=new AbortController();answers=[leaving(()=>refusal(429,'TOO_FAST'))];
    await expect(client.send(T,same,{signal:page.signal})).rejects.toMatchObject({kind:'refused',question:same});
  });
  it('comes back when the sign-in has ended, however that is noticed',async()=>{
    for(const end of [refusal(401),()=>{session={generation:2};throw new TypeError('offline');}] as Answer[]){
      session={token:'t'.repeat(20),generation:1};answers=[end];
      await expect(client.send(T,same)).rejects.toMatchObject({kind:'session',question:same});
    }
  });
  it('is fetched now and then when something on the way holds the stream back',async()=>{
    vi.useFakeTimers();
    const mute=()=>new Response(new ReadableStream({start(){/* Never says anything. */}}),{status:200});
    answers=[mute(),mute(),json({tenantId:T,conversation,turn:turn({reply:'Hel'}),proposals:[]}),json({tenantId:T,conversation,turn:turn({status:'completed',finishedAt:at,reply:'Hello'}),proposals:[]})];
    const pending=client.watch(T,Q);
    await vi.advanceTimersByTimeAsync(60000);
    expect((await pending).turn.reply).toBe('Hello');
    expect(paths()).toEqual(['GET /turn/events','GET /turn/events','GET /turn','GET /turn']);
    // The same for something that cuts every stream, before or after the first event.
    for(const cut of ['',written(begin)]){
      answers=[stream(cut),stream(cut),stream(cut),json({tenantId:T,conversation,turn:turn({status:'completed',finishedAt:at,reply:'Hello'}),proposals:[]})];
      expect((await client.watch(T,Q)).turn.reply).toBe('Hello');
    }
  });
  it('arrives through a gateway that holds everything back until the answer is complete',async()=>{
    vi.useFakeTimers();
    const from=Date.now(),passed=()=>Date.now()-from,held=(_url:URL,init:RequestInit)=>new Promise<Response>((resolve,reject)=>{
      init.signal!.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')));
      setTimeout(()=>resolve(stream(written(begin,done('Hello')))),250000-passed());
    });
    const now=()=>json({tenantId:T,conversation,turn:passed()<250000?turn({reply:'Hel'}):done('Hello').turn,proposals:[]});
    answers=Array.from({length:100},()=>(url:URL,init:RequestInit)=>url.pathname.endsWith('/turn')?now():held(url,init));
    const real=createAssistantClient('https://api.example',transport,()=>session,()=>{}),seen=new Set<string>();
    const pending=real.send(T,same,{onChange:({link,turn:{reply}})=>seen.add(link+' '+reply)});
    await vi.advanceTimersByTimeAsync(255000);
    expect((await pending).turn.reply).toBe('Hello');
    expect([...seen]).toEqual(['sending ','live Hel','live Hello']);
  });
  it('does not wait forever for a request that hangs before the answer begins',async()=>{
    vi.useFakeTimers();
    // It may have arrived or not. The server knows, and if not it is sent once more.
    answers=[nothing,nothing,refusal(404,'NOT_FOUND'),stream(written(begin,done('Hello')))];
    const pending=client.send(T,same);
    await vi.advanceTimersByTimeAsync(49000);
    expect(paths()).toEqual(['POST /turns','POST /turns']);
    await vi.advanceTimersByTimeAsync(1000);
    expect((await pending).turn.reply).toBe('Hello');
    expect(paths().slice(2)).toEqual(['GET /turn','POST /turns']);
  });
  it('is not started when the server refuses, and says why',async()=>{
    for(const [status,body,kind,reason] of [[409,{ok:false,code:'CONFLICT',reason:'CONVERSATION_FULL'},'refused','CONVERSATION_FULL'],[429,{ok:false,code:'RATE_LIMITED',reason:'TOO_FAST'},'refused','TOO_FAST'],
      [429,{ok:false,code:'RATE_LIMITED',reason:'BUSINESS_BUSY'},'refused','BUSINESS_BUSY'],[422,{ok:false,code:'UNSUPPORTED_CONFIG'},'off',null],[403,{ok:false,code:'FORBIDDEN'},'forbidden',null],
      [400,{ok:false,code:'INVALID_REQUEST'},'invalid',null]] as const){
      answers=[json(body,status)];
      // The words come back, so that nobody has to write them again.
      await expect(client.send(T,{mode:'act',input:{kind:'message',text:'Hi'}})).rejects.toMatchObject({kind,reason,question:{input:{text:'Hi'}}});
    }
    await expect(client.send(T,{mode:'act',input:{kind:'message',text:' '}})).rejects.toMatchObject({kind:'invalid',question:{input:{text:' '}}});
    expect(asked).toHaveLength(6);
    // A server that has never heard of the assistant.
    answers=[refusal(404)];
    await expect(client.overview(T)).rejects.toMatchObject({kind:'off'});
  });
  it('says at once that Stop was pressed, and takes it back when that did not get through',async()=>{
    let write!:(event:object)=>void;
    const seen:string[]=[],show=({turn:{reply,status,stopRequested}}:LiveTurn)=>{seen.push(reply+' '+status+(stopRequested?' stopping':''));};
    answers=[()=>new Response(new ReadableStream({start(control){write=event=>control.enqueue(new TextEncoder().encode(written(event)));write(begin);}}),{status:200}),
      refusal(500),json({tenantId:T,conversation,turn:turn({stopRequested:true}),proposals:[]})];
    const pending=client.watch(T,Q,{onChange:show});
    await vi.waitFor(()=>expect(seen).toEqual([' running']));
    await expect(client.stop(T,Q)).rejects.toMatchObject({kind:'unknown'});
    expect(seen).toEqual([' running',' running stopping',' running']);
    const pressed=client.stop(T,Q);
    expect(seen.at(-1)).toBe(' running stopping');
    await pressed;
    write(text('a'));
    await vi.waitFor(()=>expect(seen.at(-1)).toBe('a running stopping'));
    // What the server wrote before it knew does not take it back.
    write({...begin,turn:turn({reply:'ab'})});
    await vi.waitFor(()=>expect(seen.at(-1)).toBe('ab running stopping'));
    write({...done('ab'),turn:turn({status:'stopped',finishedAt:at,reply:'ab'})});
    await pending;
    expect(seen.at(-1)).toBe('ab stopped');
  });
  it('can be stopped before it has arrived, also through another client of the page',async()=>{
    let arrive!:(response:Response)=>void,write!:(event:object)=>void,stopped:Promise<void>|undefined;
    const other=createAssistantClient('https://api.example',transport,()=>session,()=>{}),seen:string[]=[];
    const live=new Response(new ReadableStream({start(control){write=event=>control.enqueue(new TextEncoder().encode(written(event)));}}),{status:200});
    answers=[()=>new Promise(resolve=>{arrive=resolve;}),()=>{write({...done(''),turn:turn({status:'stopped',finishedAt:at})});return json({tenantId:T,conversation,turn:turn({stopRequested:true}),proposals:[]});}];
    const pending=client.send(T,same,{onChange:({link,turn:{id,status,stopRequested}})=>{seen.push(link+' '+status+(stopRequested?' stopping':''));if(link==='sending'&&!stopRequested)stopped=other.stop(T,id);}});
    expect(seen).toEqual(['sending running','sending running stopping']);
    await new Promise(resolve=>setTimeout(resolve,5));
    expect(paths()).toEqual(['POST /turns']);
    arrive(live);write(begin);
    expect((await pending).turn.status).toBe('stopped');
    await stopped;
    expect([paths(),seen.slice(-2)]).toEqual([['POST /turns','POST /stop'],['live running stopping','live stopped']]);
  });
  it('is not sent once more after a press on Stop, but given back',async()=>{
    // The first attempt is lost. It may have arrived all the same, so the server is told as well.
    answers=[new TypeError('offline'),refusal(404,'NOT_FOUND')];
    let stopped:Promise<void>|undefined;
    await expect(client.send(T,same,{onChange:({turn:{id,stopRequested}})=>{if(!stopRequested)stopped=client.stop(T,id);}})).rejects.toMatchObject({kind:'unknown',question:same});
    await stopped;
    expect(paths()).toEqual(['POST /turns','POST /stop']);
  });
  it('ends at once when somebody else signs in, or the page is left',async()=>{
    answers=[stream(written(begin,text('Private')))];
    const seen:string[]=[];
    const pending=client.send(T,{mode:'act',input:{kind:'message',text:'Hi'}},{onChange:state=>{seen.push(state.turn.reply);if(state.turn.reply)session={token:'other'.repeat(5),generation:2};}});
    await expect(pending).rejects.toMatchObject({kind:'session',question:null});
    expect(seen).toEqual(['','Private']);
    session={token:'t'.repeat(20),generation:1};
    const leave=new AbortController();
    answers=[()=>{setTimeout(()=>leave.abort(),5);return new Response(new ReadableStream({start(control){control.enqueue(new TextEncoder().encode(written(begin)));}}),{status:200});}];
    await expect(client.watch(T,Q,{signal:leave.signal})).rejects.toMatchObject({kind:'left'});
    // Nothing is sent and nothing is shown any more. That is one kind of error like the others, so nobody has to know about AbortError.
    asked=[];
    const shown=vi.fn();
    for(const late of [client.send(T,hello,{signal:leave.signal,onChange:shown}),client.watch(T,Q,{signal:leave.signal,onChange:shown}),client.overview(T,leave.signal)])
      await expect(late).rejects.toMatchObject({name:'AssistantError',kind:'left',question:null});
    expect([asked.length,shown.mock.calls.length]).toEqual([0,0]);
    answers=[json({ok:false,code:'UNAUTHENTICATED'},401)];
    await expect(client.overview(T)).rejects.toMatchObject({kind:'session'});
    expect(signedOut).toBe(1);
    // Also in the pause before the next attempt, which nobody waits for any more.
    vi.useFakeTimers();
    session={token:'t'.repeat(20),generation:1};asked=[];answers=[new TypeError('Failed to fetch')];
    const page=new AbortController(),waiting=expect(createAssistantClient('https://api.example',transport,()=>session,()=>{}).watch(T,Q,{signal:page.signal})).rejects.toMatchObject({kind:'left'});
    await vi.advanceTimersByTimeAsync(10);
    page.abort();
    await waiting;
    expect(asked).toHaveLength(1);
  });
});

describe('a decision',()=>{
  const applied=(number:number)=>proposal(number,{status:'applied',decidedAt:at,receipt:{at,lines:['Added.'],objects:[],nextSteps:[]}});
  const decision=(p:AssistantProposal,outcome='applied',others:AssistantProposal[]=[])=>({tenantId:T,outcome,message:'Done.',proposal:outcome==='applied'?applied(p.number):p,others});
  const cards=(...proposals:AssistantProposal[])=>json({tenantId:T,conversation:{...conversation,state:'idle'},turns:[],proposals,hasEarlier:false});
  it('sends back exactly what was on the screen',async()=>{
    answers=[json(decision(proposal(1)))];
    expect((await client.decide(T,proposal(1),'approve')).outcome).toBe('applied');
    expect(JSON.parse(String(asked[0]!.init.body))).toEqual({decision:'approve',proposalId:id(101),digest:'a'.repeat(64)});
  });
  it('is read back when the answer got lost, and never guessed',async()=>{
    answers=[new TypeError('offline'),json({tenantId:T,proposal:applied(1)}),cards(applied(1),proposal(2))];
    expect(await client.decide(T,proposal(1),'approve')).toMatchObject({outcome:'applied',proposal:{status:'applied'},others:[{number:2,waitingFor:[]}]});
    answers=[new TypeError('offline'),json({tenantId:T,proposal:proposal(1)})];
    await expect(client.decide(T,proposal(1),'approve')).rejects.toEqual(new AssistantError('unknown'));
    // It never says "Done." about something this press did not do.
    const problem={code:'STALE' as const,message:'It has changed.'};
    for(const [decision,over,outcome,message] of [['approve',{},'applied','Done.'],['approve',{status:'stale',receipt:null,problem},'stale','It has changed.'],['reject',{status:'rejected',receipt:null},'rejected','Rejected.'],
      ['reject',{},'already_decided',/Nothing was done/],['approve',{status:'rejected',receipt:null},'already_decided',/Nothing was done/],['approve',{status:'withdrawn',receipt:null},'already_decided',/Nothing was done/],
      ['approve',{status:'expired',receipt:null,decidedAt:null},'expired',/Nothing was done/]] as const){
      const now={...applied(1),...over} as AssistantProposal;
      answers=[new TypeError('offline'),json({tenantId:T,proposal:now}),cards(now)];
      expect(await client.decide(T,proposal(1),decision)).toMatchObject({outcome,message:typeof message==='string'?message:expect.stringMatching(message)});
    }
  });
  it('that was made in another window brings the other cards along, or says that they could not be loaded',async()=>{
    answers=[json({...decision(proposal(1),'already_decided'),proposal:proposal(1,{status:'rejected',decidedAt:at})}),cards(proposal(1),proposal(2,{status:'withdrawn',decidedAt:at}))];
    expect(await client.decide(T,proposal(1),'approve')).toMatchObject({outcome:'already_decided',proposal:{status:'rejected'},others:[{number:2,status:'withdrawn'}]});
    answers=[json({...decision(proposal(1),'already_decided'),proposal:applied(1)}),new TypeError('offline')];
    await expect(client.decide(T,proposal(1),'approve')).rejects.toMatchObject({kind:'dependency'});
  });
  it('shows in the answer that is still being written, and a late message does not take it back',async()=>{
    let write!:(event:object)=>void;
    const seen:string[]=[],locked=proposal(2,{waitingFor:[{id:id(101),number:1}]});
    answers=[()=>new Response(new ReadableStream({start(control){write=event=>control.enqueue(new TextEncoder().encode(written(event)));write({...begin,proposals:[proposal(1),locked]});}}),{status:200}),
      json(decision(proposal(1),'applied',[proposal(2)]))];
    const pending=client.watch(T,Q,{onChange:({proposals})=>{seen.push(proposals.map(p=>p.number+' '+p.status+(p.waitingFor.length?' locked':'')).join(', '));}});
    await vi.waitFor(()=>expect(seen).toEqual(['1 waiting, 2 waiting locked']));
    await client.decide(T,proposal(1),'approve');
    expect(seen.at(-1)).toBe('1 applied, 2 waiting');
    write({type:'proposal',turnId:Q,proposal:proposal(1)});
    write(done('Hello',[proposal(1),proposal(2)]));
    expect((await pending).proposals.map(p=>p.status)).toEqual(['applied','waiting']);
  });
  it('about everything goes in the right order, without a high risk, and stops at the first problem',async()=>{
    const list=[proposal(3,{waitingFor:[{id:id(102),number:2}]}),proposal(1),proposal(4,{risk:'high'}),proposal(2,{waitingFor:[{id:id(101),number:1}]}),
      proposal(5,{waitingFor:[{id:id(104),number:4}]}),proposal(6),proposal(7)];
    expect(client.approvable(list).map(p=>p.number)).toEqual([1,2,3,6,7]);
    answers=[1,2,3].map(n=>json(decision(proposal(n)))).concat(json(decision(proposal(6),'busy')));
    const seen:number[]=[];
    const decided=await client.approveAll(T,list,item=>seen.push(item.proposal.number));
    expect(seen).toEqual([1,2,3,6]);
    expect(decided.at(-1)!.outcome).toBe('busy');
  });
  it('about everything goes on from what was decided before, and leaves out what was taken back or never shown',async()=>{
    const list=[applied(1),proposal(2,{waitingFor:[{id:id(101),number:1}]}),proposal(3),proposal(4)];
    // Approving #2 takes #3 back, and #9 is not on this screen.
    answers=[json(decision(proposal(2),'applied',[proposal(3,{status:'withdrawn',decidedAt:at}),proposal(4),proposal(9)])),json(decision(proposal(4)))];
    await client.approveAll(T,list);
    expect(asked.map(({init})=>JSON.parse(String(init.body)).proposalId)).toEqual([id(102),id(104)]);
  });
  it('is something to carry on with, and so is an answer that broke off',()=>{
    const later='2026-12-24T14:05:00.000Z',end=(over:object)=>[turn({status:'completed',finishedAt:at,...over}) as AssistantTurn],problem=(retryable:boolean)=>({code:'MODEL_BUSY',message:'x',retryable});
    const may=(over:object,...cards:AssistantProposal[])=>client.mayContinue(end(over),cards);
    expect([client.mayContinue([],[]),may({status:'running',finishedAt:null}),may({}),may({status:'failed',problem:problem(false)})]).toEqual([false,false,false,false]);
    expect([may({status:'stopped'}),may({status:'failed',problem:problem(true)}),may({problem:problem(true)})]).toEqual([true,true,true]);
    const yes=proposal(1,{status:'rejected',decidedAt:later}),before=proposal(2,{status:'rejected',decidedAt:at}),back=proposal(3,{status:'withdrawn',decidedAt:later});
    expect([may({},yes),may({},yes,back),may({},yes,proposal(4)),may({},before),may({},back)]).toEqual([true,true,false,false,false]);
  });
  it('is nothing to carry on with in a conversation that is full',async()=>{
    const own=createAssistantClient('https://api.example',transport,()=>session,()=>{}),last=turn({status:'completed',finishedAt:at}) as AssistantTurn;
    const cards=[proposal(1,{status:'rejected',decidedAt:'2026-12-24T14:05:00.000Z'})];
    expect(own.mayContinue([last],cards)).toBe(true);
    answers=[json({tenantId:T,conversation:{...conversation,state:'full'},turns:[last],proposals:cards,hasEarlier:false})];
    await own.conversation(T,C);
    expect(own.mayContinue([last],cards)).toBe(false);
  });
});

it('the other calls fit what the server expects',async()=>{
  const note={id:id(5),revision:2,title:'Gate',body:'1234',source:'owner',updatedAt:at},notes={tenantId:T,notes:[note]};
  answers=[json(notes),json(notes),json(notes),json({tenantId:T,conversation:null}),json({tenantId:T,messages:[],nextCursor:null}),json({tenantId:id(9),notes:[]})];
  await client.saveNote(T,{id:id(6),revision:0,title:'New',body:'Text'});
  await client.saveNote(T,note);
  await client.deleteNote(T,note);
  await client.deleteConversation(T,C);
  await client.outboundMessages(T,{bookingId:id(7)});
  expect(asked.slice(0,4).map(({init})=>JSON.parse(String(init.body)))).toEqual([{action:'save',noteId:id(6),revision:0,title:'New',body:'Text'},
    {action:'save',noteId:note.id,revision:2,title:'Gate',body:'1234'},{action:'delete',noteId:note.id,revision:2},{action:'delete',conversationId:C}]);
  expect(asked[4]!.url.search).toBe('?tenantId='+T+'&bookingId='+id(7));
  // An answer about another business is never shown.
  await expect(client.notes(T)).rejects.toMatchObject({kind:'dependency'});
});

it('belongs to the runtime client only when an app hands it in, and uses its sign-in',async()=>{
  const config={url:'https://example.supabase.co',publishableKey:'sb_publishable_fixture',tenantId:T,bookingApiOrigin:'https://api.example'};
  const checkout=createRuntimeClient(config,transport),portal=createRuntimeClient({...config,assistant:createAssistantClient},transport);
  expect('assistant' in checkout).toBe(false);
  // @ts-expect-error Checkout has none.
  expect(checkout.assistant).toBeUndefined();
  await expect(portal.assistant.notes(T)).rejects.toMatchObject({kind:'session'});
  answers=[Response.json({access_token:'t'.repeat(20)}),Response.json({id:id(1)}),json({tenantId:T,notes:[]})];
  await portal.signIn('owner@example.test','fixture');
  expect((await portal.assistant.notes(T)).notes).toEqual([]);
  expect(asked.at(-1)!.init.headers).toMatchObject({Authorization:'Bearer '+'t'.repeat(20)});
});
