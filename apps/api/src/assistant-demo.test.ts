import type {AddressInfo} from 'node:net';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {createSimulatedModel,DEMO_QUESTIONS} from '@lumin/assistant';
import {createAssistantClient,type LiveTurn} from '@lumin/runtime-client/src/assistant';
import {createAssistantDemo,DEMO_ORIGINS,DEMO_TOKEN} from './assistant-demo-server';

/** What a front-end developer gets with `npm run assistant:demo`, through the browser client. Every tool and card is the real one. */
let demo:Awaited<ReturnType<typeof createAssistantDemo>>,assistant:ReturnType<typeof createAssistantClient>,clock=Date.now();
beforeAll(async()=>{
  // Asks faster than any person, so a minute passes between two questions.
  demo=await createAssistantDemo({model:createSimulatedModel({pace:0}),clock:()=>clock+=61000});
  await new Promise<void>(resolve=>demo.server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+(demo.server.address() as AddressInfo).port;
  assistant=createAssistantClient(origin,(async(url:string,init:RequestInit)=>fetch(url,{...init,headers:{...init.headers as object,Origin:DEMO_ORIGINS[0]!}})) as unknown as typeof fetch,
    ()=>({token:DEMO_TOKEN,generation:0}),()=>undefined,async()=>undefined);
});
afterAll(()=>demo.close());
const ask=(tenant:string,text:string,conversationId?:string):Promise<LiveTurn>=>assistant.send(tenant,{mode:'act',input:{kind:'message',text},...(conversationId?{conversationId}:{})});
const tenants=(state:string)=>demo.businesses.filter(item=>item.state===state);

describe('the demo for front-end developers',()=>{
  it('sets up a new business of every kind, and everything can be approved',async()=>{
    for(const {tenantId,type} of tenants('just signed up')){
      const answer=await ask(tenantId,'Set up my business');
      expect(answer.turn.reply,type).toMatch(/Your business is ready to be set up/);
      const decided=await assistant.approveAll(tenantId,answer.proposals);
      expect(decided.map(item=>item.outcome),type+' '+decided.at(-1)?.message).toEqual(answer.proposals.map(()=>'applied'));
      const steps=Object.fromEntries((await assistant.setup(tenantId)).steps.map(step=>[step.key,step.state]));
      expect(steps,type).toMatchObject({services:'done',opening_hours:'done',booking_form:'done'});
    }
  });
  it.each(DEMO_QUESTIONS)('knows what to do with "%s"',async question=>{
    for(const {tenantId,type} of tenants('in business')){
      const {turn,proposals}=await ask(tenantId,question),expected=/Decline|busy|Fill up/.test(question)?'failed':'completed';
      expect(turn.status,type+': '+JSON.stringify(turn.problem)).toBe(expected);
      // Some of it is impossible for some of them, for example closing while a car is out. The answer says so.
      if(/^(What|Turn|Remember)/.test(question))expect(turn.reply,type).not.toMatch(/That did not work/);
      for(const proposal of proposals)expect(proposal.status,type).toBe('waiting');
    }
  });
  it('shows a conversation that is full',async()=>{
    const {tenantId}=tenants('in business')[0]!,{turn,conversation}=await ask(tenantId,'Fill up the conversation');
    expect([turn.problem,conversation.state]).toMatchObject([{code:'CONVERSATION_FULL',retryable:false},'full']);
    await expect(ask(tenantId,'Hello?',conversation.id)).rejects.toMatchObject({kind:'refused',reason:'CONVERSATION_FULL'});
  });
  it('explains itself when it is asked something else, and at its own address',async()=>{
    const {tenantId}=tenants('in business')[0]!;
    expect((await ask(tenantId,'What is the weather?')).turn.reply).toMatch(/I am a test script/);
    const about=await (await fetch('http://127.0.0.1:'+(demo.server.address() as AddressInfo).port+'/')).json() as {token:string;businesses:unknown[];questions:string[]};
    expect(about).toMatchObject({token:DEMO_TOKEN,questions:DEMO_QUESTIONS});
    expect(about.businesses).toHaveLength(14);
  });
});
